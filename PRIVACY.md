# Privacy Policy for Burn After Reading

**Effective Date:** February 12, 2026

Burn After Reading ("the Extension") is designed with a privacy-first philosophy. This policy explains how we handle your data.

## 1. Data Collection and Usage
Burn After Reading **does not collect, transmit, or store** any of your personal data on external servers. All processing and storage occur strictly on your local device.

*   **Bookmarks:** The extension requires access to your bookmarks to read title/URL information and to manage expiration timers (moving or deleting expired bookmarks as per your settings).
*   **Storage:** Expiration settings and timer data are stored locally using the `chrome.storage.local` API. This data never leaves your browser.
*   **Alarms:** The `alarms` API is used solely to trigger the background scripts that check for expired bookmarks.
*   **Context Menus:** Used to provide right-click shortcuts for setting expiration timers quickly. No browsing data is accessed through this permission.
*   **Active Tab:** Used locally within the extension popup to identify which bookmark corresponds to the page you are currently viewing. This data is never stored or transmitted.

## 2. Third-Party Access
There are no third-party libraries, tracking scripts, or analytics tools included in Burn After Reading. We do not share any information with third parties because we do not have access to your data in the first place.

## 3. Storage Security
Data stored by the extension is managed by the Chrome browser's secure storage mechanism. Since your data is stored locally, its security depends on the security of your device and browser.

## 4. Changes to This Policy
We may update this Privacy Policy from time to time. Any changes will be reflected by the "Effective Date" at the top of this document.

## 5. Contact
If you have questions regarding this policy, please contact the developer via the official repository or support channels.
