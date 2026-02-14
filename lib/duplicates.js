/**
 * duplicates.js — Identifies and resolves duplicate bookmarks.
 */

import { flattenBookmarks, getPath } from "./utils.js";

/**
 * Normalizes a URL for comparison.
 * Strips trailing slashes, tracking params, and fragments.
 */
function normalizeUrl(urlStr) {
    try {
        const url = new URL(urlStr);
        if (url.pathname.endsWith('/') && url.pathname.length > 1) {
            url.pathname = url.pathname.slice(0, -1);
        }
        const params = url.searchParams;
        const toRemove = [];
        for (const [key] of params) {
            if (key.startsWith('utm_') || key === 'fbclid' || key === 'gclid') {
                toRemove.push(key);
            }
        }
        toRemove.forEach(k => params.delete(k));
        url.hash = '';
        return url.toString().toLowerCase();
    } catch {
        return urlStr.toLowerCase().trim();
    }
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
                        console.warn("Burn After Reading: failed to remove", id, chrome.runtime.lastError.message);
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
