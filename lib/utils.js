/**
 * utils.js — Shared utilities for UI and library modules.
 */

// ─── Time Constants ─────────────────────────────────────────

export const MS_PER_DAY = 86_400_000;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_MIN = 60_000;

// ─── Time Formatting ────────────────────────────────────────

/**
 * Formats a remaining-time duration (ms) into a compact string.
 * Examples: "3d 5h", "2h 15m", "< 1m", "Expired".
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
 * Formats a duration (ms) into a friendly label.
 * Examples: "3 days", "2 hours", "5 minutes".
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
 * Formats remaining time into a compact label with "left" suffix.
 * Examples: "3d left", "2h left", "1m left".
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
 */
export function escapeHtml(str) {
    if (!str) return "";
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
}

/**
 * Escapes HTML using string replacement — safe in non-DOM contexts
 * (service workers, backup generation).
 */
export function escapeHtmlString(str) {
    if (!str) return "";
    return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

// ─── URL Sanitization ───────────────────────────────────────

const SAFE_PROTOCOLS = new Set(["http:", "https:", "ftp:", "chrome-extension:"]);

/**
 * Returns the URL if it uses a safe protocol, otherwise "#".
 * Prevents XSS via javascript:, data:, or vbscript: URIs in href attributes.
 */
export function sanitizeUrl(url) {
    if (!url) return "#";
    try {
        const parsed = new URL(url);
        return SAFE_PROTOCOLS.has(parsed.protocol) ? url : "#";
    } catch {
        return "#";
    }
}

// ─── Bookmark Utilities ─────────────────────────────────────

/** Chrome's root bookmark node IDs — excluded from visible paths. */
const ROOT_IDS = new Set(["0", "1", "2", "mobile"]);

/**
 * Walks up the bookmark tree from `nodeId` building a breadcrumb
 * path like "Games › Fortnite › Characters".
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
 * Resolves a bookmark ID into a display-friendly object.
 * Returns null if the bookmark no longer exists.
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
        return null;
    }
}

/**
 * Recursively flattens a Chrome bookmark tree into a flat array
 * of bookmark nodes (folders are skipped).
 */
export function flattenBookmarks(nodes, result = []) {
    for (const node of nodes) {
        if (node.url) {
            result.push(node);
        }
        if (node.children) {
            flattenBookmarks(node.children, result);
        }
    }
    return result;
}
