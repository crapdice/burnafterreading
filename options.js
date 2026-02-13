import { saveSettings } from "./lib/storage.js";
import { findDuplicates, deleteBookmarks } from "./lib/duplicates.js";
import { findStaleBookmarks, ignoreRelic, getIgnoredIds } from "./lib/stale.js";
import { generateBackupHtml } from "./lib/backup.js";

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_MIN = 60_000;

// ─── DOM refs ───────────────────────────────────────────────

const defaultEnabled = document.getElementById("defaultEnabled");
const defaultDays = document.getElementById("defaultDays");
const defaultDurationRow = document.getElementById("defaultDurationRow");
const recycleEnabled = document.getElementById("recycleEnabled");
const recycleDays = document.getElementById("recycleDays");
const recycleDurationRow = document.getElementById("recycleDurationRow");
const runSweepBtn = document.getElementById("runSweep");
const viewStatsBtn = document.getElementById("viewStats");
const statsOutput = document.getElementById("statsOutput");
const statusEl = document.getElementById("status");
const expirationListEl = document.getElementById("expirationList");
const recycleListEl = document.getElementById("recycleList");
const refreshListBtn = document.getElementById("refreshList");
const recycleBulkActions = document.getElementById("recycleBulkActions");
const bulkRestoreBtn = document.getElementById("bulkRestore");
const bulkDeleteBtn = document.getElementById("bulkDelete");
const saveBtn = document.getElementById("saveBtn");
const cfgDefaultExp = document.getElementById("cfgDefaultExp");
const cfgRecycle = document.getElementById("cfgRecycle");
const cfgContextMenu = document.getElementById("cfgContextMenu");
const contextMenuEnabled = document.getElementById("contextMenuEnabled");

// Diagnostics Collapsible
const diagnosticsHeader = document.getElementById("diagnosticsHeader");
const diagnosticsContent = document.getElementById("diagnosticsContent");
const diagnosticsIcon = document.getElementById("diagnosticsIcon");
const diagnosticsStatusEl = document.getElementById("diagnosticsStatus");

// Duplicate Finder
const scanDuplicatesBtn = document.getElementById("scanDuplicatesBtn");
const deleteDuplicatesBtn = document.getElementById("deleteDuplicatesBtn");
const duplicateFinderResults = document.getElementById("duplicateFinderResults");
const duplicateCountText = document.getElementById("duplicateCountText");
const duplicateGroupsList = document.getElementById("duplicateGroupsList");
const duplicateResultsCard = document.getElementById("duplicateResultsCard");
// Relic Hunter Refs
const scanStaleBtn = document.getElementById("scanStaleBtn");
const staleThreshold = document.getElementById("staleThreshold");
const staleResultsCard = document.getElementById("staleResultsCard");
const staleCountText = document.getElementById("staleCountText");
const staleGroupsList = document.getElementById("staleGroupsList");
const recycleStaleBtn = document.getElementById("recycleStaleBtn");
const backupBtn = document.getElementById("backupBtn");
const tabIndicator = document.getElementById("tabIndicator");

// Initialize diagnostics icon to collapsed state (since content starts hidden)
diagnosticsIcon.classList.add("collapsed-icon");

// ─── Backup Logic ───────────────────────────────────────────

backupBtn.addEventListener("click", async () => {
    try {
        backupBtn.disabled = true;
        backupBtn.textContent = "⌛ Generating HTML...";

        const html = await generateBackupHtml();

        const blob = new Blob([html], { type: "text/html" });
        const url = URL.createObjectURL(blob);

        const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const filename = `bookmarks_backup_${timestamp}.html`;

        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showStatus("✓ Backup exported (HTML format).");
    } catch (err) {
        console.error("Backup failed:", err);
        showStatus("Backup failed.", "error");
    } finally {
        backupBtn.disabled = false;
        backupBtn.textContent = "💾 Export Bookmarks (HTML)";
    }
});

