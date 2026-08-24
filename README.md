# ReceiptTrackker v1.0

A simple two-person receipt capture app.

## What this version does

- Opens from a GitHub Pages URL on either phone.
- Username/password login.
- Take or choose a receipt photo.
- Gemini extracts date, store, total, category, last four digits, and a comma-delimited item list.
- Review/edit before saving.
- Saves receipt data to the configured Google Sheet.
- Saves the receipt image to Google Drive.
- Keeps the Gemini key on the Apps Script backend, not in GitHub.

## Repository layout

- `docs/` — the GitHub Pages site.
- `backend/` — files to paste into Google Apps Script.

## Your configured Google Sheet

Spreadsheet ID:

`1YdMLqH-OU5HtDfIo1O9Nn9aZjnWcxI3wUvdpXxcguf0`

The backend is already configured to use that spreadsheet ID.

## One-time setup

### 1. Upload this project to GitHub

Upload the contents of this ZIP to the root of:

`sbryedwards0705-ops/ReceiptTrackker`

The repository should show `docs`, `backend`, `.gitignore`, and `README.md`.

### 2. Install the Apps Script backend

Open your receipt Google Sheet, then **Extensions → Apps Script**.

Create/replace these files using the versions in `backend/`:

- `Code.gs`
- `Index.html`
- `appsscript.json`

Your Gemini key should already be stored as the Script Property `GEMINI_API_KEY`.

### 3. Configure the two app logins

In `Code.gs`, find `TEMP_LOGIN_SETUP`.

Temporarily enter the two usernames, passwords, and display names. Passwords must be at least 8 characters.

Run `setupLoginUsers_()` once from the Apps Script editor.

After it succeeds, change both plaintext passwords back to `CHANGE_ME` and save.

### 4. Initialize the receipt sheet

Run `setupReceiptSheet_()` once.

Approve the requested Google permissions when prompted.

### 5. Deploy Apps Script

Choose **Deploy → New deployment → Web app**.

- Execute as: **Me**
- Access: choose the setting that allows both intended users to reach the web app.

Deploy and copy the URL ending in `/exec`.

### 6. Connect GitHub Pages to Apps Script

Open `docs/config.js` in GitHub and paste the `/exec` URL:

```js
window.RECEIPT_TRACKER_CONFIG = {
  appsScriptUrl: "https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec"
};
```

Commit the change.

### 7. Enable GitHub Pages

In the GitHub repo:

**Settings → Pages → Build and deployment**

- Source: **Deploy from a branch**
- Branch: **main**
- Folder: **/docs**
- Save

GitHub will provide the Pages URL.

### 8. Test one receipt

Open the Pages URL on a phone, sign in, photograph a receipt, tap **Read Receipt with AI**, review the fields, and save it.

Verify the row appears in the `Receipts` sheet and the receipt-image link opens.

## Important security note

Never put `GEMINI_API_KEY` in GitHub or in `docs/config.js`. It belongs only in Apps Script **Script Properties**.