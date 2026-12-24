# Privacy Policy — 草稿卫士 (DraftGuard)

Last updated: 2026-12-24

**DraftGuard (草稿卫士)** is designed to be 100% local-first and privacy-preserving:

1. **No Data Collection or Transmission**: DraftGuard does **not** collect, transmit, sell, or share any personal data, browsing history, keystrokes, or clipboard content to any external server or third party. The extension makes zero outbound network requests.
2. **Local-Only Storage**: Draft text saved for crash recovery and per-site unlock preferences are stored exclusively on your own device using the browser's `chrome.storage.local` API. You can view, delete, or clear all stored drafts at any time inside the extension popup, or uninstall the extension to erase all local data.
3. **Sensitive Input Exclusion**: The extension automatically skips password fields (`type="password"`), credit card / CVV inputs, one-time verification codes (OTP), and other sensitive input fields.
4. **Minimal Permissions**:
   - `storage`: Saves your local drafts and site preferences on your device.
   - `activeTab` & `tabs`: Identifies the current site domain so you can filter drafts by site, restore a draft into the active tab's input box, and toggle per-site copy unlock.

Contact / Source Code: https://github.com/keenorange/draft-guard
