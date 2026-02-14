# Chrome Web Store Listing: Burn After Reading

Use the following information to populate the Chrome Developer Dashboard.

---

## 1. Product Details

**Extension Name**: Burn After Reading
**Short Name**: BurnAfter
**Summary**: Declutter your browser automatically. Set self-destruct timers on temporary bookmarks so they vanish when you're done.

**Detailed Description**:
### 📂 End the "Bookmark Graveyard"
We’ve all been there: you bookmark a technical article, a gift idea, or a documentation page "for later," only for it to sit in your bookmarks bar for years. Your bookmarks shouldn't be a landfill—they should be a workspace.

**Burn After Reading** is the first privacy-first bookmark manager that automates your digital hygiene. It turns temporary links into self-destructing reminders, keeping your browser fast, organized, and focused.

### 🔥 Why you need it:
- **Smart Safety Net**: Never worry about losing a link. Expired items move to a **Recycle Queue** first, allowing you to restore them with a single click before they are permanently purged. basically, it "remembers" its home so it can return there if you change your mind.
- **Context-Menu Integration**: Bake digital hygiene into your workflow. Right-click any page or link to set an expiration timer instantly—no need to open a separate dashboard.
- **Bulk Productivity**: Manage your library at scale. One-click "Restore All" or "Delete All" functions in the Recycle Queue make periodic cleanup effortless.
- **100% Private & Local**: Your bookmarks are your business. No accounts, no cloud, no tracking. Every operation is processed strictly on your local machine.

### ✨ Core Functional Features:
- **Instant Expiration Presets**: Use right-click context menu shortcuts for 1 Day, 1 Week, or 1 Month "burns."
- **Protected Recycling**: Items stay in an intermediate "Recycle" state for a configurable duration (up to 90 days) before permanent removal.
- **Real-Time Status**: The extension popup immediately identifies if the current page has an active timer and allows for instant adjustment.
- **Minimalist Dashboard**: Monitor all active timers and manage your Recycle Queue from a central, clean interface.
- **Performance Optimized**: Built with pure Vanilla JS for zero impact on browser startup or page load speeds.

### 🛠 How it Works:
1. Bookmark a page as you normally would.
2. Open the **Burn After Reading** popup or right-click the page.
3. Choose your duration (e.g., "7 Days").
4. The extension will automatically remove the bookmark once time is up.

---

## 2. Privacy & Permissions Justification

When prompted by the Chrome Web Store review team, use these justifications:

**Permissions**:
- `bookmarks`: Required to read, move, and remove bookmark items as part of the expiration workflow.
- `storage`: Required to persist expiration timers, user settings, and recycle queue data locally.  
- `alarms`: Required to wake the background service worker to perform the periodic cleanup (sweep) of expired items.
- `contextMenus`: Required to provide the right-click "Burn After Reading" shortcut for faster expiration setting.
- `activeTab`: Used ONLY to resolve the bookmark of the currently focused tab when the user opens the extension popup.

**Data Usage**:
- Does not collect or transmit any user data.
- All bookmark processing is performed locally on the user's device.

---

## 3. Categorization
- **Primary Category**: Productivity
- **Secondary Category**: Workflow & Planning

---

## 4. Assets Required (Checklist)
- [ ] **Icon (128x128)**: Provided in `/icons/bomb_128.png`.
- [ ] **Screenshot 1 (1280x800)**: Capture the main Options page showing active expirations.
- [ ] **Screenshot 2 (1280x800)**: Capture the Popup window while on a bookmarked page.
- [ ] **Small Promo Tile (440x280)**: Design a simple tile with the logo and "Self-Destructing Bookmarks".
