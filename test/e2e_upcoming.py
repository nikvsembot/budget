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
    import calendar
    eom = t.replace(day=calendar.monthrange(t.year, t.month)[1])
    assert (eom - t).days >= 2, 'run this test on a day that is not one of the last two of the month'
    later = t + dt.timedelta(days=1)
    # Like adding subscriptions ahead: Discord for the last day of this month is already in the list.
    rules = {
        'disc': {'id': 'disc', 'name': 'Discord', 'amount': 1050, 'cur': 'JPY', 'cat': 'fun', 'every': 'month', 'n': 1, 'eom': True,
                 'start': eom.isoformat(), 'last': eom.isoformat(), 'active': True, 'created': 1},
        'gram': {'id': 'gram', 'name': 'Grammarly', 'amount': 2400, 'cur': 'JPY', 'cat': 'bills', 'every': 'month', 'n': 1,
                 'start': later.isoformat(), 'last': None, 'active': True, 'created': 1},
    }
    entries = {
        'e1': {'id': 'e1', 'amount': 5000, 'cur': 'JPY', 'cat': 'groceries', 'date': t.isoformat(), 'note': 'Supermarket', 'rc': None, 'created': 1},
        f'r-disc-{eom}': {'id': f'r-disc-{eom}', 'amount': 1050, 'cur': 'JPY', 'cat': 'fun', 'date': eom.isoformat(), 'note': 'Discord', 'rc': None, 'rec': 'disc', 'created': 2},
    }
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
        page.wait_for_selector('.day.upcoming')
        time.sleep(0.4)
        hero = page.inner_text('.hero')
        print('   hero:', hero.splitlines())
        check('spent counts only today and before', '¥5,000' in hero.splitlines()[1])
        check('to be paid = future Discord + Grammarly', '＋ ¥3,450 to be paid · 2 payments' in hero)
        check('left = budget - spent - to be paid', '¥1,550 left of ¥10,000' in hero)
        check('faint part on the budget bar', page.locator('.hero .bar.big i.up').count() == 1)
        rows = page.locator('.day.upcoming .entry.ghost').all_inner_texts()
        check(f'faint rows {[r.replace(chr(10), " | ") for r in rows]}', len(rows) == 2 and 'Grammarly' in rows[0] and 'Discord' in rows[1])
        check('Discord not in the spent list', page.locator('.day:not(.upcoming) .entry:has-text("Discord")').count() == 0)
        check('category shows +amount', '+¥1,050' in page.inner_text('.cat-row:has-text("Fun")'))
        page.screenshot(path=f'{OUT}/u1-this-month.png', full_page=True)
        page.click('.day.upcoming .entry:has-text("Discord")')   # an added payment opens for editing
        page.wait_for_selector('.rec-info')
        check('tapping the added payment opens it', 'Discord' in page.inner_text('.rec-info'))
        page.click('.icon-btn[aria-label=Close]')
        page.wait_for_selector('.fab')
        page.click('.icon-btn[aria-label="Previous month"]')  # a past month: nothing to be paid
        time.sleep(0.3)
        check('past month has no to-be-paid', page.locator('.day.upcoming').count() == 0)
        b.close()
    srv.shutdown()
    check(f'no page errors {errors[:3]}', not errors)
    sys.exit(1 if fails else 0)


main()
