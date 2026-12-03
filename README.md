# Bank Posting Analyzer — Complete Package

## File list

| File | Kaj |
|---|---|
| `index.html` | Main UI (layout, modal, script load order) |
| `app-engine.js` | Main app logic: entry, posting, bank-wise, reports, reconcile, settings |
| `bank-rules.js` | **Auto-posting rules** — debit/credit head rules + transfer classifier (ek jaygay rule) |
| `app-backup.js` | Backup & Restore (JSON / CSV / Excel), purono format-o support kore |
| `app-sync.js` | Offline IndexedDB storage + Google Drive sync + library loader |
| `sw.js` | Service worker — offline cache |
| `manifest.json` | PWA manifest (mobile e install kora jay) |
| `icon-192.png`, `icon-512.png`, `splash-logo.png` | Icon ar splash image |

## Script load order (index.html)

1. `bank-rules.js` — rules (`window.BankRules`)
2. `app-backup.js` — backup helper (`window.BPABackup`)
3. `app-sync.js` — storage/sync (`window.BPASync`)
4. `app-engine.js` — main app (rules + backup + sync use kore)

Ei order thik na thakle app load hobe na. Engine `bank-rules.js` ar `app-backup.js` age theke expect kore.

## Kivabe classification kaj kore

- Ekta row-er jonno engine **ekti** head pick kore — rule list-er order onujayi prothom matching head.
- Debit (Bank Payment) ar Credit (Bank Deposit) alada head list. Dui mode-ei row alada head pete pare.
- Matching order: **manual head → auto rule (bank-rules.js) → keyword head (user-defined) → OTHER**.
- Transfer row (interbank / sister concern) bank profile-er concern dekhe thik hoy (`bank-rules.js` → `classifyTransfer`).
- Jokhon Head Posting → Edit / Add Heads modal kholen, uporer dropdown-e Debit ba Credit mode onujayi heads dekhayear.
- Built-in heads (AUTO RULE) edit kora jay na. Credit-er keyword-only heads (CL2, CL6 ...) keyword diye set kora jay.

## Deploy

- HTTPS ba `localhost`-e chalate hobe (service worker er jonno).
- Sob file ekta folder-e rakhun, tarpor static hosting-e upload korun.
- Bhules purono cache clear korte `sw.js`-er `CACHE_NAME` (`bpa-offline-v6`) bad diye notun version deploy korun.

## Ekhon jeta khiyal rakhben

- `index.html`-er `DEFAULT_USERS`-e password plain text-e ache. Public hosting-e deoar age sheta change korun ba server-side auth-e niye jan.
- Purono data-te heads (keyword-based, v1) thakle migration automatic ghotbe: purono default keyword heads (`h_sal`, `h_sup` ...) bad jabe, user-er nijer custom heads thakbe, ar notun rule heads jog hobe.
- Ekta row-er debit ar credit head aalada. Purono report-er total-er sathe milbe na jodi heads pore badlano hoy — reclassify kore dekhun.
- Browser-e run kore test kora dorkar (ami Node-e bank-rules.js ar syntax check korechi; full UI browser-e test hoyni).

## Data Download — Excel layout (v7)

Excel export (Reports → Excel) now uses `app-report.js` and ExcelJS (CDN, loaded by `ensureExcelJS` in `app-sync.js`).
The output matches the original single-file app's workbook:

- **Summary** sheet
  1. `<CONCERN> - BANK PAYMENT|DEPOSIT SUMMARY`: bank × head matrix; each cell is a formula that links to the bank sheet's Total row.
  2. `SISTER CONCERN TRANSFER ANALYSIS`: target concern (columns) × source bank (rows).
  3. `INTERBANK ANALYSIS`: source bank (rows) × counterparty bank (columns).
- **One sheet per bank**: A1 bank line, A2 concern/period/mode line, header row 4, data from row 5, Total row with `SUM` formulas.
  Only heads with at least one posting in the export are shown (same as the original).

Changed files for this feature: `app-report.js` (new), `app-sync.js` (`ensureExcelJS`), `app-engine.js` (`buildReportModel`, `findTargetConcern`, `saveBlob`, Excel branch of `runReportsExport`), `index.html` (script tag), `sw.js` (cache v7, new module, ExcelJS CDN).

Known differences from the old workbook:
- Head names are the corrected names from the new rules (e.g. "TOTAL PARTY PAYMENT", "FDR INVESTMENT"); old typos are not reproduced.
- Each row is posted to one head per mode (the new single-head model), so head totals can differ from the old multi-post totals.
- Sister/interbank amounts come from the transfer classifier (`RULES.classifyTransfer`) rather than the old per-head posting.
- CSV export is unchanged (one file per bank).

