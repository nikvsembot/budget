"""Cash list download (PDF + CSV) from the Budget tab cash view and from Settings. Phone-sized browser.

    python3 -I test/e2e_cashlist.py <app dir>
"""
import datetime as dt, functools, http.server, json, os, subprocess, sys, threading, time
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = os.path.join(ROOT, 'test', 'out')
os.makedirs(OUT, exist_ok=True)


def main():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    h.log_message = lambda *a: None
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8775), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    t = dt.date.today()
    first = t.replace(day=1)
    last_m = (first - dt.timedelta(days=1)).replace(day=10)
    notes = ['ラーメン 一蘭', 'Taxi from station', 'コンビニ', 'Market vegetables', 'Coin laundry', 'Shrine donation']
    entries = {}
    for i in range(46):  # enough for two PDF pages
        d = first + dt.timedelta(days=i % max(1, t.day))
        entries[f'c{i}'] = {'id': f'c{i}', 'amount': 300 + i * 37, 'cur': 'JPY', 'cat': ['eating', 'transport', 'groceries', 'home'][i % 4],
                            'date': d.isoformat(), 'note': notes[i % len(notes)], 'pay': 'cash', 'rc': 'pending' if i % 3 else 'collected', 'created': i}
    entries['usd'] = {'id': 'usd', 'amount': 12.5, 'cur': 'USD', 'cat': 'eating', 'date': t.isoformat(), 'note': 'Airport coffee', 'pay': 'cash', 'rc': None, 'created': 99}
    entries['card'] = {'id': 'card', 'amount': 9999, 'cur': 'JPY', 'cat': 'fun', 'date': t.isoformat(), 'note': 'CARD ONLY', 'rc': None, 'created': 1}
    entries['old'] = {'id': 'old', 'amount': 700, 'cur': 'JPY', 'cat': 'eating', 'date': last_m.isoformat(), 'note': 'Last month cash', 'pay': 'cash', 'rc': 'pending', 'created': 1}
    seed = {'entries': entries, 'batches': {}, 'recurring': {}, 'settings': {'cur': 'JPY', 'curs': ['JPY', 'USD'], 'budget': 0, 'ocr': ['jpn', 'eng'], 'photos': True}}
    fails = []
    check = lambda name, ok: (print(('ok  ' if ok else 'FAIL'), name, flush=True), ok or fails.append(name))
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, accept_downloads=True)
        ctx.add_init_script(f'if (!sessionStorage.seeded) {{ localStorage.setItem("budget.v1", {json.dumps(json.dumps(seed))}); sessionStorage.seeded = 1; }}')
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('http://127.0.0.1:8775/index.html#home')
        page.wait_for_selector('.cash-card')
        page.click('.cash-card')
        page.click('.btn.dl')
        page.wait_for_selector('.cash-dl')
        prev = page.inner_text('.dl-preview')
        check(f'preview: {prev.splitlines()[0]}', '47 cash payments' in prev)
        page.screenshot(path=f'{OUT}/d1-popup.png')
        with page.expect_download() as dl:
            page.click('.cash-dl .btn.primary')
        path = f'{OUT}/{dl.value.suggested_filename}'
        dl.value.save_as(path)
        check(f'PDF name {dl.value.suggested_filename}', dl.value.suggested_filename == f'cash-{t:%Y-%m}.pdf')
        info = subprocess.run(['pdfinfo', path], capture_output=True, text=True).stdout
        pages = int([l for l in info.splitlines() if l.startswith('Pages:')][0].split()[1])
        check(f'valid PDF with {pages} pages', pages == 2)
        subprocess.run(['pdftoppm', '-r', '60', '-png', path, f'{OUT}/d-pdf'], check=True)

        # Settings: only to hand in, last month, CSV
        page.click('.tabs a[href="#settings"]')
        page.click('text=Download cash list')
        page.click('.cash-dl .chip:has-text("Last month")')
        page.check('.cash-dl .switch input')
        page.click('.cash-dl .seg button:has-text("Excel")')
        check('last month, to hand in: 1', '1 cash payment' in page.inner_text('.dl-preview'))
        with page.expect_download() as dl:
            page.click('.cash-dl .btn.primary')
        csv = open(dl.value.path(), encoding='utf-8-sig').read()
        print('   csv:', csv.splitlines())
        check('CSV has date, what, amount and total', 'Last month cash' in csv and '"Total"' in csv and 'CARD ONLY' not in csv)
        b.close()
    srv.shutdown()
    check(f'no page errors {errors[:3]}', not errors)
    sys.exit(1 if fails else 0)


main()
