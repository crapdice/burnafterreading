/**
 * popup.js — Popup logic.
 *
 * Workflow:
 *   1. Get the active tab's URL.
 *   2. Search bookmarks for that URL.
 *   3. If bookmarked → offer to set expiration.
 *   4. If not bookmarked → show info message.
 *   5. On preset click → send ADD_EXPIRATION message to background.
 */

const statusEl = document.getElementById("status");
const presetsEl = document.getElementById("presets");
const customBtn = document.getElementById("customBtn");
const customDays = document.getElementById("customDays");

let activeBookmarkId = null;

// ─── Status Feedback ────────────────────────────────────────

function showStatus(text, type = "info") {
    statusEl.textContent = text;
    statusEl.className = `status ${type}`;
    statusEl.classList.remove("hidden");
}

function hideStatus() {
    statusEl.classList.add("hidden");
}

// ─── Resolve Active Tab's Bookmark ──────────────────────────

async function resolveBookmark() {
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
        showStatus("Cannot expire browser internal pages.", "info");
        return null;
    }

    const results = await chrome.bookmarks.search({ url: tab.url });

    if (results.length === 0) {
        showStatus("This page is not bookmarked.", "info");
        return null;
    }

    return results[0].id;
}

// ─── Send Expiration to Background ──────────────────────────

async function setExpiration(durationMs) {
    if (!activeBookmarkId) {
        showStatus("No bookmark to set expiration on.", "error");
        return;
    }

    try {
        await chrome.runtime.sendMessage({
            type: "ADD_EXPIRATION",
            bookmarkId: activeBookmarkId,
            durationMs,
        });

        const MS_PER_DAY = 86_400_000;
        const MS_PER_HOUR = 3_600_000;
        const MS_PER_MIN = 60_000;
        let statusText;
        if (durationMs >= MS_PER_DAY) {
            const days = Math.round(durationMs / MS_PER_DAY);
            statusText = `✓ Expires in ${days} day${days !== 1 ? "s" : ""}`;
        } else if (durationMs >= MS_PER_HOUR) {
            const hours = Math.round(durationMs / MS_PER_HOUR);
            statusText = `✓ Expires in ${hours} hour${hours !== 1 ? "s" : ""}`;
        } else {
            const mins = Math.max(1, Math.round(durationMs / MS_PER_MIN));
            statusText = `✓ Expires in ${mins} minute${mins !== 1 ? "s" : ""}`;
        }
        showStatus(statusText, "success");
    } catch (err) {
        showStatus("Failed to set expiration.", "error");
        console.error("ExpiryMarks popup error:", err);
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
    setExpiration(days * 86_400_000);
});

// Enter key in custom input.
customDays.addEventListener("keydown", (e) => {
    if (e.key === "Enter") customBtn.click();
});

// ─── Init ───────────────────────────────────────────────────

(async () => {
    activeBookmarkId = await resolveBookmark();

    if (activeBookmarkId) {
        // Check if this bookmark already has an expiration.
        const expirations = (await chrome.runtime.sendMessage({
            type: "GET_EXPIRATIONS",
        })) || {};

        if (expirations && expirations[activeBookmarkId]) {
            const exp = expirations[activeBookmarkId];
            const remaining = exp.expiresAt - Date.now();

            if (remaining > 0) {
                const daysLeft = Math.ceil(remaining / 86_400_000);
                showStatus(
                    `Active: expires in ${daysLeft} day${daysLeft > 1 ? "s" : ""}`,
                    "info"
                );
            } else {
                showStatus("Expiration pending sweep.", "info");
            }
        }
    }
})();
