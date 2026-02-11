/**
 * test_logic.js — TDD tests for the new recycle-as-metadata architecture.
 *
 * Validates:
 *   1. moveToRecycle: deletes bookmark, stores full metadata in recycleQueue
 *   2. restoreFromRecycle: re-creates bookmark from stored metadata, removes queue entry
 *   3. sweepRecycleQueue: purges expired metadata entries (no bookmark operations)
 *   4. handleBookmarkRemoved: cleans expirations but does NOT touch recycleQueue
 *   5. Recycle queue entry shape: { url, title, originalParentId, deleteAt }
 *   6. Popup status message handles sub-day durations (regression check)
 *
 * Run: node test_logic.js
 */

let passed = 0;
let failed = 0;

function assert(condition, name) {
    if (condition) {
        console.log(`  ✓ ${name}`);
        passed++;
    } else {
        console.error(`  ✗ FAIL: ${name}`);
        failed++;
    }
}

// ═══════════════════════════════════════════════════════════════
// MOCK INFRASTRUCTURE
// ═══════════════════════════════════════════════════════════════

// Simulates chrome.storage.local
let mockStorage = {};

// Simulates chrome.bookmarks (in-memory)
let mockBookmarks = {};
let bookmarkIdCounter = 100;
let deletedBookmarkIds = [];
let createdBookmarks = [];

function resetMocks() {
    mockStorage = {
        expirations: {},
        recycleQueue: {},
    };
    mockBookmarks = {};
    bookmarkIdCounter = 100;
    deletedBookmarkIds = [];
    createdBookmarks = [];
}

// Mock chrome.bookmarks.get
function mockBookmarkGet(id) {
    if (mockBookmarks[id]) return [mockBookmarks[id]];
    throw new Error(`Bookmark ${id} not found`);
}

// Mock chrome.bookmarks.remove
function mockBookmarkRemove(id) {
    if (!mockBookmarks[id]) throw new Error(`Bookmark ${id} not found`);
    deletedBookmarkIds.push(id);
    delete mockBookmarks[id];
}

// Mock chrome.bookmarks.create
function mockBookmarkCreate(props) {
    const id = String(bookmarkIdCounter++);
    const node = { id, ...props };
    mockBookmarks[id] = node;
    createdBookmarks.push(node);
    return node;
}

// ─── Storage helpers (mirror lib/storage.js) ────────────────

function getExpirations() { return { ...(mockStorage.expirations || {}) }; }
function getRecycleQueue() { return { ...(mockStorage.recycleQueue || {}) }; }
function saveExpirations(map) { mockStorage.expirations = { ...map }; }
function saveRecycleQueue(map) { mockStorage.recycleQueue = { ...map }; }
function removeExpiration(id) { delete mockStorage.expirations[id]; }
function removeFromRecycleQueue(id) { delete mockStorage.recycleQueue[id]; }
function addToRecycleQueue(entryId, metadata) {
    mockStorage.recycleQueue[entryId] = { ...metadata };
}

// ─── Business logic (mirrors the NEW design) ───────────────

/**
 * NEW moveToRecycle: deletes bookmark immediately, stores metadata.
 */
function moveToRecycle(bookmarkId, recycleDurationMs) {
    // 1. Get bookmark info before deleting
    let nodes;
    try {
        nodes = mockBookmarkGet(bookmarkId);
    } catch {
        return; // Already gone
    }
    const { url, title, parentId } = nodes[0];

    // 2. Delete the bookmark immediately
    try {
        mockBookmarkRemove(bookmarkId);
    } catch {
        return; // Already gone
    }

    // 3. Store metadata in recycle queue
    const deleteAt = Date.now() + recycleDurationMs;
    addToRecycleQueue(bookmarkId, { url, title, originalParentId: parentId, deleteAt });
}

/**
 * NEW restoreFromRecycle: re-creates a bookmark from stored metadata.
 */
function restoreFromRecycle(entryId) {
    const queue = getRecycleQueue();
    const entry = queue[entryId];
    if (!entry) return null;

    // Re-create the bookmark
    const bookmark = mockBookmarkCreate({
        parentId: entry.originalParentId,
        title: entry.title,
        url: entry.url,
    });

    // Remove from queue
    removeFromRecycleQueue(entryId);
    return bookmark;
}