// ─── Status ─────────────────────────────────────────────────

function showStatus(text, type = "success") {
    // Add a checkmark if it's a success toast
    const prefix = type === "success" ? "✓ " : "";
    statusEl.textContent = prefix + text;
    statusEl.className = `status header-status ${type}`; // Maintain header-status for positioning
    statusEl.classList.remove("hidden");
    setTimeout(() => statusEl.classList.add("hidden"), 3500);
}

function showDiagnosticsStatus(text, type = "success") {
    diagnosticsStatusEl.textContent = text;
    diagnosticsStatusEl.className = `status ${type}`;
    diagnosticsStatusEl.classList.remove("hidden");
    setTimeout(() => diagnosticsStatusEl.classList.add("hidden"), 5000);
}


// ─── Animations ─────────────────────────────────────────────

/**
 * Triggers the 'ash-out' animation on an element (usually a table row)
 * and then executes a callback (usually re-rendering the list).
 */
function emberizeRemoval(element, onComplete) {
    if (!element) return onComplete();
    element.classList.add("ash-out");
    // Wait for the animation duration (match CSS .ash-out time)
    setTimeout(onComplete, 450);
}

// ─── Time Formatting ────────────────────────────────────────

function formatTimeLeft(ms) {
    if (ms <= 0) return "Expired";

    const days = Math.floor(ms / MS_PER_DAY);
    const hours = Math.floor((ms % MS_PER_DAY) / MS_PER_HOUR);
    const mins = Math.floor((ms % MS_PER_HOUR) / MS_PER_MIN);

    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    if (mins > 0) return `${mins}m`;
    return "< 1m";
}

// ─── Resolve Bookmark Info ──────────────────────────────────

