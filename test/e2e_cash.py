"""Cash tracking: Card/Cash switch, cash kept out of the budget, Cash bar, receipts filter. Phone-sized browser.

    python3 -I test/e2e_cash.py <app dir>      (run test/e2e_scan.py first to have test/out/photo-lawson.jpg)
"""
import functools, http.server, json, os, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = os.path.join(ROOT, 'test', 'out')
os.makedirs(OUT, exist_ok=True)


def main():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    h.log_message = lambda *a: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8772), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []
    check = lambda name, ok: (print(('ok  ' if ok else 'FAIL'), name, flush=True), ok or fails.append(name))
    seed = {'entries': {}, 'batches': {}, 'recurring': {}, 'settings': {'cur': 'JPY', 'curs': ['JPY', 'USD'], 'budget': 10000, 'ocr': ['jpn', 'eng'], 'photos': True}}
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.add_init_script(f'if (!sessionStorage.seeded) {{ localStorage.setItem("budget.v1", {json.dumps(json.dumps(seed))}); sessionStorage.seeded = 1; }}')
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('http://127.0.0.1:8772/index.html#home')
        page.wait_for_selector('.fab')
        state = lambda: page.evaluate('JSON.parse(localStorage.getItem("budget.v1"))')

        def add(amount, cat, cash=False, note=''):
            page.click('.fab .btn.primary')
            page.fill('.amount-input', str(amount))
            if cash:
                page.click('.seg.pay button:has-text("Cash")')
            page.click(f'.editor .cat-pick:has-text("{cat}")')
            if note:
                page.fill('input[placeholder="Shop, item…"]', note)
            if cash and amount == 800:
                check('Cash picks "To hand in" by itself', 'To hand in' in page.inner_text('.editor .seg.three button.on'))
                page.screenshot(path=f'{OUT}/k1-add-cash.png')
            page.click('.save-bar .btn')
            page.wait_for_selector('.fab')

        add(3000, 'Groceries', note='Supermarket')
        add(800, 'Eating out', cash=True, note='Ramen')
        time.sleep(0.4)
        hero = page.inner_text('.hero')
        check(f'spent leaves cash out: {hero.splitlines()[:2]}', hero.splitlines()[1] == '¥3,000')
        check('budget left leaves cash out', '¥7,000 left' in hero)
        cash = page.inner_text('.cash-card')
        check(f'cash bar: {cash.splitlines()}', '¥800' in cash and '1 payment' in cash and '1 to hand in' in cash)
        check('categories leave cash out', page.locator('.cat-row:has-text("Eating out")').count() == 0)
        page.screenshot(path=f'{OUT}/k2-home.png', full_page=True)
        page.click('.cash-card')
        time.sleep(0.2)
        rows = page.locator('main .day .entry').all_inner_texts()
        check(f'tap cash bar shows cash only ({len(rows)})', len(rows) == 1 and 'Ramen' in rows[0])
        page.click('.cash-card')

        # Scan a cash receipt: switch flips to Cash by itself
        photo = f'{OUT}/photo-lawson.jpg'
        if os.path.exists(photo):
            with page.expect_file_chooser() as fc:
                page.click('.fab .btn.scan')
            fc.value.set_files(photo)
            page.wait_for_selector('.scan-box.done, .scan-box.error', timeout=180000)
            check('scanned cash receipt is marked Cash', 'Cash' in page.inner_text('.seg.pay button.on'))
            page.click('.editor .cat-pick:has-text("Groceries")')
            page.click('.save-bar .btn')
            page.wait_for_selector('.fab')
        else:
            print('skip scan (no test/out/photo-lawson.jpg)')

        page.click('.tabs a[href="#receipts"]')
        page.wait_for_selector('.chips.pay-filter')
        page.screenshot(path=f'{OUT}/k3-receipts.png')
        page.click('.chips.pay-filter .chip:has-text("Cash")')
        time.sleep(0.2)
        n = page.locator('.sel-row').count()
        check(f'cash filter shows only cash receipts ({n})', n >= 1 and all('💴' in t for t in page.locator('.sel-row').all_inner_texts()))
        page.click('text=Select all')
        page.click('.action-bar .btn')
        page.click('.modal .btn.primary')
        page.wait_for_selector('.batch-body')
        check('batch shows its cash', 'cash' in page.inner_text('.batch-head'))
        page.screenshot(path=f'{OUT}/k4-batch.png')
        st = state()
        check('cash saved on the expense', sum(1 for e in st['entries'].values() if e.get('pay') == 'cash') >= 1)
        b.close()
    srv.shutdown()
    check(f'no page errors {errors[:3]}', not [e for e in errors if 'Parameter not found' not in e])
    sys.exit(1 if fails else 0)


main()