/**
 * NEW sweepRecycleQueue: only purges expired metadata. No bookmark operations.
 */
function sweepRecycleQueue() {
    const queue = getRecycleQueue();
    const now = Date.now();
    let purgedCount = 0;

    for (const [entryId, entry] of Object.entries(queue)) {
        if (now >= entry.deleteAt) {
            delete queue[entryId];
            purgedCount++;
        }
    }

    if (purgedCount > 0) {
        saveRecycleQueue(queue);
    }
    return purgedCount;
}

/**
 * NEW handleBookmarkRemoved: only cleans expirations, NOT recycleQueue.
 */
function handleBookmarkRemoved(bookmarkId) {
    removeExpiration(bookmarkId);
    // Intentionally does NOT touch recycleQueue.
    // RecycleQueue stores metadata for already-deleted bookmarks.
}

// ═══════════════════════════════════════════════════════════════
// TEST 1: moveToRecycle deletes bookmark and stores metadata
// ═══════════════════════════════════════════════════════════════

console.log("\n── Test 1: moveToRecycle deletes bookmark, stores metadata ──\n");

resetMocks();
mockBookmarks["bm_50"] = {
    id: "bm_50",
    url: "https://example.com/article",
    title: "Great Article",
    parentId: "1",
};
mockStorage.expirations["bm_50"] = { expiresAt: Date.now() - 1000, originalParentId: "1" };

moveToRecycle("bm_50", 259_200_000); // 3-day recycle

assert(mockBookmarks["bm_50"] === undefined, "Bookmark is deleted from browser");
assert(deletedBookmarkIds.includes("bm_50"), "chrome.bookmarks.remove was called");

const queueEntry = mockStorage.recycleQueue["bm_50"];
assert(queueEntry !== undefined, "Entry added to recycleQueue");
assert(queueEntry.url === "https://example.com/article", "Queue entry stores URL");
assert(queueEntry.title === "Great Article", "Queue entry stores title");
assert(queueEntry.originalParentId === "1", "Queue entry stores originalParentId");
assert(typeof queueEntry.deleteAt === "number", "Queue entry stores deleteAt timestamp");
assert(queueEntry.deleteAt > Date.now(), "deleteAt is in the future");

// ═══════════════════════════════════════════════════════════════
// TEST 2: restoreFromRecycle re-creates bookmark
// ═══════════════════════════════════════════════════════════════

console.log("\n── Test 2: restoreFromRecycle re-creates bookmark ──\n");

resetMocks();
mockStorage.recycleQueue["old_bm"] = {
    url: "https://example.com/restore-me",
    title: "Restore Me",
    originalParentId: "5",
    deleteAt: Date.now() + 999999,
};

const restored = restoreFromRecycle("old_bm");

assert(restored !== null, "Restore returns a bookmark node");
assert(restored.url === "https://example.com/restore-me", "Restored bookmark has correct URL");
assert(restored.title === "Restore Me", "Restored bookmark has correct title");
assert(restored.parentId === "5", "Restored bookmark is in original folder");
assert(mockBookmarks[restored.id] !== undefined, "Bookmark exists in browser");
assert(mockStorage.recycleQueue["old_bm"] === undefined, "Entry removed from recycleQueue");

// ═══════════════════════════════════════════════════════════════
// TEST 3: restoreFromRecycle with non-existent entry
// ═══════════════════════════════════════════════════════════════

console.log("\n── Test 3: restoreFromRecycle with missing entry ──\n");

resetMocks();
const result = restoreFromRecycle("ghost_id");
assert(result === null, "Returns null for non-existent entry");
assert(createdBookmarks.length === 0, "No bookmark created");

// ═══════════════════════════════════════════════════════════════
// TEST 4: sweepRecycleQueue purges expired entries, keeps active ones
// ═══════════════════════════════════════════════════════════════

console.log("\n── Test 4: sweepRecycleQueue purges only expired entries ──\n");

