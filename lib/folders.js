/**
 * folders.js — Manages the dedicated "Burn After Reading" bookmark folder.
 *
 * The folder is created lazily on first use and placed at the end of the
 * Bookmarks Bar. If the user (or the sweep) deletes it, it will be
 * re-created on the next auto-bookmark action.
 */

const FOLDER_NAME = "Burn After Reading";
const BOOKMARKS_BAR_ID = "1";

// In-memory cache. Each JS context (popup, service worker) maintains
// its own. Avoids redundant lookups within a single session.
let cachedFolderId = null;

// ─── Find Existing Folder ───────────────────────────────────

/**
 * Searches for an existing "Burn After Reading" folder that is a
 * direct child of the Bookmarks Bar. Returns the folder ID or null.
 *
 * Exported so recycle.js can detect Burn folder membership without
 * triggering folder creation as a side effect.
 */
export async function findBurnFolder() {
    const results = await chrome.bookmarks.search({ title: FOLDER_NAME });
    for (const node of results) {
        // Must be a folder (no url) and a direct child of the Bookmarks Bar.
        if (!node.url && node.parentId === BOOKMARKS_BAR_ID) {
            return node.id;
        }
    }
    return null;
}

// ─── Get or Create ──────────────────────────────────────────

/**
 * Returns the ID of the "Burn After Reading" folder, creating it if
 * it doesn't exist. The folder is appended to the end of the
 * Bookmarks Bar.
 *
 * @returns {Promise<string>} The bookmark folder ID.
 */
export async function getOrCreateBurnFolder() {
    // 1. If we have a cached ID, verify the folder still exists.
    if (cachedFolderId) {
        try {
            const nodes = await chrome.bookmarks.get(cachedFolderId);
            if (nodes.length > 0 && !nodes[0].url) {
                return cachedFolderId;
            }
        } catch {
            // Folder was deleted — fall through to search/create.
        }
        cachedFolderId = null;
    }

    // 2. Search for an existing folder.
    const existingId = await findBurnFolder();
    if (existingId) {
        cachedFolderId = existingId;
        return cachedFolderId;
    }

    // 3. Not found — create it at the end of the Bookmarks Bar.
    console.log("Burn After Reading: creating dedicated folder.");
    const folder = await chrome.bookmarks.create({
        parentId: BOOKMARKS_BAR_ID,
        title: FOLDER_NAME,
    });

    cachedFolderId = folder.id;
    return cachedFolderId;
}

// ─── Cleanup ────────────────────────────────────────────────

/**
 * Removes the "Burn After Reading" folder if it exists and is empty.
 * Called after the sweep to keep the Bookmarks Bar clean once all
 * temporary bookmarks have burned.
 *
 * @returns {Promise<boolean>} true if the folder was removed.
 */
export async function cleanupBurnFolderIfEmpty() {
    // Find the folder — don't rely solely on cache since the
    // service worker may have restarted.
    let folderId = cachedFolderId || await findBurnFolder();

    if (!folderId) return false; // No folder exists — nothing to clean.

    // Check if the folder has any children.
    try {
        const children = await chrome.bookmarks.getChildren(folderId);
        if (children.length === 0) {
            await chrome.bookmarks.removeTree(folderId);
            cachedFolderId = null;
            console.log("Burn After Reading: empty folder removed.");
            return true;
        }
    } catch {
        // Folder already gone.
        cachedFolderId = null;
    }

    return false;
}

// ─── Cache Invalidation ─────────────────────────────────────

/**
 * Clears the in-memory cached folder ID. Call this when the folder
 * is known to have been deleted externally (e.g. by the user or
 * by cleanupBurnFolderIfEmpty).
 */
export function invalidateFolderCache() {
    cachedFolderId = null;
}