async function getPath(nodeId) {
    const ROOT_IDS = new Set(["0", "1", "2"]);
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

async function resolveBookmark(bookmarkId) {
    try {
        const nodes = await chrome.bookmarks.get(bookmarkId);
        if (nodes.length === 0) return null;
        const node = nodes[0];

        // Resolve parent folder name and full ancestor path.
        // Chrome's root node IDs: "0" (absolute root), "1" (Bookmarks Bar),
        // "2" (Other Bookmarks). We exclude these from the visible path.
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

// ─── Render Active Expirations ──────────────────────────────

async function renderExpirationList(skipSweep = false) {
    const expirations = (await chrome.runtime.sendMessage({
        type: "GET_EXPIRATIONS",
    })) || {};

    const entries = Object.entries(expirations);

    if (entries.length === 0) {
        expirationListEl.innerHTML =
            '<p class="empty-msg">No active expirations.</p>';
        return;
    }

    const now = Date.now();

    // If any entries are past due, trigger an immediate sweep rather
    // than displaying stale "Expired" text while waiting for the alarm.
    // skipSweep prevents infinite recursion if the sweep can't remove an entry.
    if (!skipSweep) {
        const hasExpired = entries.some(([, entry]) => now >= entry.expiresAt);
        if (hasExpired) {
            await chrome.runtime.sendMessage({ type: "RUN_SWEEP" });
            renderExpirationList(true);
            renderRecycleList();
            return;
        }
    }

    // Sort by soonest expiry first.
    entries.sort((a, b) => a[1].expiresAt - b[1].expiresAt);

    // Resolve all bookmark details in parallel.
    const rows = await Promise.all(
        entries.map(async ([id, entry]) => {
            const info = await resolveBookmark(id);
            const remaining = entry.expiresAt - now;
            return { id, info, remaining };
        })
    );

    let html = `
        <table class="expiry-table">
            <thead>
                <tr>
                    <th>Bookmark</th>
                    <th>Folder</th>
                    <th>Expires In</th>
                    <th></th>
                </tr>
            </thead>
            <tbody>`;

    for (const row of rows) {
        if (!row.info) continue; // Bookmark was deleted.

        const urgentClass = row.remaining < MS_PER_HOUR ? " urgent" : "";
        const title = escapeHtml(row.info.title);
        const folder = escapeHtml(row.info.folder);

        html += `
            <tr>
                <td class="title-cell" title="${escapeHtml(row.info.url || "")}">${title}</td>
                <td class="folder-cell" title="${escapeHtml(row.info.folderPath || folder)}">${folder}</td>
                <td class="time-cell${urgentClass}">${formatTimeLeft(row.remaining)}</td>
                <td><button class="btn danger" data-cancel-id="${row.id}">Cancel</button></td>
            </tr>`;
    }

    html += "</tbody></table>";
    expirationListEl.innerHTML = html;

    // Wire cancel buttons.
    expirationListEl.querySelectorAll("[data-cancel-id]").forEach((btn) => {
        btn.addEventListener("click", async () => {
            const row = btn.closest("tr");
            const bookmarkId = btn.dataset.cancelId;

            emberizeRemoval(row, async () => {
                await chrome.runtime.sendMessage({
                    type: "REMOVE_EXPIRATION",
                    bookmarkId,
                });
                showStatus("✓ Expiration cancelled.");
                renderExpirationList();
            });
        });
    });
}

// ─── Render Recycle Queue ───────────────────────────────────

async function renderRecycleList() {
    const queue = (await chrome.runtime.sendMessage({
        type: "GET_RECYCLE_QUEUE",
    })) || {};

    const entries = Object.entries(queue);

    if (entries.length === 0) {
        recycleListEl.innerHTML =
            '<p class="empty-msg">Recycle queue is empty.</p>';
        recycleBulkActions.classList.add("hidden");
        return;
    }

    // Show bulk action buttons when there are items.
    recycleBulkActions.classList.remove("hidden");

    const now = Date.now();
    entries.sort((a, b) => a[1].deleteAt - b[1].deleteAt);

    let html = `
        <table class="expiry-table">
            <thead>
                <tr>
                    <th>Bookmark</th>
                    <th>Purged In</th>
                    <th></th>
                </tr>
            </thead>
            <tbody>`;

    for (const [entryId, entry] of entries) {
        const remaining = entry.deleteAt - now;
        const title = entry.title ? escapeHtml(entry.title) : '<em style="color:#555">Untitled</em>';
        const urgentClass = remaining < MS_PER_HOUR ? " urgent" : "";
        const urlAttr = entry.url ? ` title="${escapeHtml(entry.url)}"` : "";

        html += `
            <tr>
                <td class="title-cell"${urlAttr}><a rel="noopener" target="_blank" href="${entry.url}">${title}</a></td>
                <td class="time-cell${urgentClass}">${formatTimeLeft(remaining)}</td>
                <td class="action-cell">
                    <button class="btn danger small" data-delete-id="${entryId}" title="Delete permanently">✕</button>
                    <button class="btn restore-btn" data-restore-id="${entryId}">Restore</button>
                </td>
            </tr>`;
    }

    html += "</tbody></table>";
    recycleListEl.innerHTML = html;

    // Wire restore buttons.
    recycleListEl.querySelectorAll("[data-restore-id]").forEach((btn) => {
        btn.addEventListener("click", async () => {
            const row = btn.closest("tr");
            const entryId = btn.dataset.restoreId;
            btn.disabled = true;

            emberizeRemoval(row, async () => {
                const result = await chrome.runtime.sendMessage({
                    type: "RESTORE_FROM_RECYCLE",
                    entryId,
                });

                if (result && result.success) {
                    showStatus("✓ Bookmark restored.");
                } else {
                    showStatus("Failed to restore bookmark.", "error");
                }
                renderRecycleList();
            });
        });
    });

    // Wire individual delete buttons.
    recycleListEl.querySelectorAll("[data-delete-id]").forEach((btn) => {
        btn.addEventListener("click", async () => {
            const row = btn.closest("tr");
            const entryId = btn.dataset.deleteId;
            btn.disabled = true;

            emberizeRemoval(row, async () => {
                await chrome.runtime.sendMessage({
                    type: "DELETE_FROM_RECYCLE",
                    entryId,
                });
                showStatus("✓ Entry permanently deleted.");
                renderRecycleList();
            });
        });
    });
}

// ─── Helpers ────────────────────────────────────────────────

function escapeHtml(str) {
    if (!str) return "";
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
}

// ─── Load Settings ──────────────────────────────────────────

async function loadSettings() {
    const settings = await chrome.runtime.sendMessage({ type: "GET_SETTINGS" });

    defaultEnabled.checked = settings.defaultExpirationEnabled;
    defaultDays.value = Math.round(settings.defaultDurationMs / MS_PER_DAY);
    recycleEnabled.checked = settings.recycleEnabled;
    recycleDays.value = Math.round(settings.recycleDurationMs / MS_PER_DAY);
    contextMenuEnabled.checked = settings.contextMenuEnabled !== false; // handle migration case

    toggleVisibility();
}

// ─── Auto-Save Settings ─────────────────────────────────────

/**
 * Reads the current form state, validates, and persists to storage.
 * Called automatically on checkbox toggle (change) and number field
 * blur/enter (change event — NOT input, so partial typing is safe).
 */
async function autoSave() {
    const days = parseInt(defaultDays.value, 10);
    const rDays = parseInt(recycleDays.value, 10);

    // Silently skip if values are out of range — user may still be editing.
    if (isNaN(days) || days < 1 || days > 365) return;
    if (isNaN(rDays) || rDays < 1 || rDays > 90) return;

    const payload = {
        defaultExpirationEnabled: defaultEnabled.checked,
        defaultDurationMs: days * MS_PER_DAY,
        recycleEnabled: recycleEnabled.checked,
        recycleDurationMs: rDays * MS_PER_DAY,
        contextMenuEnabled: contextMenuEnabled.checked,
    };

    await saveSettings(payload);
    showStatus("✓ Saved");
}

// ─── Toggle Field Visibility ────────────────────────────────

function toggleVisibility() {
    defaultDurationRow.style.display = defaultEnabled.checked ? "flex" : "none";
    recycleDurationRow.style.display = recycleEnabled.checked ? "flex" : "none";
}

// ─── Diagnostics ────────────────────────────────────────────

async function doRunSweep() {
    const result = await chrome.runtime.sendMessage({ type: "RUN_SWEEP" });
    showDiagnosticsStatus(
        `Sweep complete — ${result.expiredCount} expired, ${result.recycledCount} recycled, ${result.deletedCount} deleted.`
    );
    renderExpirationList();
    renderRecycleList();
}

async function viewStats() {
    const expirations = (await chrome.runtime.sendMessage({
        type: "GET_EXPIRATIONS",
    })) || {};

    const recycleQueue = (await chrome.runtime.sendMessage({
        type: "GET_RECYCLE_QUEUE",
    })) || {};

    const now = Date.now();
    const activeCount = Object.keys(expirations).length;
    const recycleCount = Object.keys(recycleQueue).length;

    let nextExpiry = Infinity;
    for (const entry of Object.values(expirations)) {
        if (entry.expiresAt < nextExpiry) nextExpiry = entry.expiresAt;
    }

    const lines = [
        `Active expirations:  ${activeCount} `,
        `In recycle queue:    ${recycleCount} `,
        `Deferred moves:      ${(await chrome.storage.local.get("deferredMoves")).deferredMoves?.length || 0}`
    ];

    if (nextExpiry < Infinity) {
        const hoursLeft = Math.max(0, (nextExpiry - now) / MS_PER_HOUR).toFixed(1);
        lines.push(`Next expiry in:      ${hoursLeft} h`);
    }

    statsOutput.textContent = lines.join("\n");
    statsOutput.classList.remove("hidden");
}

// ─── Duplicate Finder ───────────────────────────────────────

async function doScanDuplicates() {
    scanDuplicatesBtn.disabled = true;
    scanDuplicatesBtn.textContent = "Scanning...";
    duplicateGroupsList.innerHTML = ""; // Clear previous results immediately

    // Show the results card now that the user has interacted
    duplicateResultsCard.classList.remove("hidden");
    staleResultsCard.classList.add("hidden");

    const groups = await findDuplicates();

    scanDuplicatesBtn.disabled = false;
    scanDuplicatesBtn.textContent = "🔍 Scan All Bookmarks";

    if (groups.length === 0) {
        duplicateFinderResults.classList.add("hidden");
        showStatus("No duplicates found!");
        return;
    }

    duplicateFinderResults.classList.remove("hidden");
    const totalDuplicates = groups.reduce((acc, g) => acc + g.duplicates.length, 0);
    duplicateCountText.textContent = `Found ${totalDuplicates} duplicate${totalDuplicates !== 1 ? 's' : ''} in ${groups.length} group${groups.length !== 1 ? 's' : ''}.`;

    // Render groups
    let html = "";
    for (const group of groups) {
        // Use group.url (the original raw URL) as the header
        html += `
            <div class="duplicate-group">
                <div class="duplicate-group-header" title="${escapeHtml(group.url)}">${escapeHtml(group.url)}</div>
                <div class="duplicate-items">
                    <div class="duplicate-item" title="${escapeHtml(group.original.title)}">
                        <span class="dup-item-content">
                            <span class="master-badge">KEEP</span>
                            <span class="path">${escapeHtml(group.original.folderPath)}</span>
                            <span class="title">${escapeHtml(group.original.title || 'Untitled')}</span>
                        </span>
                    </div>`;

        for (const dup of group.duplicates) {
            html += `
                    <div class="duplicate-item" title="${escapeHtml(dup.title)}">
                        <span class="dup-item-content">
                            <span class="duplicate-badge">REMOVE</span>
                            <span class="path">${escapeHtml(dup.folderPath)}</span>
                            <span class="title">${escapeHtml(dup.title || 'Untitled')}</span>
                        </span>
                    </div>`;
        }

        html += `</div></div>`;
    }
    duplicateGroupsList.innerHTML = html;

    // Store the IDs for deletion
    const allDuplicateIds = groups.flatMap(g => g.duplicates.map(d => d.id));
    deleteDuplicatesBtn.onclick = async () => {
        if (!confirm(`Are you sure you want to delete ${allDuplicateIds.length} duplicate bookmarks? This action cannot be undone.`)) return;

        deleteDuplicatesBtn.disabled = true;
        deleteDuplicatesBtn.textContent = "Deleting...";

        await deleteBookmarks(allDuplicateIds);

        showStatus(`✓ Deleted ${allDuplicateIds.length} duplicates.`);
        duplicateFinderResults.classList.add("hidden");
        renderExpirationList();
    };
}

// ─── Relic Hunter ───────────────────────────────────────────

async function doScanStale() {
    scanStaleBtn.disabled = true;
    scanStaleBtn.textContent = "Hunting Relics...";
    staleGroupsList.innerHTML = "";

    // Show the results card
    staleResultsCard.classList.remove("hidden");
    duplicateResultsCard.classList.add("hidden");

    const thresholdDays = parseInt(staleThreshold.value, 10);
    const ignoredIds = await getIgnoredIds();
    const tiers = await findStaleBookmarks(thresholdDays, ignoredIds);

    scanStaleBtn.disabled = false;
    scanStaleBtn.textContent = "🏹 Hunt for Relics";

    if (tiers.length === 0) {
        staleGroupsList.innerHTML = `<div class="placeholder-content"><p>Your gems are fresh! No relics found for this threshold.</p></div>`;
        staleCountText.textContent = "Found 0 relics.";
        recycleStaleBtn.classList.add("hidden");
        return;
    }

    recycleStaleBtn.classList.remove("hidden");
    const totalRelics = tiers.reduce((acc, t) => acc + t.items.length, 0);
    staleCountText.textContent = `Found ${totalRelics} relic${totalRelics !== 1 ? 's' : ''}.`;

    let html = "";
    for (const tier of tiers) {
        html += `
            <div class="duplicate-group">
                <div class="duplicate-group-header">${escapeHtml(tier.label)}</div>
                <div class="duplicate-items">`;

        for (const item of tier.items) {
            const path = await getPath(item.parentId);
            const daysOld = Math.floor(item.ageMs / MS_PER_DAY);
            const dateStr = new Date(item.interactionTime).toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'short',
                day: 'numeric'
            });

            html += `
                <div class="duplicate-item" id="relic-${item.id}">
                    <span class="dup-item-content">
                        <a href="${escapeHtml(item.url)}" target="_blank" class="relic-link" title="Open Bookmark">🔗</a>
                        <span class="path" title="${escapeHtml(path)}">${escapeHtml(path)}</span>
                        <span class="title" title="${escapeHtml(item.title)}">${escapeHtml(item.title || 'Untitled')}</span>
                        <span class="meta" title="${daysOld}d inactive">${dateStr}</span>
                    </span>
                    <div class="item-actions">
                        <button class="btn accent tiny pin-btn" data-id="${item.id}" title="Never suggest this again">Keep</button>
                    </div>
                </div>`;
        }
        html += `</div></div>`;
    }
    staleGroupsList.innerHTML = html;

    // Pin/Ignore event
    staleGroupsList.querySelectorAll(".pin-btn").forEach(btn => {
        btn.onclick = async () => {
            await ignoreRelic(btn.dataset.id);
            const row = document.getElementById(`relic-${btn.dataset.id}`);
            if (row) row.style.opacity = "0.3";
            btn.disabled = true;
            btn.textContent = "Pinned";
        };
    });

    // Bulk Recycle
    const allRelicIds = tiers.flatMap(t => t.items.map(i => i.id));
    recycleStaleBtn.onclick = async () => {
        if (!confirm(`Move these ${allRelicIds.length} bookmarks to the recycle bin?`)) return;

        recycleStaleBtn.disabled = true;
        recycleStaleBtn.textContent = "Recycling...";

        for (const id of allRelicIds) {
            await chrome.runtime.sendMessage({ type: "MOVE_TO_RECYCLE", bookmarkId: id });
        }

        showStatus(`✓ ${allRelicIds.length} bookmarks sent to recycler.`);
        staleResultsCard.classList.add("hidden");
        renderRecycleList();
    };
}

// ─── Config Readout ─────────────────────────────────────────

/**
 * Renders the "Saved Configuration" card from the persisted
 * settings in chrome.storage.local. This is the ground truth
 * — not the form field values.
 */
async function renderConfigReadout() {
    const settings = await chrome.runtime.sendMessage({ type: "GET_SETTINGS" });

    // Default Expiration
    if (settings.defaultExpirationEnabled) {
        const days = Math.round(settings.defaultDurationMs / MS_PER_DAY);
        cfgDefaultExp.innerHTML = `<span class="cfg-on">ON</span> — ${days} day${days !== 1 ? "s" : ""}`;
    } else {
        cfgDefaultExp.innerHTML = `<span class="cfg-off">OFF</span>`;
    }

    // Recycle Folder
    if (settings.recycleEnabled) {
        const days = Math.round(settings.recycleDurationMs / MS_PER_DAY);
        cfgRecycle.innerHTML = `<span class="cfg-on">ON</span> — bookmarks burn in ${days} day${days !== 1 ? "s" : ""}`;
    } else {
        cfgRecycle.innerHTML = `<span class="cfg-off">OFF</span>`;
    }

    // Context Menu
    if (settings.contextMenuEnabled !== false) {
        cfgContextMenu.innerHTML = `<span class="cfg-on">ON</span>`;
    } else {
        cfgContextMenu.innerHTML = `<span class="cfg-off">OFF</span>`;
    }
}

// Update config readout whenever storage changes.
chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings) {
        renderConfigReadout();
    }
});