## Menu restructure (v8)

Sidebar order: Dashboard · Bank Analysis Report · Custom Analysis Report · Reconciliation · Input Data · Export Data; bottom: Settings · Change Concern · Log Out.

- **Dashboard**: KPI cards, bank-wise total, concern-wise total, monthly trend (debit vs credit).
- **Custom Analysis Report** (new): filter by bank, concern, head, date; group by bank, concern, head or bank × head; CSV export.
- **Reconciliation**: three modes: Bank Statement vs Entry, Concern-to-Concern Transfer (auto match, 7 days), Manual Check (tick entries; ticks are not saved).
- **Input Data**: Data Entry + Bank Setup tabs.
- **Export Data**: the former Data Download.
- **Settings** sub-pages: Backup Data, Theme Settings, User Setup (admin), Concern Settings (add / rename / remove; admin), Data Delete (admin: bank → head filter popup → edit or delete entries).

Head Posting and Bank-wise views are no longer in the menu (code kept). "All Bank List" was removed from the menu; Bank Setup has its own All tab.

## Column filters and bank setup (v9)

- Entry table and Data Delete popup: every header has a ▾ button. It opens an Excel-style filter: A→Z / Z→A sort, search, checkbox list of values, Select all / Clear, Apply.
- Menu: "Bank Account Setup" is back, placed after Input Data.
- Settings → Concern Settings: click "Banks ›" on a concern to see its bank accounts, add a bank under it, or edit a bank.

## Bank account delete and concern popup (v10)

- Bank Account Setup: every row (listed bank or unlisted ledger) has ✕ delete. Delete removes the account and all its entries (confirm dialog shows the count).
- Concern Settings: click the "N banks ›" badge to open a popup listing that concern's bank accounts. From there you can move a bank to another concern, edit its details, add a bank, or delete it. After edit/add the popup reopens.

## Delete authorization and Bank Analysis Report layout (v11)

- Every delete (entry row, Clear All, Data Delete rows and bulk delete, bank account, concern, user) and backup restore: step 1 confirmation popup, step 2 password popup of the signed-in user. Nothing is deleted on a wrong password.
- Bank Analysis Report: modes are Concern-wise and Bank-wise. Posting heads run across the top row. Bank or concern names run down the first column. Concern-wise with "ALL CONCERNS" shows a concern table and then one bank table per concern.

## Excel-style filter on every table (v12)

- Every table header in the app (Bank Account Setup, Concern popup, Data Delete bank list, Custom Analysis, Reconciliation, analysis tables) has a ▾ button. It opens sort, search, and a value checklist. Actions and Move columns have no filter.
- Entry table and the Data Delete popup keep their own record-based filter. The Summary matrix has no filter, because its SL numbers would go out of order.

## v13 — Upload history, OK loader, login concern lock

- **Data Entry → Upload History**: every file/paste import is recorded (file name, upload time, user, rows imported, rows still in analysis). Each entry carries a batch tag.
- **Remove upload**: confirm → password. If its data is still in analysis, choose **Keep data** (record removed, entries stay) or **Delete data too** (record and its entries removed).
- **Robotic loader**: upload, entry delete, data delete and bank-account delete stay on screen until **OK** is clicked.
- **Login concern**: the sign-in form has a Concern picker. Admin may choose ALL CONCERNS or one concern. Other users must pick one of their assigned concerns and see only that concern's data; Change Concern is locked for them until logout. The choice is kept for the browser session.

## v14 — Multi-file import with one loader

- Data Entry → CSV Upload and Choose File accept several files at once (.csv, .txt, .xlsx, .xls, .pdf, .docx).
- Files are read and saved one after another under a single loader. The log lists each file: rows saved, the concern and each bank/ledger (listed under Bank Setup, or "not in Bank Setup"). Files with no usable rows are listed as failed and get no upload record.
- The loader stays until OK is clicked, so the log can be read first.

## v15 — Duplicate rows skipped automatically

- A row is a duplicate when Date, Ledger, Ref, Particulars, Group, Narration, Debit and Credit all match an existing row (case and extra spaces ignored). Duplicates in a new upload are skipped; the existing row stays.
- Existing duplicates are removed automatically at app start (the first copy is kept) and after every import.
- Head is not part of the key, so it is derived from the row and is not compared.
- Caveat: two genuinely identical bank lines (same date, ref, narration and amount) are treated as one row.

## v16 — Debit mapping alignment, special rules, sister matrix

