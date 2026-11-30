"""'To be paid' recurring payments on the Budget tab (faint rows, totals, bars), in a phone-sized browser.

    python3 -I test/e2e_upcoming.py <app dir>
"""
import datetime as dt, functools, http.server, json, os, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = os.path.join(ROOT, 'test', 'out')
os.makedirs(OUT, exist_ok=True)


def main():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    h.log_message = lambda *a: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8771), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    t = dt.date.today()
    first = t.replace(day=1)
    nxt = (first + dt.timedelta(days=32)).replace(day=1)          # first day of next month
    rules = {
        'disc': {'id': 'disc', 'name': 'Discord', 'amount': 1200, 'cur': 'JPY', 'cat': 'fun', 'every': 'month', 'n': 1, 'eom': True,
                 'start': (first - dt.timedelta(days=1)).isoformat(), 'last': (first - dt.timedelta(days=1)).isoformat(), 'active': True, 'created': 1},
        'gram': {'id': 'gram', 'name': 'Grammarly', 'amount': 2400, 'cur': 'JPY', 'cat': 'bills', 'every': 'month', 'n': 1,
                 'start': nxt.replace(day=10).isoformat(), 'last': None, 'active': True, 'created': 1},
    }
    entries = {'e1': {'id': 'e1', 'amount': 5000, 'cur': 'JPY', 'cat': 'groceries', 'date': nxt.replace(day=2).isoformat(), 'note': 'Supermarket', 'rc': None, 'created': 1}}
    seed = {'entries': entries, 'batches': {}, 'recurring': rules,
            'settings': {'cur': 'JPY', 'curs': ['JPY', 'USD'], 'budget': 10000, 'ocr': ['jpn', 'eng'], 'photos': True}}
    fails = []
    check = lambda name, ok: (print(('ok  ' if ok else 'FAIL'), name, flush=True), ok or fails.append(name))
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.add_init_script(f'if (!sessionStorage.seeded) {{ localStorage.setItem("budget.v1", {json.dumps(json.dumps(seed))}); sessionStorage.seeded = 1; }}')
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('http://127.0.0.1:8771/index.html#home')
        page.wait_for_selector('.fab')
        page.click('.icon-btn[aria-label="Next month"]')      # next month: Discord (last day) + Grammarly (10th) still to come
        page.wait_for_selector('.day.upcoming')
        time.sleep(0.4)
        hero = page.inner_text('.hero')
        check(f'hero shows to be paid: {hero.splitlines()}', '¥3,600 to be paid · 2 recurring' in hero)
        check('left after recurring', '¥1,400 left after recurring payments' in hero)
        rows = page.locator('.day.upcoming .entry.ghost').all_inner_texts()
        check(f'faint rows {[r.replace(chr(10), " | ") for r in rows]}', len(rows) == 2 and 'Grammarly' in rows[0] and 'Discord' in rows[1])
        check('category shows +amount', '+¥1,200' in page.inner_text('.cat-row:has-text("Fun")'))
        page.screenshot(path=f'{OUT}/u1-next-month.png', full_page=True)
        page.click('.icon-btn[aria-label="Previous month"]')
        page.click('.icon-btn[aria-label="Previous month"]')  # a past month: nothing to be paid
        time.sleep(0.3)
        check('past month has no to-be-paid', page.locator('.day.upcoming').count() == 0)
        b.close()
    srv.shutdown()
    check(f'no page errors {errors[:3]}', not errors)
    sys.exit(1 if fails else 0)


main()
