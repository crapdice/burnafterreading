# Burn After Reading — Architecture Reference

> **Version:** 0.1.0
> **Manifest:** V3
> **Philosophy:** Privacy-first, zero external dependencies, deterministic behavior.

---

## Permission Justification

| Permission      | Why                                                                 |
|-----------------|---------------------------------------------------------------------|
| `bookmarks`     | Read, create, move, delete bookmarks. Listen to bookmark events.    |
| `storage`       | Persist expiration metadata, recycle queue, settings locally.       |
| `alarms`        | Schedule the recurring 5-minute sweep alarm.                        |
| `contextMenus`  | Right-click → "Burn After Reading" → preset duration submenus.     |

**Not requested:** `tabs`, `scripting`, `host_permissions`, `identity`, `webRequest`.

---

## Data Model

All data lives in `chrome.storage.local` under these keys:

```json
{
  "settings": {
    "defaultExpirationEnabled": false,
    "defaultDurationMs": 604800000,
    "recycleEnabled": true,
    "recycleDurationMs": 259200000,
    "presets": [86400000, 259200000, 604800000, 2592000000]
  },
  "expirations": {
    "<bookmarkId>": {
      "expiresAt": 1700000000000,
      "originalParentId": "1"
    }
  },
  "recycleQueue": {
    "<entryId>": {
      "url": "https://example.com",
      "title": "Example Page",
      "originalParentId": "1",
      "wasBurnFolder": false,
      "deleteAt": 1700005000000
    }
  }
}
```

### Design Decisions

- **Bookmark ID as key** — O(1) lookup, no array scanning.
- **`originalParentId`** — preserved so bookmarks can be restored to their original folder.
- **Metadata-only recycle** — No bookmark folder. Expired bookmarks are deleted immediately; metadata is stored for restore within the grace period.

---

## Alarm Strategy

Single repeating alarm: `expirySweep`, every **1 minute**.

```
┌─────────────┐
│ Alarm fires  │
└──────┬──────┘
       ▼
┌─────────────────────────────────┐
│ Load expirations map            │
│ For each entry where now >= exp │
│   ├─ recycleEnabled?            │
│   │   → delete bookmark         │
│   │   → store metadata in queue │
│   └─ else → hard delete         │
│ Persist cleaned map             │
│ Purge expired queue entries     │
└─────────────────────────────────┘
```

**Recovery:** Sweep also runs on `onInstalled` and `onStartup`.

---

## Recycle Queue Lifecycle

```
1. Bookmark timer expires
2. Bookmark is DELETED immediately (page becomes unbookmarked)
3. Metadata (url, title, originalParentId) stored in recycleQueue
4. User can RESTORE from options page → re-creates bookmark in original folder
5. After grace period, queue entry is silently purged (no bookmark ops needed)
```

**Note:** There is no "Burn After Reading Recycle" bookmark folder. The recycle queue
is entirely metadata in `chrome.storage.local`.

---

## File Structure

```
burn-after-reading/
├── manifest.json         # Manifest V3
├── background.js         # Service worker — alarms, menus, listeners
├── popup.html/js/css     # Quick-action presets for active tab
├── options.html/js/css   # Settings page
├── icons/                # Extension icons (16/32/48/128)
├── lib/
│   ├── storage.js        # All chrome.storage.local CRUD
│   ├── expiration.js     # Sweep logic, add/remove expirations
│   └── recycle.js        # Metadata-only recycle: delete+store, restore, purge
└── ARCHITECTURE.md       # This file
```

---

## Edge Cases Handled

| Scenario                               | Handling                                                     |
|----------------------------------------|--------------------------------------------------------------|
| Browser closed during timer            | Recovery sweep on `onStartup`                                |
| User manually deletes bookmark         | `onRemoved` listener cleans up expiration metadata           |
| User moves bookmark to another folder  | `onMoved` listener updates stored parent ID                  |
| Bookmark moved during active sweep     | Move is deferred and replayed after sweep completes          |
| Bookmark removal fails during sweep    | Expiration kept active; sweep retries on next alarm tick     |
| Bookmark ID becomes stale              | Sweep catches `chrome.bookmarks.get` failure, removes entry  |
| Extension updated                      | `onInstalled` re-registers menus and runs sweep              |
| Restore target folder deleted          | Falls back to Bookmarks Bar (ID "1")                         |
| Burn folder bookmark restored after cleanup | Burn folder is recreated via `getOrCreateBurnFolder()`    |
| Old recycleQueue format (pre-v0.2)     | Entries without url/title are purged on next sweep            |

---

## Security Considerations

1. **No external network access** — zero fetch calls, no analytics, no telemetry.
2. **No host permissions** — cannot read or inject into any webpage.
3. **Data exposure** — all metadata in `chrome.storage.local`, accessible only to this extension.
4. **Defensive bookmark access** — every `chrome.bookmarks.*` call wrapped in try/catch.
5. **No user-generated content executed** — pure data storage, no `eval`, no dynamic script loading.

---

## Scope Guard — Explicitly Out of Scope

- ❌ Cross-device sync
- ❌ Cloud backup
- ❌ Tagging / categorization system
- ❌ AI-powered suggestions
- ❌ Analytics or telemetry
- ❌ Badge counters on extension icon
- ❌ History scanning
- ❌ Tab tracking
- ❌ Complex dashboard UI
- ❌ Import/export functionality
- ❌ Undo notification toast (manual restore via options ONLY)
- ❌ Notification system