// ─── Event Wiring ───────────────────────────────────────────

// Auto-save: checkboxes fire immediately on toggle.
defaultEnabled.addEventListener("change", () => {
    toggleVisibility();
    autoSave();
});
recycleEnabled.addEventListener("change", () => {
    toggleVisibility();
    autoSave();
});
contextMenuEnabled.addEventListener("change", () => {
    autoSave();
});

// Auto-save: number fields fire on blur or Enter (change event),
// NOT on every keystroke (input event), so partial typing is safe.
defaultDays.addEventListener("change", autoSave);
recycleDays.addEventListener("change", autoSave);

// Explicit save button (redundancy for users who prefer clicking save).
saveBtn.addEventListener("click", async () => {
    await autoSave();
});

runSweepBtn.addEventListener("click", doRunSweep);
viewStatsBtn.addEventListener("click", viewStats);
refreshListBtn.addEventListener("click", () => {
    renderExpirationList();
    renderRecycleList();
});

scanDuplicatesBtn.addEventListener("click", doScanDuplicates);
scanStaleBtn.addEventListener("click", doScanStale);

// Tab Switching
document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
        const target = btn.dataset.tab;

        // Update buttons
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");

        // Update content
        document.querySelectorAll(".tab-content").forEach((content) => {
            content.classList.remove("active");
            if (content.id === target) {
                content.classList.add("active");
            }
        });

        updateTabIndicator(btn);
    });
});