- **Debit mapping (DEBIT_Analysis_MAPPING.xlsx):** All 8,846 rows were checked against the rules. 8,845 match. Debit transfers are now group-based: `CASH AT BANK` / `INTER BANK` -> Interbank Transfer; `SISTER CONCERN BALANCE` -> Sister Concern Transfer- Proprietorship. The old concern lookup is no longer used for debit, so a bank-to-bank line is not sent to "Sister Company" just because the other bank belongs to a different concern.
- **Expense detail list:** `RULES.EXPENSE_DETAILS` and `RULES.expenseDetailOf(row)` hold the 108 expense sub-heads from the mapping file (match by Particulars). Not yet shown in reports.
- **Special Rule Setup (Reconciliation tab):** Posting side, Group Name, Particulars (multi-select, empty = All), Sister Concern Bank Name (All or one), Party Name (All or one), and Which Head. Rules run before the default rules; manual head per row still wins. Save and Delete re-classify entries under the loader.
- **Sister concern matrix (Excel Summary):** Rows = banks, columns = sister concerns (Particulars name), a "Total Transfer" column right after the bank name, a row Total at the end, and a bottom Total row. Both totals match.
- Sister and interbank pairs are now taken from the posted head, so the summary and bank sheets agree.

## v17 — Concern-aware sister transfer cross-check

- A sister transfer is identified by Bank Setup concerns, not by the Particulars text alone. Debit leg: bank concern A. Counterparty concern B = the Bank Setup concern named in Particulars (or the bank ledger in Particulars, or Sister/Party/Narration text). If the name is not a setup concern, the row is Unmatched with the reason shown.
- Credit leg: a credit in a bank of concern B with the same amount (+-1) within 7 days, and a relation to A (its Particulars/Narration names A, its Sister Bank matches A or the source bank, or its counterparty is A).
- Only matched pairs are posted to the Sister Concern matrix. Recon > Concern-to-Concern Transfer shows From/To concern and the reason for unmatched rows.
- Interbank matching is unchanged in logic, but now picks rows by posted head.

## v18 — Bank sheet columns, admin-only delete, login label, unassigned banks

- Bank-wise sheets in the Excel report now have **Sister Conc Bank Name** and **Party Name** columns (after Group). Amount and head columns moved right; the Summary sheet formulas follow the new positions (HEAD0 constant in app-report.js).
- Delete (entry rows, data delete, bank account, upload removal, Clear All, Restore) is admin-only. Operator can add and edit; viewer can only view and export.
- Login field is "User ID / Email". Login also accepts an email if a user record has one.
- Operator/viewer locked to one concern also sees rows from UNASSIGNED banks.

## v19 — Central server (multi-user) + sign-in

- Server: `server/Code.gs` (Google Apps Script web app). Deploy once, paste the `/exec` URL into `index.html` (`DEFAULT_CLOUD_CFG.url`).
- Users are on the server, passwords are salted SHA-256 hashes. No plaintext users in the app file (`DEFAULT_USERS = []`).
- First run: the app asks for organization + first admin (only works while the server has no users).
- New users: "New Registration" on the sign-in screen → admin gets an email → approve in Settings → User Setup (role + concerns) → user gets an email with the User ID and sign-in details.
- Forgot password: 6-digit code emailed (30 min valid).
- Roles: Admin = all concerns, delete, user/org management. Operator = add/edit, no delete. Viewer = view and export only (server rejects writes).
- Sync: the app sends only what changed (add/update/delete ops), the server merges into one shared dataset (duplicates skipped), then the app loads the merged copy. Local changes made while a sync is running are kept and sent next round.
- Every change is stored in one Drive folder `BPA_Central` (`auth.json`, `org_<id>.json`). Drive keeps the file history for backup.
- Non-admin users are locked to their concern; a bank saved by them lands in their concern.
- Tested in a browser against the real `Code.gs` run in a Node shim (first-run setup, registration, approval, operator upload, duplicate re-upload, fresh-browser load). The live Apps Script URL could not be reached from the build sandbox, so re-check sign-in once after deploying.

## v20 — Fast sync, month-file storage, delete check on server

- Entries are stored in one Drive file per month (`ent_<orgId>_<YYYY-MM>.json`). Shared data (banks, concerns, heads, uploads, settings) stays in `org_<orgId>.json`.
- Sync sends only changes (add / edit / delete) in batches of 1000 and the server touches only the month files involved.
- Pull is incremental: the device remembers the last server revision and asks only for rows changed since then. A full copy is sent only on first sync, after a bank/concern change, or when the device is too old for the delete history.
- Login shows the saved data at once; sync runs in the background and refreshes the screen when done.
- Background picture is not synced (stays per device). Delete / remove-user confirmation checks the password on the server.
- Legacy `org_<id>.json` with all entries is split into month files automatically on first use.
- CSV import: line breaks inside a cell are not supported; replace them with spaces before importing.
