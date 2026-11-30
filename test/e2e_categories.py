"""Categories (add from the Add screen, delete with move) and 6-month repeats, in a phone-sized browser.

    python3 -I test/e2e_categories.py <app dir>
"""
import functools, http.server, os, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = os.path.join(ROOT, 'test', 'out')
os.makedirs(OUT, exist_ok=True)


def main():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    h.log_message = lambda *a: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8770), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []
    check = lambda name, ok: (print(('ok  ' if ok else 'FAIL'), name, flush=True), ok or fails.append(name))
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('http://127.0.0.1:8770/index.html#home')
        page.wait_for_selector('.fab')
        state = lambda: page.evaluate('JSON.parse(localStorage.getItem("budget.v1"))')

        # New category straight from the Add screen, gets selected
        page.click('.fab .btn.primary')
        page.fill('.amount-input', '1980')
        page.click('.editor .cat-pick.add')
        page.fill('.modal input[placeholder="e.g. Subscriptions"]', 'Subscriptions')
        page.click('.modal .icon-opt:has-text("🔁")')
        page.screenshot(path=f'{OUT}/c1-new-category.png')
        page.click('.modal .btn.primary')
        time.sleep(0.3)
        check('new category selected', 'Subscriptions' in page.inner_text('.editor .cat-pick.on'))
        page.fill('input[placeholder="Shop, item…"]', 'Domain + hosting')
        page.click('.chips.plan .chip:has-text("Every 6 months")')
        page.screenshot(path=f'{OUT}/c2-six-months.png', full_page=True)
        page.click('.save-bar .btn')
        page.wait_for_selector('.fab')
        time.sleep(0.8)
        st = state()
        sub = [c for c in st['settings']['cats'] if c['name'] == 'Subscriptions']
        rule = list(st['recurring'].values())[0]
        check('category saved with icon', len(sub) == 1 and sub[0]['icon'] == '🔁')
        check(f'6-month rule {rule["every"]} n={rule.get("n")}', rule['every'] == 'month' and rule.get('n') == 6)

        # Delete it from Settings: expenses + rule move to "Other", then undo
        page.click('.tabs a[href="#settings"]')
        page.wait_for_selector('.cat-line')
        page.click('.icon-btn.trash[aria-label="Delete Subscriptions"]')
        page.screenshot(path=f'{OUT}/c3-delete.png')
        page.click('.modal .btn.danger-solid')
        time.sleep(0.5)
        st = state()
        check('category gone', not any(c['name'] == 'Subscriptions' for c in st['settings']['cats']))
        check('expense moved to Other', all(e['cat'] == 'other' for e in st['entries'].values()))
        check('rule moved to Other', list(st['recurring'].values())[0]['cat'] == 'other')
        page.screenshot(path=f'{OUT}/c4-settings.png', full_page=True)
        page.click('.toast .link')  # Undo
        time.sleep(0.5)
        st = state()
        check('undo brings it back', any(c['name'] == 'Subscriptions' for c in st['settings']['cats']) and all(e['cat'] == sub[0]['id'] for e in st['entries'].values()))

        # Edit categories from the Add screen
        page.goto('http://127.0.0.1:8770/index.html#home'); page.wait_for_selector('.fab')
        page.click('.fab .btn.primary')
        page.click('text=Edit categories')
        page.wait_for_selector('.modal .cat-line')
        page.screenshot(path=f'{OUT}/c5-edit-from-add.png')
        check('edit categories opens list', page.locator('.modal .cat-line').count() >= 12)
        b.close()
    srv.shutdown()
    check(f'no page errors {errors[:3]}', not errors)
    sys.exit(1 if fails else 0)


main()
