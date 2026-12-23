# Budget — receipts & spending

A phone-first web app (installable on Android from Chrome, also works on a PC):

- **Add an expense** — type the amount and pick a category, or pick a category and scan the receipt.
- **Free receipt scan** — the receipt is read on the phone itself (Tesseract OCR, Japanese / English / Russian).
  No server, no subscription. It finds the total, the date and the currency, and shows the other amounts it saw
  so you can tap the right one if it guessed wrong. Tilted photos are straightened automatically.
- **Paper receipts to hand in** — receipts are marked *To hand in* until they're collected. Select them
  (all, a month, or one by one) and tap **Hand in**: they're kept together as a dated batch with its total.
  Old receipts can be added as *Handed in*, and a batch can be renamed or undone.
- **Recurring payments** — subscriptions and bills (Discord, Grammarly, rent…) weekly, monthly, every 3 or 6 months, or yearly.
  Choose *Repeats* when adding an expense, or manage them in Settings → Recurring payments. Each payment is
  added by itself on its date (missed ones are filled in when the app is next opened); they can be paused or deleted.
  Payment ids are `r-<rule>-<date>`, so the phone and the PC never add the same payment twice.
  Payments still to come this month show faintly on the Budget tab ("＋ ¥3,600 to be paid", dashed rows,
  striped part of the bars). Expenses dated after today count as *to be paid*, not *spent*, and the
  "left" amount is budget − spent − to be paid.
- **Cash** — mark an expense *💴 Cash* (scanned receipts are detected automatically). Cash is kept out of
  Spent, the categories and the budget, and shown in its own small Cash bar (tap it to list cash only).
  Cash receipts still go to *To hand in*; the Receipts tab can filter Card / Cash and shows cash totals per batch.
- **Cash list download** — in the cash view (tap the Cash bar → ⬇ Download list) or Settings → Your data:
  this month / last month / chosen dates / all, optionally only receipts still to hand in, as a PDF
  (date, what, category, amount, receipt status, totals; drawn on a canvas so Japanese prints right) or CSV.
- **Categories** — add one right from the Add screen (＋ New), pick an icon from a grid, and delete from the list;
  a deleted category's expenses and recurring payments move to a category you choose (with Undo).
- **Invoices** — set *Invoice → To download* on any expense (or *Needs an invoice* on a recurring payment, so
  every payment of it needs one). Receipts → 📄 Invoices lists what's still to download; tick each one when it's
  downloaded (Undo, untick, Tick all). Payments dated later only appear there on their date.
- **Spend per day** — on the Budget card: (budget − spent before today − still to be paid) ÷ days left including
  today, what's left for today, and from-tomorrow amount if today went over. Tap it to see the calculation.
- **Budget** — monthly totals per category, optional monthly budgets, several currencies
  (converted to your main currency with daily [Frankfurter](https://frankfurter.dev) rates).
- **Sync** — sign in with Google on the phone and the PC to share one budget (same Firebase project as Deckscan).
- **Export** — CSV for Excel / Google Sheets.

## Files

| Path | What |
| --- | --- |
| `js/app.js` | Screens (Preact + htm, no build step) |
| `js/parse.js` | Finds total / date / currency in the OCR text |
| `js/cashlist.js` | Cash list as PDF (hand-written PDF with JPEG pages) or CSV |
| `js/recurring.js` | Payment dates of recurring rules (month ends, leap years) and adding the ones due |
| `js/ocr.js` | Photo clean-up (straighten, even out shadows) + Tesseract |
| `js/store.js`, `js/sync.js` | Data on the phone + Firebase sync (`users/{uid}/budget*`) |
| `vendor/` | Bundled libraries and the OCR engine + language data, so nothing loads from a CDN |

## Development

```bash
npm install && node scripts/vendor.mjs      # only needed to update the libraries
python3 -m http.server 8080                 # open http://localhost:8080
node test/parse.test.mjs                    # receipt text parsing
node test/recurring.test.mjs                # recurring payment dates
python3 -I test/e2e_recurring.py .          # recurring payments in a phone-sized browser
python3 -I test/e2e_categories.py .         # adding/deleting categories, 6-month repeats
python3 -I test/e2e_upcoming.py .           # 'to be paid' recurring payments on the Budget tab
python3 -I test/e2e_cash.py .               # cash kept apart, Cash bar, receipts filter
python3 -I test/e2e_perday.py .             # spend-per-day calculator
python3 -I test/e2e_invoices.py .           # invoices to download / ticked as downloaded
python3 -I test/e2e_cashlist.py .           # cash list PDF / CSV download
python3 -I test/e2e_scan.py .               # fake phone photos -> Scan -> checks the amount (needs Playwright)
```

Hosted on GitHub Pages from `main`. Firestore rules (shared with Deckscan) only let each signed-in user read and
write their own `users/{uid}/...` documents.
