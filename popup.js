/**
 * popup.js — Popup logic.
 *
 * Workflow:
 *   1. Get the active tab's URL.
 *   2. Search bookmarks for that URL.
 *   3. If bookmarked → offer to set expiration.
 *   4. If NOT bookmarked → auto-create a bookmark, then offer to set expiration.
 *   5. On preset click → send ADD_EXPIRATION message to background.
 */

import { getOrCreateBurnFolder } from "./lib/folders.js";
import { formatDurationLabel, formatRemainingLabel, MS_PER_DAY } from "./lib/utils.js";

const statusEl = document.getElementById("status");
const presetsEl = document.getElementById("presets");
const customBtn = document.getElementById("customBtn");
const customDays = document.getElementById("customDays");
const fuseEl = document.getElementById("fuse");
const containerEl = document.querySelector(".glass-container");

let activeBookmarkId = null;

// ─── UI Interactions ────────────────────────────────────────

function showStatus(text, type = "info") {
    statusEl.textContent = text;
    statusEl.className = `status-bubble ${type}`;
    statusEl.classList.remove("hidden");
}



function triggerBurnEffects() {
    // 1. Ignite the Fuse
    if (fuseEl) {
        fuseEl.classList.add("burning");
    }

    // 2. Disintegrate (Ash-Out) and Close
    setTimeout(() => {
        if (containerEl) {
            containerEl.classList.add("ash-out");
        }
        setTimeout(() => {
            window.close();
        }, 450);
    }, 1500); // Give user time to see success message and fuse
}

// ─── Resolve (or Create) Active Tab's Bookmark ─────────────

/**
 * Finds the bookmark for the active tab. If none exists, auto-creates
 * one in the Bookmarks Bar so the user can set an expiration in one click.
 *
 * @returns {{ id: string, autoCreated: boolean } | null}
 */
async function resolveOrCreateBookmark() {
    const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
    });

    if (!tab || !tab.url) {
        showStatus("No active tab detected.", "error");
        return null;
    }

    // Skip chrome:// and extension pages.
    if (
        tab.url.startsWith("chrome://") ||
        tab.url.startsWith("chrome-extension://")
    ) {
        showStatus("Browser internal page.", "info");
        return null;
    }

    const results = await chrome.bookmarks.search({ url: tab.url });

    if (results.length > 0) {
        return { id: results[0].id, autoCreated: false };
    }

    // ── Auto-Bookmark: save to the "Burn After Reading" folder ──
    try {
        const folderId = await getOrCreateBurnFolder();
        const newBookmark = await chrome.bookmarks.create({
            parentId: folderId,
            title: tab.title || tab.url,
            url: tab.url,
        });
        // Tell background to skip the default auto-expiration for this
        // bookmark — we're about to set the user's chosen timer.
        chrome.runtime.sendMessage({
            type: "SKIP_AUTO_EXPIRATION",
            bookmarkId: newBookmark.id,
        });
        return { id: newBookmark.id, autoCreated: true };
    } catch (err) {
        console.error("Burn After Reading: auto-bookmark failed", err);
        showStatus("Could not create bookmark.", "error");
        return null;
    }
}

// ─── Send Expiration to Background ──────────────────────────

async function setExpiration(durationMs) {
    // If the popup loaded on a non-bookmarkable page, activeBookmarkId is null.
    // Try one more time — the user may have bookmarked it after the popup opened.
    if (!activeBookmarkId) {
        const result = await resolveOrCreateBookmark();
        if (!result) {
            showStatus("No bookmark found.", "error");
            return;
        }
        activeBookmarkId = result.id;
    }

    try {
        const response = await chrome.runtime.sendMessage({
            type: "ADD_EXPIRATION",
            bookmarkId: activeBookmarkId,
            durationMs,
        });

        if (response && response.success) {
            showStatus(`✓ Burning in ${formatDurationLabel(durationMs)}`, "success");
            triggerBurnEffects();
        } else {
            const errorMsg = (response && response.error) ? response.error : "Failed to set timer.";
            showStatus(errorMsg, "error");
        }
    } catch (err) {
        console.error("Burn After Reading popup error:", err);
        // Only show "Failed" if we haven't already shown a status (like "✓ Burning")
        if (statusEl.classList.contains("hidden") || statusEl.classList.contains("info")) {
            showStatus("Failed to set timer.", "error");
        }
    }
}

// ─── Event Wiring ───────────────────────────────────────────

// Preset buttons.
presetsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-duration]");
    if (!btn) return;

    const durationMs = parseInt(btn.dataset.duration, 10);
    setExpiration(durationMs);
});

// Custom days button.
customBtn.addEventListener("click", () => {
    const days = parseInt(customDays.value, 10);
    if (isNaN(days) || days < 1 || days > 365) {
        showStatus("Enter 1–365 days.", "error");
        return;
    }
    setExpiration(days * MS_PER_DAY);
});

// Enter key in custom input.
customDays.addEventListener("keydown", (e) => {
    if (e.key === "Enter") customBtn.click();
});

// ─── Init ───────────────────────────────────────────────────

(async () => {
    // Clear any expiration badge when the user opens the popup.
    chrome.action.setBadgeText({ text: "" });

    const resolved = await resolveOrCreateBookmark();
    activeBookmarkId = resolved ? resolved.id : null;

    if (resolved && resolved.autoCreated) {
        showStatus("Page saved — pick a timer.", "info");
    }

    if (activeBookmarkId) {
        const expirations = (await chrome.runtime.sendMessage({
            type: "GET_EXPIRATIONS",
        })) || {};

        if (expirations && expirations[activeBookmarkId]) {
            const exp = expirations[activeBookmarkId];
            const remaining = exp.expiresAt - Date.now();

            if (remaining > 0) {
                showStatus(`Pending: ${formatRemainingLabel(remaining)}`, "info");
            } else {
                showStatus("Burning now...", "info");
                await chrome.runtime.sendMessage({ type: "RUN_SWEEP" });
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                const results = await chrome.bookmarks.search({ url: tab?.url });
                if (results.length === 0) {
                    showStatus("✓ Burn sequence complete.", "success");
                    activeBookmarkId = null;
                }
            }
        }
    }
})();

