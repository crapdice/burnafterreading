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
const fuseEl = document.getElementById("fuse");
const containerEl = document.querySelector(".glass-container");

let activeBookmarkId = null;

// ─── UI Interactions ────────────────────────────────────────

function showStatus(text, type = "info") {
    statusEl.textContent = text;
    statusEl.className = `status-bubble ${type}`;
    statusEl.classList.remove("hidden");
}

function hideStatus() {
    statusEl.classList.add("hidden");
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
        showStatus("Browser internal page.", "info");
        return null;
    }

    const results = await chrome.bookmarks.search({ url: tab.url });

    if (results.length === 0) {
        showStatus("Not bookmarked.", "info");
        return null;
    }

    return results[0].id;
}

// ─── Send Expiration to Background ──────────────────────────

async function setExpiration(durationMs) {
    if (!activeBookmarkId) {
        showStatus("No bookmark found.", "error");
        return;
    }

    try {
        const response = await chrome.runtime.sendMessage({
            type: "ADD_EXPIRATION",
            bookmarkId: activeBookmarkId,
            durationMs,
        });

        if (response && response.success) {
            const MS_PER_DAY = 86_400_000;
            const MS_PER_HOUR = 3_600_000;
            const MS_PER_MIN = 60_000;
            let statusText;

            if (durationMs >= MS_PER_DAY) {
                const days = Math.round(durationMs / MS_PER_DAY);
                statusText = `✓ Burning in ${days} day${days !== 1 ? "s" : ""}`;
            } else if (durationMs >= MS_PER_HOUR) {
                const hours = Math.round(durationMs / MS_PER_HOUR);
                statusText = `✓ Burning in ${hours} hour${hours !== 1 ? "s" : ""}`;
            } else {
                const mins = Math.max(1, Math.round(durationMs / MS_PER_MIN));
                statusText = `✓ Burning in ${mins} minute${mins !== 1 ? "s" : ""}`;
            }

            showStatus(statusText, "success");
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
    setExpiration(days * 86_400_000);
});

// Enter key in custom input.
customDays.addEventListener("keydown", (e) => {
    if (e.key === "Enter") customBtn.click();
});

// ─── Init ───────────────────────────────────────────────────

(async () => {
    // Clear any expiration badge when the user opens the popup.
    chrome.action.setBadgeText({ text: "" });

    activeBookmarkId = await resolveBookmark();

    if (activeBookmarkId) {
        const expirations = (await chrome.runtime.sendMessage({
            type: "GET_EXPIRATIONS",
        })) || {};

        if (expirations && expirations[activeBookmarkId]) {
            const exp = expirations[activeBookmarkId];
            const remaining = exp.expiresAt - Date.now();

            if (remaining > 0) {
                const MS_PER_DAY = 86_400_000;
                const MS_PER_HOUR = 3_600_000;
                const MS_PER_MIN = 60_000;

                let timeText;
                if (remaining >= MS_PER_DAY) {
                    const days = Math.floor(remaining / MS_PER_DAY);
                    timeText = `${days}d left`;
                } else if (remaining >= MS_PER_HOUR) {
                    const hours = Math.floor(remaining / MS_PER_HOUR);
                    timeText = `${hours}h left`;
                } else {
                    const mins = Math.max(1, Math.floor(remaining / MS_PER_MIN));
                    timeText = `${mins}m left`;
                }

                showStatus(`Pending: ${timeText}`, "info");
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

