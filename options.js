/**
 * options.js — Settings page logic.
 *
 * Loads current settings, renders active expirations & recycle queue,
 * and provides diagnostic actions.
 */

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
const saveBtn = document.getElementById("saveBtn");
const runSweepBtn = document.getElementById("runSweep");
const viewStatsBtn = document.getElementById("viewStats");
const statsOutput = document.getElementById("statsOutput");
const statusEl = document.getElementById("status");
const expirationListEl = document.getElementById("expirationList");
const recycleListEl = document.getElementById("recycleList");
const refreshListBtn = document.getElementById("refreshList");

// ─── Status ─────────────────────────────────────────────────

function showStatus(text, type = "success") {
    statusEl.textContent = text;
    statusEl.className = `status ${type}`;
    statusEl.classList.remove("hidden");
    setTimeout(() => statusEl.classList.add("hidden"), 3000);
}

// ─── Time Formatting ────────────────────────────────────────

function formatTimeLeft(ms) {
    if (ms <= 0) return "Expired";

    const days = Math.floor(ms / MS_PER_DAY);
    const hours = Math.floor((ms % MS_PER_DAY) / MS_PER_HOUR);
    const mins = Math.floor((ms % MS_PER_HOUR) / MS_PER_MIN);

    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${mins}m`;
}

// ─── Resolve Bookmark Info ──────────────────────────────────

async function resolveBookmark(bookmarkId) {
    try {
        const nodes = await chrome.bookmarks.get(bookmarkId);
        if (nodes.length === 0) return null;
        const node = nodes[0];

        // Resolve parent folder name.
        let folderName = "—";
        try {
            const parents = await chrome.bookmarks.get(node.parentId);
            if (parents.length > 0) folderName = parents[0].title || "Root";
        } catch {
            // Parent gone.
        }

        return {
            title: node.title || node.url || "Untitled",
            url: node.url,
            folder: folderName,
        };
    } catch {
        return null; // Bookmark deleted.
    }
}

// ─── Render Active Expirations ──────────────────────────────

async function renderExpirationList() {
    const expirations = (await chrome.runtime.sendMessage({
        type: "GET_EXPIRATIONS",
    })) || {};

    const entries = Object.entries(expirations);

    if (entries.length === 0) {
        expirationListEl.innerHTML =
            '<p class="empty-msg">No active expirations.</p>';
        return;
    }

    // Sort by soonest expiry first.
    const now = Date.now();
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
                <td>${folder}</td>
                <td class="time-cell${urgentClass}">${formatTimeLeft(row.remaining)}</td>
                <td><button class="btn danger" data-cancel-id="${row.id}">Cancel</button></td>
            </tr>`;
    }

    html += "</tbody></table>";
    expirationListEl.innerHTML = html;

    // Wire cancel buttons.
    expirationListEl.querySelectorAll("[data-cancel-id]").forEach((btn) => {
        btn.addEventListener("click", async () => {
            const bookmarkId = btn.dataset.cancelId;
            await chrome.runtime.sendMessage({
                type: "REMOVE_EXPIRATION",
                bookmarkId,
            });
            showStatus("✓ Expiration cancelled.");
            renderExpirationList();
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
        return;
    }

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
        const titleText = entry.title ? escapeHtml(entry.title) : '<em style="color:#555">Untitled</em>';
        const title = entry.url
            ? `<a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer">${titleText}</a>`
            : titleText;
        const urgentClass = remaining < MS_PER_HOUR ? " urgent" : "";
        const urlAttr = entry.url ? ` title="${escapeHtml(entry.url)}"` : "";

        html += `
            <tr>
                <td class="title-cell"${urlAttr}>${title}</td>
            <td class="time-cell${urgentClass}" > ${formatTimeLeft(remaining)}</td >
                <td><button class="btn restore-btn" data-restore-id="${entryId}">Restore</button></td>
            </tr > `;
    }

    html += "</tbody></table>";
    recycleListEl.innerHTML = html;

    // Wire restore buttons.
    recycleListEl.querySelectorAll("[data-restore-id]").forEach((btn) => {
        btn.addEventListener("click", async () => {
            const entryId = btn.dataset.restoreId;
            btn.disabled = true;
            btn.textContent = "...";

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

    toggleVisibility();
}

// ─── Save Settings ──────────────────────────────────────────

async function saveSettings() {
    const days = parseInt(defaultDays.value, 10);
    const rDays = parseInt(recycleDays.value, 10);

    if (isNaN(days) || days < 1 || days > 365) {
        showStatus("Default duration must be 1–365 days.", "error");
        return;
    }

    if (isNaN(rDays) || rDays < 1 || rDays > 90) {
        showStatus("Recycle duration must be 1–90 days.", "error");
        return;
    }

    const payload = {
        defaultExpirationEnabled: defaultEnabled.checked,
        defaultDurationMs: days * MS_PER_DAY,
        recycleEnabled: recycleEnabled.checked,
        recycleDurationMs: rDays * MS_PER_DAY,
    };

    const result = await chrome.storage.local.get("settings");
    const current = result.settings || {};
    const merged = { ...current, ...payload };
    await chrome.storage.local.set({ settings: merged });
    showStatus("✓ Settings saved.");
}

// ─── Toggle Field Visibility ────────────────────────────────

function toggleVisibility() {
    defaultDurationRow.style.display = defaultEnabled.checked ? "flex" : "none";
    recycleDurationRow.style.display = recycleEnabled.checked ? "flex" : "none";
}

// ─── Diagnostics ────────────────────────────────────────────

async function doRunSweep() {
    const result = await chrome.runtime.sendMessage({ type: "RUN_SWEEP" });
    showStatus(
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

// ─── Event Wiring ───────────────────────────────────────────

defaultEnabled.addEventListener("change", toggleVisibility);
recycleEnabled.addEventListener("change", toggleVisibility);
saveBtn.addEventListener("click", saveSettings);
runSweepBtn.addEventListener("click", doRunSweep);
viewStatsBtn.addEventListener("click", viewStats);
refreshListBtn.addEventListener("click", () => {
    renderExpirationList();
    renderRecycleList();
});

// ─── Init ───────────────────────────────────────────────────

loadSettings();
renderExpirationList();
renderRecycleList();
