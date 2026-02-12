/**
 * storage.js — Single source of truth for all chrome.storage.local access.
 *
 * Keys:
 *   "settings"      — global config (defaults, recycle toggle, presets)
 *   "expirations"   — map of bookmarkId → { expiresAt, originalParentId }
 *   "recycleQueue"  — map of entryId → { url, title, originalParentId, deleteAt }
 */

const DEFAULT_SETTINGS = Object.freeze({
    defaultExpirationEnabled: false,
    defaultDurationMs: 604_800_000,       // 7 days
    recycleEnabled: true,
    recycleDurationMs: 259_200_000,       // 3 days
    presets: [86_400_000, 259_200_000, 604_800_000, 2_592_000_000], // 1d, 3d, 7d, 30d
    contextMenuEnabled: true,
});

// ─── Helpers ────────────────────────────────────────────────

function get(key) {
    return new Promise((resolve) => {
        chrome.storage.local.get(key, (result) => resolve(result[key]));
    });
}

function set(obj) {
    return new Promise((resolve) => {
        chrome.storage.local.set(obj, resolve);
    });
}

// ─── Settings ───────────────────────────────────────────────

export async function getSettings() {
    const stored = await get("settings");
    return { ...DEFAULT_SETTINGS, ...stored };
}

export async function saveSettings(partial) {
    const current = await getSettings();
    const merged = { ...current, ...partial };
    await set({ settings: merged });
    return merged;
}

// ─── Expirations Mutex ──────────────────────────────────────
// Serializes all read-modify-write operations on the expirations
// map to eliminate race conditions between the sweep, event
// listeners, and popup/options UI messages.

let _expLockChain = Promise.resolve();

function withExpirationsLock(fn) {
    let resolve;
    const prev = _expLockChain;
    _expLockChain = new Promise((r) => { resolve = r; });
    return prev.then(() => fn()).finally(() => resolve());
}

// ─── Expirations ────────────────────────────────────────────

export async function getExpirations() {
    return (await get("expirations")) || {};
}

export async function setExpiration(bookmarkId, expiresAt, originalParentId) {
    return withExpirationsLock(async () => {
        const map = await getExpirations();
        map[bookmarkId] = { expiresAt, originalParentId };
        await set({ expirations: map });
    });
}

export async function removeExpiration(bookmarkId) {
    return withExpirationsLock(async () => {
        const map = await getExpirations();
        delete map[bookmarkId];
        await set({ expirations: map });
    });
}

/**
 * Atomically removes a batch of bookmark IDs from the expirations map.
 * Used by the sweep to remove all processed entries in a single locked
 * transaction, preventing overwrite of entries added during the sweep.
 *
 * @param {string[]} ids — bookmark IDs to remove
 */
export async function removeExpiredEntries(ids) {
    return withExpirationsLock(async () => {
        const map = await getExpirations();
        for (const id of ids) {
            delete map[id];
        }
        await set({ expirations: map });
    });
}

export async function clearExpirations() {
    await set({ expirations: {} });
}

// ─── Recycle Queue ──────────────────────────────────────────

export async function getRecycleQueue() {
    return (await get("recycleQueue")) || {};
}

export async function addToRecycleQueue(entryId, metadata) {
    const map = await getRecycleQueue();
    map[entryId] = metadata;
    await set({ recycleQueue: map });
}

export async function removeFromRecycleQueue(bookmarkId) {
    const map = await getRecycleQueue();
    delete map[bookmarkId];
    await set({ recycleQueue: map });
}

export async function clearRecycleQueue() {
    await set({ recycleQueue: {} });
}



// ─── Bulk ───────────────────────────────────────────────────

export async function saveExpirations(map) {
    await set({ expirations: map });
}

export async function saveRecycleQueue(map) {
    await set({ recycleQueue: map });
}
