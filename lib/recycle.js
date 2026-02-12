/**
 * recycle.js — Manages the recycle queue for expired bookmarks.
 *
 * NEW ARCHITECTURE (metadata-only):
 *   1. When a bookmark expires, it is DELETED immediately.
 *   2. Its metadata (url, title, originalParentId) is stored in the recycleQueue.
 *   3. During the grace period, the user can RESTORE the bookmark (re-create it).
 *   4. After the grace period, the queue entry is silently purged.
 *
 * There is NO "Burn After Reading Recycle" bookmark folder.
 */

import {
    addToRecycleQueue,
    getRecycleQueue,
    saveRecycleQueue,
    removeFromRecycleQueue,
} from "./storage.js";

import { findBurnFolder, getOrCreateBurnFolder } from "./folders.js";

// ─── Helpers ────────────────────────────────────────────────

/**
 * Returns true if the bookmark no longer exists in Chrome's tree.
 */
async function isBookmarkGone(id) {
    try {
        await chrome.bookmarks.get(id);
        return false;
    } catch {
        return true;
    }
}

// ─── Move to Recycle (Delete + Store Metadata) ─────────────

/**
 * Deletes a bookmark immediately and stores its metadata in the recycle queue
 * so the user can restore it within the grace period.
 *
 * Returns true if the bookmark was successfully removed (or was already gone),
 * false if removal failed and the bookmark is still alive. A false return
 * signals the caller to keep the expiration active for retry on the next sweep.
 *
 * @param {string} bookmarkId
 * @param {number} recycleDurationMs — grace period before metadata is purged
 * @returns {Promise<boolean>}
 */
export async function moveToRecycle(bookmarkId, recycleDurationMs) {
    // 1. Capture bookmark metadata before deleting.
    let url, title, lastParentId;
    try {
        const nodes = await chrome.bookmarks.get(bookmarkId);
        if (nodes.length === 0) return true; // Nothing to do.
        url = nodes[0].url;
        title = nodes[0].title;
        lastParentId = nodes[0].parentId;
    } catch {
        return true; // Bookmark already gone — nothing to recycle.
    }

    // 2. Delete the bookmark immediately (page becomes unbookmarked).
    try {
        await chrome.bookmarks.remove(bookmarkId);
    } catch (removeErr) {
        // Verify whether the bookmark is actually gone (another listener
        // or sync may have removed it between our get and remove calls).
        if (!await isBookmarkGone(bookmarkId)) {
            // Still alive — removal genuinely failed. Don't create a
            // ghost recycler entry. Return false so the sweep retains
            // the expiration for the next attempt.
            console.error("Burn After Reading: remove failed, will retry", bookmarkId, removeErr);
            return false;
        }
        // It's gone — someone else deleted it. Proceed to store metadata.
    }

    // 3. Detect if this bookmark lived in the Burn folder so restore
    //    can recreate the folder if it was cleaned up in the meantime.
    let wasBurnFolder = false;
    const burnFolderId = await findBurnFolder();
    if (burnFolderId && lastParentId === burnFolderId) {
        wasBurnFolder = true;
    }

    // 4. Store metadata in the recycle queue.
    const deleteAt = Date.now() + recycleDurationMs;
    await addToRecycleQueue(bookmarkId, {
        url, title, originalParentId: lastParentId, wasBurnFolder, deleteAt,
    });
    return true;
}

// ─── Restore from Recycle ──────────────────────────────────

/**
 * Re-creates a bookmark from stored metadata and removes the queue entry.
 *
 * @param {string} entryId — the key in the recycleQueue map
 * @returns {object|null} — the newly created bookmark node, or null if entry not found
 */
export async function restoreFromRecycle(entryId) {
    const queue = await getRecycleQueue();
    const entry = queue[entryId];
    if (!entry) return null;

    // Verify the target folder still exists.
    let parentId = entry.originalParentId;
    try {
        await chrome.bookmarks.get(parentId);
    } catch {
        // Parent gone. If it was the Burn folder, recreate it.
        // Otherwise fall back to the Bookmarks Bar.
        if (entry.wasBurnFolder) {
            parentId = await getOrCreateBurnFolder();
        } else {
            parentId = "1"; // Bookmarks Bar fallback.
        }
    }

    // Re-create the bookmark.
    const bookmark = await chrome.bookmarks.create({
        parentId,
        title: entry.title,
        url: entry.url,
    });

    // Remove from queue.
    await removeFromRecycleQueue(entryId);
    return bookmark;
}

// ─── Recycle Queue Sweep ───────────────────────────────────

/**
 * Purges recycle queue entries whose grace period has expired.
 * This is metadata-only — no bookmark operations needed since the
 * bookmarks were already deleted when they entered the queue.
 *
 * @returns {number} count of purged entries
 */
export async function sweepRecycleQueue() {
    const queue = await getRecycleQueue();
    const now = Date.now();
    let purgedCount = 0;

    for (const [entryId, entry] of Object.entries(queue)) {
        if (now >= entry.deleteAt) {
            delete queue[entryId];
            purgedCount++;
        }
    }

    if (purgedCount > 0) {
        await saveRecycleQueue(queue);
    }

    return purgedCount;
}
