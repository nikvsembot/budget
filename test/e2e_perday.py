"""'Spend per day' on the Budget tab, in a phone-sized browser.

    python3 -I test/e2e_perday.py <app dir>
"""
import calendar, datetime as dt, functools, http.server, json, os, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = os.path.join(ROOT, 'test', 'out')
os.makedirs(OUT, exist_ok=True)
yen = lambda v: '¥{:,}'.format(int(v))


def main():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    h.log_message = lambda *a: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8773), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    t = dt.date.today()
    eom = t.replace(day=calendar.monthrange(t.year, t.month)[1])
    days = (eom - t).days + 1
    e = lambda i, amt, d, **k: (i, {'id': i, 'amount': amt, 'cur': 'JPY', 'cat': 'groceries', 'date': d.isoformat(), 'note': i, 'rc': None, 'created': 1, **k})
    entries = dict([e('today', 1500, t), e('cashtoday', 5000, t, pay='cash')])
    before = future = 0
    if t.day > 1:
        entries.update([e('before', 10000, t.replace(day=1))]); before = 10000
    if t < eom:
        entries.update([e('future', 2300, eom, cat='bills')]); future = 2300
    budget = 76000
    pool = budget - before - future
    daily = pool // days
    seed = {'entries': entries, 'batches': {}, 'recurring': {}, 'settings': {'cur': 'JPY', 'curs': ['JPY'], 'budget': budget, 'ocr': ['jpn', 'eng'], 'photos': True}}
    fails = []
    check = lambda name, ok: (print(('ok  ' if ok else 'FAIL'), name, flush=True), ok or fails.append(name))
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        ctx.add_init_script(f'if (!sessionStorage.seeded) {{ localStorage.setItem("budget.v1", {json.dumps(json.dumps(seed))}); sessionStorage.seeded = 1; }}')
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('http://127.0.0.1:8773/index.html#home')
        page.wait_for_selector('.per-day')
        box = ' '.join(page.inner_text('.per-day').split())
        print('   box:', box)
        check(f'per day = ({yen(budget)} - {yen(before)} - {yen(future)}) / {days} = {yen(daily)}', f'{yen(daily)} a day' in box)
        check('days left', f'{days} day' in box)
        check('today left (cash not counted)', f'Today: {yen(daily - 1500)} left' in box)
        page.click('.per-day')
        calc = page.inner_text('.pd-calc')
        print('   calc:', calc.splitlines())
        check('calculation shown on tap', yen(budget) in calc and f'= Left to spend{yen(pool)}'.replace(' ', '') in calc.replace(' ', '').replace('\t', '').replace('\n', ''))
        page.screenshot(path=f'{OUT}/p1-per-day.png')
        # overspend today
        page.click('.fab .btn.primary'); page.fill('.amount-input', str(daily + 5000))
        page.click('.editor .cat-pick:has-text("Fun")'); page.click('.save-bar .btn'); page.wait_for_selector('.fab'); time.sleep(0.4)
        box = ' '.join(page.inner_text('.per-day').split())
        print('   box:', box)
        over = daily + 5000 + 1500 - daily
        check('today over', f'Today: {yen(over)} over' in box)
        if days > 1:
            tomorrow = (pool - 1500 - daily - 5000) // (days - 1)
            check(f'from tomorrow {yen(tomorrow)} a day', f'from tomorrow {yen(tomorrow)} a day' in box)
        page.screenshot(path=f'{OUT}/p2-over-today.png')
        # next month: whole month
        page.click('.icon-btn[aria-label="Next month"]')
        time.sleep(0.2)
        nd = calendar.monthrange(*((t.year + (t.month == 12), t.month % 12 + 1)))[1]
        check('next month: budget over all its days', f'{yen(budget // nd)} a day' in ' '.join(page.inner_text('.per-day').split()))
        page.click('.icon-btn[aria-label="Previous month"]'); page.click('.icon-btn[aria-label="Previous month"]')
        check('past month: no per-day box', page.locator('.per-day').count() == 0)
        # no budget
        page.evaluate('const s = JSON.parse(localStorage.getItem("budget.v1")); s.settings.budget = 0; localStorage.setItem("budget.v1", JSON.stringify(s))')
        page.reload(); page.wait_for_selector('.fab')
        check('no budget: link to set one', page.locator('.per-day.empty-pd').count() == 1)
        b.close()
    srv.shutdown()
    check(f'no page errors {errors[:3]}', not errors)
    sys.exit(1 if fails else 0)


main()
