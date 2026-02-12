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
    removeExpiredEntries,
    getSettings,
    setExpiration,
} from "./storage.js";

import {
    moveToRecycle,
    sweepRecycleQueue,
} from "./recycle.js";

import { cleanupBurnFolderIfEmpty } from "./folders.js";

// ─── Sweep Lock ─────────────────────────────────────────────
// Prevents the onRemoved listener from doing concurrent writes
// while the sweep is actively deleting bookmarks.
let sweepInProgress = false;

export function isSweepInProgress() {
    return sweepInProgress;
}

// ─── Auto-Creation Skip Set ─────────────────────────────────
// When the popup or context menu auto-creates a bookmark and
// immediately sets a user-chosen expiration, the onCreated
// listener would also fire handleBookmarkCreated() and set a
// *default* expiration — which is then overwritten. This set
// lets callers mark an ID to skip, avoiding the wasted write
// and eliminating the order-dependent race.
export const skipAutoExpiration = new Set();

// ─── Main Sweep ─────────────────────────────────────────────

/**
 * Runs a single pass over all tracked expirations.
 * Called by the alarm handler and on extension startup.
 *
 * Returns { expiredCount, recycledCount, deletedCount }.
 */
export async function runSweep() {
    // Guard against concurrent sweeps.
    if (sweepInProgress) return { expiredCount: 0, recycledCount: 0, deletedCount: 0 };
    sweepInProgress = true;

    let expiredCount = 0;
    let recycledCount = 0;
    let deletedCount = 0;
    const processedIds = [];

    try {
        const expirations = await getExpirations();
        const settings = await getSettings();
        const now = Date.now();

        for (const [bookmarkId, entry] of Object.entries(expirations)) {
            if (now < entry.expiresAt) continue;

            expiredCount++;

            // Each entry is processed independently so one failure
            // cannot prevent the rest of the map from being cleaned.
            try {
                // Verify the bookmark still exists before acting.
                let exists = true;
                try {
                    await chrome.bookmarks.get(bookmarkId);
                } catch {
                    exists = false;
                }

                if (!exists) {
                    // Stale entry — bookmark was deleted externally.
                    processedIds.push(bookmarkId);
                    continue;
                }

                if (settings.recycleEnabled) {
                    const removed = await moveToRecycle(bookmarkId, settings.recycleDurationMs);
                    if (removed) {
                        processedIds.push(bookmarkId);
                        recycledCount++;
                    }
                    // If !removed, the bookmark is still alive. Leave the
                    // expiration in place so the next sweep retries.
                } else {
                    let hardDeleted = false;
                    try {
                        await chrome.bookmarks.remove(bookmarkId);
                        hardDeleted = true;
                    } catch {
                        // Verify — another path may have deleted it.
                        try {
                            await chrome.bookmarks.get(bookmarkId);
                        } catch {
                            hardDeleted = true; // Gone via another path.
                        }
                    }
                    if (hardDeleted) {
                        processedIds.push(bookmarkId);
                        deletedCount++;
                    }
                    // If !hardDeleted, leave expiration for retry.
                }
            } catch (err) {
                console.error(`Burn After Reading: sweep failed for ${bookmarkId}`, err);
            }
        }

        // Atomically remove only the processed IDs from the CURRENT map.
        // This re-reads storage inside a mutex, so entries added by other
        // code paths (popup, context menu, auto-expiration) during the
        // sweep are preserved.
        if (processedIds.length > 0) {
            await removeExpiredEntries(processedIds);
        }
    } finally {
        sweepInProgress = false;
    }

    // Flash the extension badge if anything expired this cycle.
    if (expiredCount > 0) {
        flashBadge();
    }

    // Sweep the recycle queue (purge expired metadata entries).
    const recycleDeleted = await sweepRecycleQueue();
    deletedCount += recycleDeleted;

    // Remove the "Burn After Reading" folder if it's now empty.
    if (expiredCount > 0) {
        await cleanupBurnFolderIfEmpty();
    }

    return { expiredCount, recycledCount, deletedCount };
}

// ─── Badge Flash ────────────────────────────────────────────

export const BADGE_CLEAR_ALARM = "badgeClear";

/**
 * Flashes a red "!" badge on the extension icon to notify
 * the user that bookmark(s) just expired.
 *
 * Uses chrome.alarms instead of setTimeout — setTimeout is
 * unreliable in MV3 service workers that Chrome can terminate
 * at any time. The alarm minimum in production is ~30s, which
 * gives the user plenty of time to notice.
 */
function flashBadge() {
    chrome.action.setBadgeText({ text: "!" });
    chrome.action.setBadgeBackgroundColor({ color: "#e53935" });

    // Schedule badge clear via alarm (MV3-safe).
    chrome.alarms.create(BADGE_CLEAR_ALARM, { delayInMinutes: 0.5 });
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
    } catch (err) {
        throw new Error("Bookmark no longer exists.");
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

    // Skip bookmarks that were just auto-created by the popup or
    // context menu — they will set their own expiration immediately.
    if (skipAutoExpiration.has(bookmarkId)) {
        skipAutoExpiration.delete(bookmarkId);
        return;
    }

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
    // If the sweep is the one deleting bookmarks, skip the listener cleanup.
    // The sweep will persist the cleaned expirations map itself.
    if (sweepInProgress) return;
    await removeExpiration(bookmarkId);
}