function updateTabIndicator(activeBtn) {
    if (!activeBtn || !tabIndicator) return;
    tabIndicator.style.width = `${activeBtn.offsetWidth}px`;
    tabIndicator.style.left = `${activeBtn.offsetLeft}px`;
}

diagnosticsHeader.addEventListener("click", () => {
    diagnosticsContent.classList.toggle("hidden");
    diagnosticsIcon.classList.toggle("collapsed-icon");
});

bulkRestoreBtn.addEventListener("click", async () => {
    bulkRestoreBtn.disabled = true;
    bulkRestoreBtn.textContent = "Restoring...";

    const result = await chrome.runtime.sendMessage({ type: "BULK_RESTORE_RECYCLE" });

    if (result && result.success) {
        showStatus(`✓ Restored ${result.restored} of ${result.total} bookmarks.`);
    } else {
        showStatus("Bulk restore failed.", "error");
    }

    bulkRestoreBtn.disabled = false;
    bulkRestoreBtn.textContent = "↩ Restore All";
    renderRecycleList();
    renderExpirationList();
});

bulkDeleteBtn.addEventListener("click", async () => {
    bulkDeleteBtn.disabled = true;
    bulkDeleteBtn.textContent = "Deleting...";

    await chrome.runtime.sendMessage({ type: "BULK_DELETE_RECYCLE" });

    showStatus("✓ Recycle queue permanently cleared.");
    bulkDeleteBtn.disabled = false;
    bulkDeleteBtn.textContent = "✕ Delete All";
    renderRecycleList();
});

// ─── Auto-Refresh ───────────────────────────────────────────
// Refresh the live data panels every 15 seconds so the user
// always sees current state without needing to click Refresh.

const AUTO_REFRESH_MS = 15_000;
setInterval(() => {
    renderExpirationList();
    renderRecycleList();
}, AUTO_REFRESH_MS);

// ─── Init ───────────────────────────────────────────────────

loadSettings();
renderConfigReadout();
renderExpirationList();
renderRecycleList();

// Initialize tab indicator position
setTimeout(() => {
    const activeBtn = document.querySelector(".tab-btn.active");
    updateTabIndicator(activeBtn);
}, 100);


