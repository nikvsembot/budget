"""Recurring payments, end to end in headless Chrome at phone size.

    python3 -I test/e2e_recurring.py <app dir>
"""
import datetime as dt, functools, http.server, os, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = os.path.join(ROOT, 'test', 'out')
os.makedirs(OUT, exist_ok=True)


def months_ago(d, n):
    y, m = d.year, d.month - n
    while m < 1:
        m += 12; y -= 1
    return dt.date(y, m, min(d.day, 28))


def main():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    h.log_message = lambda *a: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8768), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    today = dt.date.today()
    start = months_ago(today, 2)
    fails = []
    check = lambda name, ok: (print(('ok  ' if ok else 'FAIL'), name, flush=True), ok or fails.append(name))
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('http://127.0.0.1:8768/index.html#home')
        page.wait_for_selector('.fab')
        entries = lambda: page.evaluate('Object.values(JSON.parse(localStorage.getItem("budget.v1")).entries)')
        rules = lambda: page.evaluate('Object.values(JSON.parse(localStorage.getItem("budget.v1")).recurring || {})')

        # 1. Add Discord from the Add screen, first paid two months ago, repeats monthly
        page.click('.fab .btn.primary')
        page.fill('.amount-input', '1200')
        page.click('.cat-pick:has-text("Fun")')
        page.fill('input[type=date]', start.isoformat())
        page.fill('input[placeholder="Shop, item…"]', 'Discord Nitro')
        page.click('.chips.plan .chip:has-text("Monthly")')
        page.screenshot(path=f'{OUT}/r1-add-repeat.png', full_page=True)
        page.click('.save-bar .btn')
        page.wait_for_selector('.rec-chip')
        time.sleep(1.2)
        es = sorted(e['date'] for e in entries() if e.get('note') == 'Discord Nitro')
        check(f'Discord backfilled 3 payments {es}', len(es) == 3 and es[0] == start.isoformat())
        page.screenshot(path=f'{OUT}/r2-home.png', full_page=True)

        # 2. Reload: nothing added twice
        page.reload(); page.wait_for_selector('.rec-chip'); time.sleep(1.2)
        check('no duplicates after reload', len([e for e in entries() if e.get('note') == 'Discord Nitro']) == 3)

        # 3. Recurring page: add Grammarly yearly, first payment today
        page.click('.rec-chip')
        page.wait_for_selector('text=Recurring payments')
        page.click('.save-bar .btn')
        page.fill('.modal input[placeholder="e.g. Discord Nitro"]', 'Grammarly')
        page.fill('.modal .amount-input', '144')
        page.select_option('.modal .cur-select', 'USD')
        page.click('.modal .chips.plan .chip:has-text("Yearly")')
        page.screenshot(path=f'{OUT}/r3-rule-editor.png')
        page.click('.modal .btn.primary')
        time.sleep(1.2)
        g = [e for e in entries() if e.get('note') == 'Grammarly']
        check(f'Grammarly added today {[(e["date"], e["amount"], e["cur"]) for e in g]}', len(g) == 1 and g[0]['date'] == today.isoformat() and g[0]['cur'] == 'USD')
        page.screenshot(path=f'{OUT}/r4-recurring-page.png')

        # 3b. Payment on the last day of every month
        import calendar
        eom = dt.date(today.year, today.month, calendar.monthrange(today.year, today.month)[1])
        page.click('.save-bar .btn')
        page.fill('.modal input[placeholder="e.g. Discord Nitro"]', 'Month-end sub')
        page.fill('.modal .amount-input', '980')
        page.fill('.modal input[type=date]', eom.isoformat())
        check('last-day option is on by itself for a month-end date', page.is_checked('.modal .switch.lastday input'))
        page.screenshot(path=f'{OUT}/r3b-last-day.png')
        page.click('.modal .btn.primary')
        time.sleep(0.8)
        me = [r for r in rules() if r['name'] == 'Month-end sub'][0]
        check('rule saved as last day of month', me.get('eom') is True)
        check('list shows "last day"', 'last day' in page.inner_text('.editor .entry:has-text("Month-end sub")'))
        # switching it on for a mid-month payment moves the date to the month's end
        page.click('.editor .entry:has-text("Grammarly")')
        page.click('.modal .chips.plan .chip:has-text("Monthly")')
        page.check('.modal .switch.lastday input')
        d = page.input_value('.modal input[type=date]')
        check(f'date moved to month end ({d})', d.endswith(('-28', '-29', '-30', '-31')))
        page.click('.modal .icon-btn[aria-label=Close]')

        # 4. Pause Discord
        page.click('.editor .entry:has-text("Discord Nitro")')
        page.uncheck('.modal .switch:has-text("Active") input')
        page.click('.modal .btn.primary')
        time.sleep(0.5)
        d = [r for r in rules() if r['name'] == 'Discord Nitro'][0]
        check('Discord paused', d['active'] is False)
        page.screenshot(path=f'{OUT}/r5-paused.png')

        # 5. Edit a generated payment: shows the rule info
        page.click('.icon-btn[aria-label=Close]')
        page.wait_for_selector('.fab')
        page.click('.entry:has-text("Discord Nitro") >> nth=0')
        page.wait_for_selector('.rec-info')
        check('payment shows its recurring rule', 'Monthly payment' in page.inner_text('.rec-info'))
        page.screenshot(path=f'{OUT}/r6-edit-payment.png', full_page=True)
        b.close()
    srv.shutdown()
    check(f'no page errors {errors[:3]}', not errors)
    sys.exit(1 if fails else 0)


main()
