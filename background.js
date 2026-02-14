/**
 * background.js — Service worker entry point.
 *
 * Responsibilities:
 *   1. Register context menu items.
 *   2. Set up the recurring expiry sweep alarm.
 *   3. Wire bookmark event listeners.
 *   4. Handle context menu clicks.
 *   5. Run recovery sweep on startup.
 */

import { getSettings, getExpirations, setExpiration, removeExpiration, getRecycleQueue, clearRecycleQueue, removeFromRecycleQueue } from "./lib/storage.js";
import {
    runSweep,
    addExpiration,
    handleBookmarkCreated,
    handleBookmarkRemoved,
    isSweepInProgress,
    skipAutoExpiration,
    BADGE_CLEAR_ALARM,
} from "./lib/expiration.js";
import { restoreFromRecycle, moveToRecycle } from "./lib/recycle.js";
import { getOrCreateBurnFolder, invalidateFolderCache } from "./lib/folders.js";

const ALARM_NAME = "expirySweep";
const SWEEP_INTERVAL_MINUTES = 0.5; // 30 seconds — Chrome MV3 minimum

// ─── Context Menu Setup ─────────────────────────────────────

const PRESET_LABELS = {
    expire_1m: "⏱ Expire in 1 minute",
    expire_1d: "Expire in 1 day",
    expire_3d: "Expire in 3 days",
    expire_7d: "Expire in 7 days",
    expire_30d: "Expire in 30 days",
};

const PRESET_DURATIONS = {
    expire_1m: 60_000,
    expire_1d: 86_400_000,
    expire_3d: 259_200_000,
    expire_7d: 604_800_000,
    expire_30d: 2_592_000_000,
};

async function registerContextMenus() {
    const settings = await getSettings();

    chrome.contextMenus.removeAll(() => {
        if (settings.contextMenuEnabled === false) return;

        chrome.contextMenus.create({
            id: "burn_after_reading_parent",
            title: "Burn After Reading",
            contexts: ["page", "link"],
        });

        for (const [id, title] of Object.entries(PRESET_LABELS)) {
            chrome.contextMenus.create({
                id,
                parentId: "burn_after_reading_parent",
                title,
                contexts: ["page", "link"],
            });
        }
    });
}

// ─── Alarm Setup ────────────────────────────────────────────

async function ensureAlarm() {
    const existing = await chrome.alarms.get(ALARM_NAME);
    if (!existing) {
        chrome.alarms.create(ALARM_NAME, {
            delayInMinutes: 1,
            periodInMinutes: SWEEP_INTERVAL_MINUTES,
        });
    }
}

// ─── Event Listeners ────────────────────────────────────────

// Alarm tick → run sweep.
chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === ALARM_NAME) {
        await runSweep();
        await processDeferredMoves();
    }
    if (alarm.name === BADGE_CLEAR_ALARM) {
        chrome.action.setBadgeText({ text: "" });
    }
});

// Context menu click → resolve bookmark by page URL, then add expiration.
// If the page isn't bookmarked, auto-create one in the Bookmarks Bar.
chrome.contextMenus.onClicked.addListener(async (info) => {
    const durationMs = PRESET_DURATIONS[info.menuItemId];
    if (!durationMs) return;

    // Prefer the link URL (if right-clicked a link), otherwise the page URL.
    const url = info.linkUrl || info.pageUrl;
    if (!url) return;

    let bookmarkId;
    const results = await chrome.bookmarks.search({ url });

    if (results.length > 0) {
        bookmarkId = results[0].id;
    } else {
        // Auto-create bookmark in the "Burn After Reading" folder.
        try {
            // Resolve a title from the active tab if available.
            let title = url;
            try {
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                if (tab && tab.title) title = tab.title;
            } catch { /* fallback to URL */ }

            const folderId = await getOrCreateBurnFolder();
            const newBookmark = await chrome.bookmarks.create({
                parentId: folderId,
                title,
                url,
            });
            bookmarkId = newBookmark.id;
            // Prevent handleBookmarkCreated from setting a default
            // expiration — we are about to set the user's chosen one.
            skipAutoExpiration.add(bookmarkId);
        } catch (err) {
            console.error("Burn After Reading: context menu auto-bookmark failed", err);
            return;
        }
    }

    await addExpiration(bookmarkId, durationMs);
});

// Bookmark created → auto-expiration rule.
chrome.bookmarks.onCreated.addListener(async (id, bookmark) => {
    await handleBookmarkCreated(id, bookmark);
});

