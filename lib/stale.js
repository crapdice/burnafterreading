/**
 * stale.js — Logic for discovering inactive/stale bookmarks.
 */

import { MS_PER_DAY } from "./utils.js";

/**
 * Calculates the most recent point of engagement.
 * Handles the fact that dateLastUsed is only available in Chrome 114+.
 */
function getInteractionTimestamp(node) {
    const lastUsed = node.dateLastUsed || 0;
    const added = node.dateAdded || 0;
    // Default to 0 if neither exists (though Chrome bookmarks always have dateAdded)
    return Math.max(lastUsed, added);
}

/**
 * Recursively flattens the bookmark tree.
 */
function flattenBookmarks(nodes, result = []) {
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

/**
 * Classifies a node into a "Staleness Tier".
 */
function getStalenessTier(ageMs) {
    const days = ageMs / MS_PER_DAY;

    if (days >= 365) return { id: 'ancient', label: 'Ancient (1+ Year)', color: '#ff4d4d' };
    if (days >= 180) return { id: 'forgotten', label: 'Forgotten (6+ Months)', color: '#ffcc33' };
    return { id: 'stale', label: 'Stale (Inactive)', color: '#8a8ab0' };
}

/**
 * Retrieves the list of ignored bookmark IDs from local storage.
 */
export async function getIgnoredIds() {
    const { ignoredStaleIds = [] } = await chrome.storage.local.get("ignoredStaleIds");
    return ignoredStaleIds;
}

/**
 * Adds a bookmark ID to the ignore list so it's never suggested as stale again.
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

    // Sort by age (oldest first)
    staleItems.sort((a, b) => b.ageMs - a.ageMs);

    // Group by tier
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
