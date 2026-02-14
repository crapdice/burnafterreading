/**
 * render.js — Pure HTML rendering functions for the options page.
 *
 * Each function takes data and returns an HTML string.
 * No DOM manipulation, no event wiring, no side effects.
 * The controller (options.js) handles orchestration.
 */

import {
    MS_PER_DAY,
    MS_PER_HOUR,
    formatTimeLeft,
    escapeHtml,
    sanitizeUrl,
    getPath,
} from "./utils.js";

// ─── Expiration Table ───────────────────────────────────────

/**
 * Builds the HTML for the active expirations table.
 *
 * @param {{ id: string, info: { title: string, url: string, folder: string, folderPath: string } | null, remaining: number }[]} rows
 * @returns {string} HTML string
 */
export function buildExpirationTableHtml(rows) {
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
    return html;
}

// ─── Recycle Queue Table ────────────────────────────────────

/**
 * Builds the HTML for the recycle queue table.
 *
 * @param {[string, { title: string, url: string, deleteAt: number }][]} entries — sorted [entryId, entry] pairs
 * @param {number} now — current timestamp
 * @returns {string} HTML string
 */
export function buildRecycleTableHtml(entries, now) {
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
        const safeHref = sanitizeUrl(entry.url);
        const urlAttr = entry.url ? ` title="${escapeHtml(entry.url)}"` : "";

        html += `
            <tr>
                <td class="title-cell"${urlAttr}><a rel="noopener" target="_blank" href="${escapeHtml(safeHref)}">${title}</a></td>
                <td class="time-cell${urgentClass}">${formatTimeLeft(remaining)}</td>
                <td class="action-cell">
                    <button class="btn danger small" data-delete-id="${entryId}" title="Delete permanently">✕</button>
                    <button class="btn restore-btn" data-restore-id="${entryId}">Restore</button>
                </td>
            </tr>`;
    }

    html += "</tbody></table>";
    return html;
}

// ─── Duplicate Groups ───────────────────────────────────────

/**
 * Builds the HTML for duplicate bookmark groups.
 *
 * @param {{ url: string, original: { title: string, folderPath: string }, duplicates: { id: string, title: string, folderPath: string }[] }[]} groups
 * @returns {string} HTML string
 */
export function buildDuplicateGroupsHtml(groups) {
    let html = "";
    for (const group of groups) {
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
    return html;
}

// ─── Stale / Relic Groups ───────────────────────────────────

/**
 * Builds the HTML for stale bookmark groups (Relic Hunter).
 *
 * Requires async because each item needs its bookmark path resolved.
 *
 * @param {{ id: string, label: string, items: { id: string, url: string, title: string, parentId: string, ageMs: number, interactionTime: number }[] }[]} tiers
 * @returns {Promise<string>} HTML string
 */
export async function buildStaleGroupsHtml(tiers) {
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
                        <a href="${escapeHtml(sanitizeUrl(item.url))}" target="_blank" class="relic-link" title="Open Bookmark">🔗</a>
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
    return html;
}

// ─── Config Readout ─────────────────────────────────────────

/**
 * Builds the config readout display values from persisted settings.
 *
 * Returns an object with the innerHTML for each config field,
 * so the controller can assign them without knowing the markup.
 *
 * @param {{ defaultExpirationEnabled: boolean, defaultDurationMs: number, recycleEnabled: boolean, recycleDurationMs: number, contextMenuEnabled: boolean }} settings
 * @returns {{ defaultExp: string, recycle: string, contextMenu: string }}
 */
export function buildConfigReadout(settings) {
    let defaultExp;
    if (settings.defaultExpirationEnabled) {
        const days = Math.round(settings.defaultDurationMs / MS_PER_DAY);
        defaultExp = `<span class="cfg-on">ON</span> — ${days} day${days !== 1 ? "s" : ""}`;
    } else {
        defaultExp = `<span class="cfg-off">OFF</span>`;
    }

    let recycle;
    if (settings.recycleEnabled) {
        const days = Math.round(settings.recycleDurationMs / MS_PER_DAY);
        recycle = `<span class="cfg-on">ON</span> — bookmarks burn in ${days} day${days !== 1 ? "s" : ""}`;
    } else {
        recycle = `<span class="cfg-off">OFF</span>`;
    }

    let contextMenu;
    if (settings.contextMenuEnabled !== false) {
        contextMenu = `<span class="cfg-on">ON</span>`;
    } else {
        contextMenu = `<span class="cfg-off">OFF</span>`;
    }

    return { defaultExp, recycle, contextMenu };
}
