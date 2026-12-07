# NK Search

Read-only Telegram Mini App: type a few letters of a salt (or a medicine name) and get matching medicines from a Google Sheet.

Same setup as NK Inventory: **GitHub Pages** (page) → **Telegram** (entry point + identity) → **Apps Script** (backend) → **Google Sheets** (data).
One difference: search runs on the server. The phone only ever receives the ≤20 matching rows, never the whole catalog, and the signed Telegram session travels in a POST body, not the URL.

```
apps-script/   Code.gs (access check, sheet read, cache)  Search.js (ranking, shared with preview/tests)
docs/          index.html, the Mini App, served by GitHub Pages
sample/        a small sample catalog for preview/tests
scripts/       export_catalog.py: xlsx → data/catalog.json (gitignored) for local preview with real data
test/          node --test test/
```

## The sheet

**Catalog** tab, one row per medicine. Columns are found by header text (change in `CONFIG.CATALOG_COLUMNS`):

| Medicine Name | Salt / Composition | Status |
|---|---|---|
| PANTOS DSR CAP 1X10C | Pantoprazole + Domperidone | |
| UROMAG-D TAB 1X15 | Tamsulosin and Dutasteride | |
| DOLOCOLD TAB 1X10 | Paracetamol + Phenylephrine + Chlorpheniramine Maleate | Verify |

Keep combinations in one cell. `+`, `and`, `,` and `&` all split salts. Anything in **Status** shows as a small tag on the result. Edits show up on the next search (any edit clears the server cache; otherwise it refreshes every 10 minutes).

**Users** tab: `Telegram User ID | Name | Active` (checkbox). Only active IDs can search.

## Search rules

Case, punctuation and extra spaces are ignored. Every typed word must match. Ranking:

1. Exact: query is the medicine name or one whole salt (`paracetamol` → DOLO 650)
2. Starts with: name or a salt starts with the query (`panto`)
3. Words: each word starts a word in the name/salts (`panto domp` → PANTOS DSR)
4. Contains: each word appears mid-word (`conazole`); 1–2 letter words must still start a word

Ties: single-salt products before combinations, then A–Z. Top 20 returned, plus the total count.

## Local preview and tests

```sh
npm test                                     # ranking tests (sample + real data if exported)
python3 -I scripts/export_catalog.py ~/Downloads/Medicines_and_Salts.xlsx   # optional: real data, stays local
python3 -m http.server 8765 --bind 127.0.0.1
open "http://127.0.0.1:8765/docs/index.html?demo"     # add &fail or &denied to see those states
```

## Live setup

1. **Sheet.** Upload `Medicines_and_Salts.xlsx` to Google Drive → open it → *File → Save as Google Sheets*.
2. **Apps Script.** In that sheet: *Extensions → Apps Script*. Either paste `apps-script/Code.gs` and `apps-script/Search.js` into it,
   or copy the Script ID (*Project Settings*) and push with clasp:
   `echo '{"scriptId":"<ID>","rootDir":"apps-script"}' > .clasp.json && clasp push -f`
3. **Setup run.** In the editor pick `setupSearchWorkbook` → *Run* → authorize. It renames the tab to **Catalog** and creates **Users**.
   Put your Telegram ID(s) in Users (same IDs as NK Inventory's Users tab), tick Active.
4. **Bot.** In Telegram, @BotFather → `/newbot` → copy the token.
   Apps Script → *Project Settings → Script Properties* → add `BOT_TOKEN` = token.
5. **Deploy.** *Deploy → New deployment → Web app*, Execute as **Me**, Who has access **Anyone** → copy the `/exec` URL.
   Paste it into `GAS_URL` in `docs/index.html`, commit, push.
   After code changes: *Deploy → Manage deployments → Edit → Version: New version* (keeps the same URL).
6. **GitHub Pages.** Repo *Settings → Pages* → Deploy from branch `main`, folder `/docs`.
   URL: `https://<user>.github.io/nk-search/`
7. **Mini App button.** @BotFather → `/mybots` → your bot → *Bot Settings → Menu Button* → set the Pages URL.
   Open the bot, tap the button. Someone not in Users sees their Telegram ID on the "No access yet" screen, ready to add.
