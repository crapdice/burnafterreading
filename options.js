import { saveSettings } from "./lib/storage.js";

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

// Initialize diagnostics icon to collapsed state (since content starts hidden)
diagnosticsIcon.classList.add("collapsed-icon");

// ─── Status ─────────────────────────────────────────────────

function showStatus(text, type = "success") {
    statusEl.textContent = text;
    statusEl.className = `status ${type}`;
    statusEl.classList.remove("hidden");
    setTimeout(() => statusEl.classList.add("hidden"), 3000);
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

async function resolveBookmark(bookmarkId) {
    try {
        const nodes = await chrome.bookmarks.get(bookmarkId);
        if (nodes.length === 0) return null;
        const node = nodes[0];

        // Resolve parent folder name and full ancestor path.
        // Chrome's root node IDs: "0" (absolute root), "1" (Bookmarks Bar),
        // "2" (Other Bookmarks). We exclude these from the visible path.
        const ROOT_IDS = new Set(["0", "1", "2"]);
        let folderName = "—";
        let folderPath = "";
        try {
            // Walk up the parent chain to build the full path.
            const pathSegments = [];
            let currentId = node.parentId;
            while (currentId && !ROOT_IDS.has(currentId)) {
                const parents = await chrome.bookmarks.get(currentId);
                if (parents.length === 0) break;
                const parent = parents[0];
                pathSegments.unshift(parent.title || "Untitled Folder");
                currentId = parent.parentId;
            }
            if (pathSegments.length > 0) {
                folderName = pathSegments[pathSegments.length - 1];
                folderPath = pathSegments.join(" › ");
            }
        } catch {
            // Parent gone.
        }

        return {
            title: node.title || node.url || "Untitled",
            url: node.url,
            folder: folderName,
            folderPath: folderPath,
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
    ];

    if (nextExpiry < Infinity) {
        const hoursLeft = Math.max(0, (nextExpiry - now) / MS_PER_HOUR).toFixed(1);
        lines.push(`Next expiry in:      ${hoursLeft} h`);
    }

    statsOutput.textContent = lines.join("\n");
    statsOutput.classList.remove("hidden");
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
    showStatus("✓ Settings saved.");
});

runSweepBtn.addEventListener("click", doRunSweep);
viewStatsBtn.addEventListener("click", viewStats);
refreshListBtn.addEventListener("click", () => {
    renderExpirationList();
    renderRecycleList();
});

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
    });
});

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

