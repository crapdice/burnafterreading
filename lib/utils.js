/**
 * utils.js — Shared utilities for UI modules.
 *
 * Extracted from options.js and popup.js to eliminate duplication
 * and provide a single source of truth for common helpers.
 */

// ─── Time Constants ─────────────────────────────────────────

export const MS_PER_DAY = 86_400_000;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_MIN = 60_000;

// ─── Time Formatting ────────────────────────────────────────

/**
 * Formats a remaining-time duration (in ms) into a compact,
 * human-readable string like "3d 5h", "2h 15m", or "< 1m".
 *
 * @param {number} ms — milliseconds remaining
 * @returns {string}
 */
export function formatTimeLeft(ms) {
    if (ms <= 0) return "Expired";

    const days = Math.floor(ms / MS_PER_DAY);
    const hours = Math.floor((ms % MS_PER_DAY) / MS_PER_HOUR);
    const mins = Math.floor((ms % MS_PER_HOUR) / MS_PER_MIN);

    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    if (mins > 0) return `${mins}m`;
    return "< 1m";
}

/**
 * Formats a duration (in ms) into a friendly label like
 * "3 days", "2 hours", or "5 minutes".
 *
 * Used by popup.js for status messages after setting a timer.
 *
 * @param {number} durationMs — duration in milliseconds
 * @returns {string}
 */
export function formatDurationLabel(durationMs) {
    if (durationMs >= MS_PER_DAY) {
        const days = Math.round(durationMs / MS_PER_DAY);
        return `${days} day${days !== 1 ? "s" : ""}`;
    }
    if (durationMs >= MS_PER_HOUR) {
        const hours = Math.round(durationMs / MS_PER_HOUR);
        return `${hours} hour${hours !== 1 ? "s" : ""}`;
    }
    const mins = Math.max(1, Math.round(durationMs / MS_PER_MIN));
    return `${mins} minute${mins !== 1 ? "s" : ""}`;
}

/**
 * Formats a remaining-time duration into a compact label like
 * "3d left", "2h left", or "1m left".
 *
 * Used by popup.js to show existing timer status.
 *
 * @param {number} ms — milliseconds remaining
 * @returns {string}
 */
export function formatRemainingLabel(ms) {
    if (ms >= MS_PER_DAY) {
        const days = Math.floor(ms / MS_PER_DAY);
        return `${days}d left`;
    }
    if (ms >= MS_PER_HOUR) {
        const hours = Math.floor(ms / MS_PER_HOUR);
        return `${hours}h left`;
    }
    const mins = Math.max(1, Math.floor(ms / MS_PER_MIN));
    return `${mins}m left`;
}

// ─── HTML Escaping ──────────────────────────────────────────

/**
 * Escapes a string for safe insertion into HTML.
 * Uses the browser's own DOM text-node escaping.
 *
 * @param {string} str
 * @returns {string}
 */
export function escapeHtml(str) {
    if (!str) return "";
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
}

// ─── Bookmark Path Resolution ───────────────────────────────

/** Chrome's root bookmark node IDs — excluded from visible paths. */
const ROOT_IDS = new Set(["0", "1", "2"]);

/**
 * Walks up the bookmark tree from `nodeId` to build a
 * breadcrumb path like "Games › Fortnite › Characters".
 *
 * Stops at Chrome's root nodes (Bookmarks Bar, Other Bookmarks).
 *
 * @param {string} nodeId
 * @returns {Promise<string>}
 */
export async function getPath(nodeId) {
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
 * Resolves a bookmark ID into a display-friendly object
 * containing title, URL, folder name, and full ancestor path.
 *
 * Returns null if the bookmark no longer exists.
 *
 * @param {string} bookmarkId
 * @returns {Promise<{ title: string, url: string, folder: string, folderPath: string } | null>}
 */
export async function resolveBookmark(bookmarkId) {
    try {
        const nodes = await chrome.bookmarks.get(bookmarkId);
        if (nodes.length === 0) return null;
        const node = nodes[0];

        const path = await getPath(node.parentId);

        return {
            title: node.title || node.url || "Untitled",
            url: node.url,
            folder: path.split(" › ").pop() || "—",
            folderPath: path,
        };
    } catch {
        return null; // Bookmark deleted.
    }
}