// Bookmark removed → cleanup orphaned metadata + invalidate folder cache.
chrome.bookmarks.onRemoved.addListener(async (id, removeInfo) => {
    // If the deleted node was a folder directly under the Bookmarks Bar,
    // it might be our "Burn After Reading" folder. Invalidate the cache
    // so getOrCreateBurnFolder() re-creates it on the next call.
    if (removeInfo.parentId === "1") {
        invalidateFolderCache();
    }
    await handleBookmarkRemoved(id);
});

// Bookmark moved → update stored parentId if still tracked.
// During sweep, moves are deferred and replayed after the sweep completes
// to avoid read-modify-write races on the expirations map.
const deferredMoves = [];

async function processDeferredMoves() {
    while (deferredMoves.length > 0) {
        const { id, parentId } = deferredMoves.shift();
        const expirations = await getExpirations();
        const entry = expirations[id];
        if (!entry) continue; // Expired during sweep — nothing to update.
        await setExpiration(id, entry.expiresAt, parentId);
    }
}

chrome.bookmarks.onMoved.addListener(async (id, moveInfo) => {
    if (isSweepInProgress()) {
        deferredMoves.push({ id, parentId: moveInfo.parentId });
        return;
    }

    const expirations = await getExpirations();
    const entry = expirations[id];
    if (!entry) return;

    // Update the stored parent to the new location.
    await setExpiration(id, entry.expiresAt, moveInfo.parentId);
});

// ─── Install / Startup ─────────────────────────────────────

chrome.runtime.onInstalled.addListener(async () => {
    registerContextMenus();
    await ensureAlarm();
    // Run an immediate sweep to catch anything missed.
    await runSweep();
    await processDeferredMoves();
});

chrome.runtime.onStartup.addListener(async () => {
    registerContextMenus();
    await ensureAlarm();
    // Recovery sweep on browser restart.
    await runSweep();
    await processDeferredMoves();
});

// Watch for context menu toggle.
chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings) {
        registerContextMenus();
    }
});

// ─── Message Handler (for popup / options communication) ────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "ADD_EXPIRATION") {
        addExpiration(message.bookmarkId, message.durationMs)
            .then(() => {
                sendResponse({ success: true });
            })
            .catch((err) => {
                console.error("ADD_EXPIRATION error:", err);
                sendResponse({ success: false, error: err.message });
            });
        return true; // keeps port open for the above async calls
    }

    if (message.type === "RUN_SWEEP") {
        runSweep().then((result) => {
            sendResponse(result);
        });
        return true;
    }

    if (message.type === "GET_SETTINGS") {
        getSettings().then((settings) => {
            sendResponse(settings);
        });
        return true;
    }

    if (message.type === "GET_EXPIRATIONS") {
        getExpirations().then((expirations) => {
            sendResponse(expirations);
        });
        return true;
    }

    if (message.type === "REMOVE_EXPIRATION") {
        removeExpiration(message.bookmarkId).then(() => {
            sendResponse({ success: true });
        });
        return true;
    }

    if (message.type === "GET_RECYCLE_QUEUE") {
        getRecycleQueue().then((queue) => {
            sendResponse(queue);
        });
        return true;
    }

    if (message.type === "RESTORE_FROM_RECYCLE") {
        restoreFromRecycle(message.entryId).then((bookmark) => {
            sendResponse({ success: !!bookmark, bookmark });
        });
        return true;
    }

    if (message.type === "BULK_RESTORE_RECYCLE") {
        (async () => {
            const queue = await getRecycleQueue();
            const entryIds = Object.keys(queue);
            let restored = 0;
            for (const entryId of entryIds) {
                const result = await restoreFromRecycle(entryId);
                if (result) restored++;
            }
            sendResponse({ success: true, restored, total: entryIds.length });
        })();
        return true;
    }

    if (message.type === "BULK_DELETE_RECYCLE") {
        clearRecycleQueue().then(() => {
            sendResponse({ success: true });
        });
        return true;
    }

    if (message.type === "DELETE_FROM_RECYCLE") {
        removeFromRecycleQueue(message.entryId).then(() => {
            sendResponse({ success: true });
        });
        return true;
    }

    if (message.type === "MOVE_TO_RECYCLE") {
        (async () => {
            const settings = await getSettings();
            const result = await moveToRecycle(message.bookmarkId, settings.recycleDurationMs);
            sendResponse({ success: result });
        })();
        return true;
    }

    if (message.type === "SKIP_AUTO_EXPIRATION") {
        skipAutoExpiration.add(message.bookmarkId);
        return false;
    }

    return false;
});
