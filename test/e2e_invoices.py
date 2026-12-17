"""Invoices: set 'To download', tick as downloaded (and undo), recurring 'Needs an invoice'. Phone-sized browser.

    python3 -I test/e2e_invoices.py <app dir>
"""
import datetime as dt, functools, http.server, json, os, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = os.path.join(ROOT, 'test', 'out')
os.makedirs(OUT, exist_ok=True)


def main():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    h.log_message = lambda *a: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8774), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    t = dt.date.today()
    two_months_ago = (t.replace(day=1) - dt.timedelta(days=40)).replace(day=5)
    seed = {'entries': {
        'old': {'id': 'old', 'amount': 1600, 'cur': 'JPY', 'cat': 'fun', 'date': t.isoformat(), 'note': 'Steam', 'rc': None, 'created': 1},
        'fut': {'id': 'fut', 'amount': 990, 'cur': 'JPY', 'cat': 'fun', 'date': (t + dt.timedelta(days=3)).isoformat(), 'note': 'Later sub', 'rc': None, 'inv': 'todo', 'created': 1},
    }, 'batches': {}, 'recurring': {}, 'settings': {'cur': 'JPY', 'curs': ['JPY', 'USD'], 'budget': 0, 'ocr': ['jpn', 'eng'], 'photos': True}}
    fails = []
    check = lambda name, ok: (print(('ok  ' if ok else 'FAIL'), name, flush=True), ok or fails.append(name))
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.add_init_script(f'if (!sessionStorage.seeded) {{ localStorage.setItem("budget.v1", {json.dumps(json.dumps(seed))}); sessionStorage.seeded = 1; }}')
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('http://127.0.0.1:8774/index.html#home')
        page.wait_for_selector('.fab')
        state = lambda: page.evaluate('JSON.parse(localStorage.getItem("budget.v1"))')

        # 1. Mark an existing expense as "To download"
        page.click('main .entry:has-text("Steam")')
        page.click('.inv-seg button:has-text("To download")')
        page.screenshot(path=f'{OUT}/i1-editor.png', full_page=True)
        page.click('.save-bar .btn'); page.wait_for_selector('.fab')

        # 2. Recurring payment that needs an invoice, started 2 months ago -> 3 payments to download
        page.click('.fab .btn.primary')
        page.fill('.amount-input', '1050')
        page.click('.editor .cat-pick:has-text("Fun")')
        page.fill('input[type=date]', two_months_ago.isoformat())
        page.fill('input[placeholder="Shop, item…"]', 'Discord')
        page.click('.chips.plan .chip:has-text("Monthly")')
        page.click('.inv-seg button:has-text("To download")')
        page.click('.save-bar .btn'); page.wait_for_selector('.fab'); time.sleep(1.2)
        st = state()
        disc = [e for e in st['entries'].values() if e.get('note') == 'Discord']
        check(f'every Discord payment needs an invoice ({len(disc)})', len(disc) == 3 and all(e.get('inv') == 'todo' for e in disc))
        check('rule remembers it', list(st['recurring'].values())[0].get('inv') is True)
        chip = page.inner_text('.inv-chip')
        check(f'home chip: {chip.splitlines()[0]}', '4 invoices to download' in chip)
        page.screenshot(path=f'{OUT}/i2-home.png')

        # 3. Invoices list (future one not listed yet)
        page.click('.inv-chip')
        page.wait_for_selector('.inv-row')
        rows = page.locator('.inv-row').count()
        check(f'invoices list opens from chip ({rows} rows)', rows == 4)
        check('later one mentioned', '1 more later this month' in page.inner_text('main'))
        page.screenshot(path=f'{OUT}/i3-list.png', full_page=True)
        page.click('.inv-row:has-text("Steam") .tick')
        time.sleep(0.3)
        st = state()
        check('tick marks downloaded', st['entries']['old']['inv'] == 'done' and st['entries']['old'].get('invAt'))
        check('moves to Downloaded', 'Steam' in page.inner_text('.day:has-text("Downloaded")'))
        page.click('.toast .link'); time.sleep(0.3)
        check('undo', state()['entries']['old']['inv'] == 'todo')
        page.click('.day-head .link:has-text("Tick all")'); page.click('.day-head .link:has-text("Tick all 4?")'); time.sleep(0.4)
        st = state()
        check('tick all', sum(1 for e in st['entries'].values() if e.get('inv') == 'done') == 4)
        check('all done message', 'All invoices downloaded' in page.inner_text('main'))
        page.screenshot(path=f'{OUT}/i4-done.png', full_page=True)
        page.click('.inv-row:has-text("Steam") .tick'); time.sleep(0.3)
        check('untick puts it back', state()['entries']['old']['inv'] == 'todo')
        b.close()
    srv.shutdown()
    check(f'no page errors {errors[:3]}', not errors)
    sys.exit(1 if fails else 0)


main()
