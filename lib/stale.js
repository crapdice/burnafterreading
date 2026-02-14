/**
 * stale.js — Discovers inactive/stale bookmarks (Relic Hunter).
 */

import { MS_PER_DAY, flattenBookmarks } from "./utils.js";

/**
 * Returns the most recent interaction timestamp for a bookmark node.
 * Falls back to dateAdded since dateLastUsed requires Chrome 114+.
 */
function getInteractionTimestamp(node) {
    return Math.max(node.dateLastUsed || 0, node.dateAdded || 0);
}

/**
 * Classifies a bookmark's age into a staleness tier.
 */
function getStalenessTier(ageMs) {
    const days = ageMs / MS_PER_DAY;

    if (days >= 365) return { id: 'ancient', label: 'Ancient (1+ Year)' };
    if (days >= 180) return { id: 'forgotten', label: 'Forgotten (6+ Months)' };
    return { id: 'stale', label: 'Stale (Inactive)' };
}

/**
 * Retrieves the list of ignored bookmark IDs from local storage.
 */
export async function getIgnoredIds() {
    const { ignoredStaleIds = [] } = await chrome.storage.local.get("ignoredStaleIds");
    return ignoredStaleIds;
}

/**
 * Adds a bookmark ID to the ignore list.
 */
export async function ignoreRelic(id) {
    const ignored = await getIgnoredIds();
    if (!ignored.includes(id)) {
        ignored.push(id);
        await chrome.storage.local.set({ ignoredStaleIds: ignored });
    }
}

/**
 * Finds bookmarks older than the specified threshold.
 * Returns tiers grouped by staleness, oldest first.
 */
export async function findStaleBookmarks(thresholdDays, ignoredIds = []) {
    const tree = await chrome.bookmarks.getTree();
    const flat = flattenBookmarks(tree);
    const now = Date.now();
    const thresholdMs = thresholdDays * MS_PER_DAY;
    const ignoredSet = new Set(ignoredIds);

    const staleItems = [];

    for (const node of flat) {
        if (ignoredSet.has(node.id)) continue;

        const interactionTime = getInteractionTimestamp(node);
        const ageMs = now - interactionTime;

        if (ageMs > thresholdMs) {
            staleItems.push({
                ...node,
                ageMs,
                interactionTime,
                tier: getStalenessTier(ageMs)
            });
        }
    }

    staleItems.sort((a, b) => b.ageMs - a.ageMs);

    const tiers = {
        ancient: { label: 'Ancient (1+ Year)', items: [] },
        forgotten: { label: 'Forgotten (6+ Months)', items: [] },
        stale: { label: 'Stale', items: [] }
    };

    for (const item of staleItems) {
        if (tiers[item.tier.id]) {
            tiers[item.tier.id].items.push(item);
        }
    }

    return Object.entries(tiers)
        .filter(([, data]) => data.items.length > 0)
        .map(([id, data]) => ({
            id,
            label: data.label,
            items: data.items
        }));
}