resetMocks();
mockStorage.recycleQueue = {
    expired_1: { url: "https://old.com", title: "Old", originalParentId: "1", deleteAt: Date.now() - 1000 },
    expired_2: { url: "https://older.com", title: "Older", originalParentId: "1", deleteAt: Date.now() - 5000 },
    active_1: { url: "https://keep.com", title: "Keep", originalParentId: "2", deleteAt: Date.now() + 999999 },
};

const purged = sweepRecycleQueue();

assert(purged === 2, "2 entries purged");
assert(mockStorage.recycleQueue["expired_1"] === undefined, "Expired entry 1 removed");
assert(mockStorage.recycleQueue["expired_2"] === undefined, "Expired entry 2 removed");
assert(mockStorage.recycleQueue["active_1"] !== undefined, "Active entry preserved");
assert(deletedBookmarkIds.length === 0, "NO chrome.bookmarks.remove calls (metadata-only purge)");

// ═══════════════════════════════════════════════════════════════
// TEST 5: handleBookmarkRemoved does NOT touch recycleQueue
// ═══════════════════════════════════════════════════════════════

console.log("\n── Test 5: handleBookmarkRemoved skips recycleQueue ──\n");

resetMocks();
mockStorage.expirations["bm_99"] = { expiresAt: Date.now() + 9999, originalParentId: "1" };
mockStorage.recycleQueue["bm_99"] = {
    url: "https://recycled.com",
    title: "Recycled",
    originalParentId: "1",
    deleteAt: Date.now() + 999999,
};

handleBookmarkRemoved("bm_99");

assert(mockStorage.expirations["bm_99"] === undefined, "Expiration cleaned");
assert(mockStorage.recycleQueue["bm_99"] !== undefined, "RecycleQueue entry PRESERVED (not deleted)");

// ═══════════════════════════════════════════════════════════════
// TEST 6: Queue entry shape validation (no leftover old format)
// ═══════════════════════════════════════════════════════════════

console.log("\n── Test 6: Queue entry has required metadata fields ──\n");

resetMocks();
mockBookmarks["bm_shape"] = {
    id: "bm_shape",
    url: "https://shape-test.com",
    title: "Shape Test",
    parentId: "3",
};

moveToRecycle("bm_shape", 100_000);

const shapeEntry = mockStorage.recycleQueue["bm_shape"];
const requiredKeys = ["url", "title", "originalParentId", "deleteAt"];
for (const key of requiredKeys) {
    assert(shapeEntry.hasOwnProperty(key), `Entry has required key: ${key}`);
}
assert(!shapeEntry.hasOwnProperty("bookmarkId"), "Entry does NOT have bookmarkId (not needed)");

// ═══════════════════════════════════════════════════════════════
// TEST 7: Popup status message regression check (from prior fix)
// ═══════════════════════════════════════════════════════════════

console.log("\n── Test 7: Popup status message regression ──\n");

function formatStatus(durationMs) {
    const MS_PER_DAY = 86_400_000;
    const MS_PER_HOUR = 3_600_000;
    const MS_PER_MIN = 60_000;
    if (durationMs >= MS_PER_DAY) {
        const days = Math.round(durationMs / MS_PER_DAY);
        return `✓ Expires in ${days} day${days !== 1 ? "s" : ""}`;
    } else if (durationMs >= MS_PER_HOUR) {
        const hours = Math.round(durationMs / MS_PER_HOUR);
        return `✓ Expires in ${hours} hour${hours !== 1 ? "s" : ""}`;
    } else {
        const mins = Math.max(1, Math.round(durationMs / MS_PER_MIN));
        return `✓ Expires in ${mins} minute${mins !== 1 ? "s" : ""}`;
    }
}

assert(formatStatus(60_000) === "✓ Expires in 1 minute", "1-min shows '1 minute'");
assert(formatStatus(86_400_000) === "✓ Expires in 1 day", "1 day shows '1 day'");
assert(formatStatus(259_200_000) === "✓ Expires in 3 days", "3 days shows '3 days'");

// ═══════════════════════════════════════════════════════════════
// Summary
// ═══════════════════════════════════════════════════════════════

console.log(`\n═══ Results: ${passed} passed, ${failed} failed ═══\n`);
process.exit(failed > 0 ? 1 : 0);
