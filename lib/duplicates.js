/**
 * duplicates.js — Logic for identifying and resolving duplicate bookmarks.
 */

/**
 * Normalizes a URL for comparison.
 * Strips trailing slashes and common tracking parameters.
 */
function normalizeUrl(urlStr) {
    try {
        const url = new URL(urlStr);
        // Remove trailing slash from path
        if (url.pathname.endsWith('/') && url.pathname.length > 1) {
            url.pathname = url.pathname.slice(0, -1);
        }
        // Remove tracking params
        const params = url.searchParams;
        const toRemove = [];
        for (const [key] of params) {
            if (key.startsWith('utm_') || key === 'fbclid' || key === 'gclid') {
                toRemove.push(key);
            }
        }
        toRemove.forEach(k => params.delete(k));

        // Remove fragments (optional, but requested for "standardization")
        url.hash = '';

        return url.toString().toLowerCase();
    } catch {
        return urlStr.toLowerCase().trim();
    }
}

/**
 * Recursively flattens the bookmark tree into a list of bookmarks.
 */
function flattenBookmarks(nodes, result = []) {
    for (const node of nodes) {
        if (node.url) {
            result.push(node);
        }
        if (node.children) {
            flattenBookmarks(node.children, result);
        }
    }
    return result;
}

/**
 * Resolves the full ancestor path for a given node.
 */
async function getPath(nodeId) {
    const ROOT_IDS = new Set(["0", "1", "2", "mobile"]);
    const segments = [];
    let currentId = nodeId;
    while (currentId && !ROOT_IDS.has(currentId)) {
        try {
            const nodes = await chrome.bookmarks.get(currentId);
            if (nodes.length === 0) break;
            segments.unshift(nodes[0].title || "Untitled Folder");
            currentId = nodes[0].parentId;
        } catch {
            break;
        }
    }
    return segments.join(" › ") || "Root";
}

/**
 * Finds duplicate bookmarks across the entire tree.
 * Returns an array of groups: { url, original, duplicates: [] }
 */
export async function findDuplicates() {
    const tree = await chrome.bookmarks.getTree();
    const flat = flattenBookmarks(tree);

    const registry = new Map(); // normalizedUrl -> array of bookmark nodes

    for (const node of flat) {
        const normalized = normalizeUrl(node.url);
        if (!registry.has(normalized)) {
            registry.set(normalized, []);
        }
        registry.get(normalized).push(node);
    }

    const duplicateGroups = [];
    for (const [normalized, nodes] of registry.entries()) {
        if (nodes.length > 1) {
            // A. Intelligent "Original" Selection
            // Sort by dateAdded ascending (oldest first)
            nodes.sort((a, b) => (a.dateAdded || 0) - (b.dateAdded || 0));

            // C. Handling the Bookmark Bar vs. Other Folders
            // Resolve paths for all nodes in the group
            const resolvedNodes = await Promise.all(nodes.map(async node => ({
                ...node,
                folderPath: await getPath(node.parentId)
            })));

            duplicateGroups.push({
                url: resolvedNodes[0].url,
                normalized,
                original: resolvedNodes[0],
                duplicates: resolvedNodes.slice(1)
            });
        }
    }

    return duplicateGroups;
}

/**
 * Removes multiple bookmarks in chunks to avoid API throttling.
 * @param {string[]} ids 
 */
export async function deleteBookmarks(ids) {
    const CHUNK_SIZE = 50;
    const results = [];

    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
        const chunk = ids.slice(i, i + CHUNK_SIZE);

        // Process this chunk in parallel
        const chunkResults = await Promise.all(chunk.map(id => {
            return new Promise((resolve) => {
                chrome.bookmarks.remove(id, () => {
                    if (chrome.runtime.lastError) {
                        console.warn(`Failed to delete bookmark ${id}:`, chrome.runtime.lastError);
                        resolve({ id, success: false });
                    } else {
                        resolve({ id, success: true });
                    }
                });
            });
        }));

        results.push(...chunkResults);

        // A tiny breather between chunks if there are more
        if (i + CHUNK_SIZE < ids.length) {
            await new Promise(r => setTimeout(r, 100));
        }
    }

    return results;
}
