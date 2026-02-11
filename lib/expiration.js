/**
 * expiration.js — Core sweep logic for expired bookmarks.
 *
 * Responsibilities:
 *   1. Sweep the expirations map and act on any past-due entries.
 *   2. Decide between immediate delete vs. recycle based on settings.
 *   3. Provide helpers for adding expirations from UI or auto-rules.
 */

import {
    getExpirations,
    removeExpiration,
    saveExpirations,
    getSettings,
    setExpiration,
} from "./storage.js";

import {
    moveToRecycle,
    sweepRecycleQueue,
} from "./recycle.js";

// ─── Main Sweep ─────────────────────────────────────────────

/**
 * Runs a single pass over all tracked expirations.
 * Called by the alarm handler and on extension startup.
 *
 * Returns { expiredCount, recycledCount, deletedCount }.
 */
export async function runSweep() {
    const expirations = await getExpirations();
    const settings = await getSettings();
    const now = Date.now();

    let expiredCount = 0;
    let recycledCount = 0;
    let deletedCount = 0;

    const remaining = { ...expirations };

    for (const [bookmarkId, entry] of Object.entries(expirations)) {
        if (now < entry.expiresAt) continue;

        expiredCount++;

        // Verify the bookmark still exists before acting.
        let exists = true;
        try {
            await chrome.bookmarks.get(bookmarkId);
        } catch {
            exists = false;
        }

        if (!exists) {
            delete remaining[bookmarkId];
            continue;
        }

        if (settings.recycleEnabled) {
            // Delete bookmark immediately, store metadata for grace period.
            await moveToRecycle(bookmarkId, settings.recycleDurationMs);
            recycledCount++;
        } else {
            // Hard delete with no grace period.
            try {
                await chrome.bookmarks.remove(bookmarkId);
            } catch {
                // Already gone.
            }
            deletedCount++;
        }

        delete remaining[bookmarkId];
    }

    // Persist cleaned map in one write.
    if (expiredCount > 0) {
        await saveExpirations(remaining);
    }

    // Also sweep the recycle queue (purge expired metadata entries).
    const recycleDeleted = await sweepRecycleQueue();
    deletedCount += recycleDeleted;

    return { expiredCount, recycledCount, deletedCount };
}

// ─── Add Expiration ─────────────────────────────────────────

/**
 * Adds an expiration timer to a bookmark.
 *
 * @param {string} bookmarkId
 * @param {number} durationMs — time from now until expiration
 */
export async function addExpiration(bookmarkId, durationMs) {
    // Resolve parent folder for restore context.
    let originalParentId = "1"; // Bookmarks bar fallback
    try {
        const nodes = await chrome.bookmarks.get(bookmarkId);
        if (nodes.length > 0) {
            originalParentId = nodes[0].parentId;
        }
    } catch {
        // Bookmark doesn't exist — abort silently.
        return;
    }

    const expiresAt = Date.now() + durationMs;
    await setExpiration(bookmarkId, expiresAt, originalParentId);
}

// ─── Auto-Expiration on Bookmark Create ─────────────────────

/**
 * Called from the onCreated listener.
 * If default expiration is enabled, automatically track the new bookmark.
 *
 * @param {string} bookmarkId
 * @param {{ parentId: string, url?: string }} bookmark
 */
export async function handleBookmarkCreated(bookmarkId, bookmark) {
    // Ignore folders (no url).
    if (!bookmark.url) return;

    const settings = await getSettings();
    if (!settings.defaultExpirationEnabled) return;

    await addExpiration(bookmarkId, settings.defaultDurationMs);
}

// ─── Cleanup on Bookmark Removal ────────────────────────────

/**
 * Called from the onRemoved listener.
 * Cleans up expiration tracking for deleted bookmarks.
 *
 * NOTE: Does NOT touch recycleQueue. The recycleQueue stores metadata
 * for bookmarks that are already deleted — cleaning it here would
 * remove entries that were just added by moveToRecycle().
 */
export async function handleBookmarkRemoved(bookmarkId) {
    await removeExpiration(bookmarkId);
}
