import { html, render, useState, useEffect, useMemo, useRef } from '../vendor/ui.mjs';
import { store, catOf, COLORS } from './store.js';
import { sync, initSync, signIn, signOutUser } from './sync.js';
import { photos } from './photos.js';
import { cashRows, cashCsv, cashPdf, periodText, saveFile, shareFile, canShareFiles } from './cashlist.js';
import { getRates, onRates, convert } from './fx.js';
import { prepare, recognize, warmUp } from './ocr.js';
import { PLAN, PLANS, planKey, ruleLabel, ruleWhen, perMonth, nextDate, addDue, isLastDay, endOfMonth, upcoming } from './recurring.js';
import {
  uid, today, isoDate as isoDateStr, monthOf, monthLabel, shiftMonth, dayLabel, shortDate, parseISO,
  CURRENCIES, CUR, money, moneyMix, sumByCur, roundAmount,
} from './util.js';

const VERSION = '1.7.0';
const TABS = ['home', 'receipts', 'settings'];
const isCash = e => e.pay === 'cash'; // cash is tracked apart from card spending and the budget
// Invoices: e.inv = null | 'todo' (needs downloading) | 'done' (downloaded, e.invAt = when ticked)
const invTodo = (e, t = today()) => e.inv === 'todo' && e.date <= t;
let openInvoices = false; // set before going to the Receipts tab to land on the Invoices list

// ---------- hooks ----------
function useStore() {
  const [s, set] = useState(store.state);
  useEffect(() => store.on(set), []);
  return s;
}
function useSync() {
  const [, f] = useState(0);
  useEffect(() => sync.on(() => f(x => x + 1)), []);
  return sync;
}
function useRates(base) {
  const [fx, setFx] = useState(() => getRates(base));
  useEffect(() => { setFx(getRates(base)); return onRates(r => r.base === base && setFx(r)); }, [base]);
  return fx;
}
function useRoute() {
  const get = () => decodeURIComponent(location.hash.slice(1)) || 'home';
  const [r, set] = useState(get);
  useEffect(() => {
    const f = () => set(get());
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return r;
}

// Overlays (add/edit) push a history entry so the phone's back button closes them.
let pushedOverlay = false;
const openOverlay = h => { pushedOverlay = true; location.hash = h; };
const isOverlay = r => r === 'recurring' || r.startsWith('add') || r.startsWith('edit/');
function closeOverlay(tab) {
  if (pushedOverlay) { pushedOverlay = false; history.back(); }
  else location.replace('#' + tab);
}

// ---------- toast ----------
let toastSet = null;
export function toast(msg, action) {
  toastSet?.({ msg, action, id: Date.now() });
}
function Toast() {
  const [t, set] = useState(null);
  useEffect(() => { toastSet = set; }, []);
  useEffect(() => { if (t) { const id = setTimeout(() => set(null), t.action ? 6000 : 2600); return () => clearTimeout(id); } }, [t]);
  if (!t) return null;
  return html`<div class="toast" key=${t.id}>
    <span>${t.msg}</span>
    ${t.action && html`<button class="link" onClick=${() => { t.action.fn(); set(null); }}>${t.action.label}</button>`}
  </div>`;
}

// ---------- small pieces ----------
function Modal({ title, onClose, children }) {
  return html`<div class="modal-bg" onClick=${e => e.target === e.currentTarget && onClose()}>
    <div class="modal">
      <div class="modal-head"><h3>${title}</h3><button class="icon-btn" aria-label="Close" onClick=${onClose}>✕</button></div>
      ${children}
    </div>
  </div>`;
}

function Confirm({ label, confirmLabel = 'Tap again to confirm', onConfirm, cls = 'btn danger ghost' }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (armed) { const id = setTimeout(() => setArmed(false), 3000); return () => clearTimeout(id); } }, [armed]);
  return html`<button class=${cls + (armed ? ' armed' : '')} onClick=${() => (armed ? onConfirm() : setArmed(true))}>${armed ? confirmLabel : label}</button>`;
}

function SyncDot() {
  const s = useSync();
  const cls = { synced: 'ok', syncing: 'busy', error: 'err' }[s.status] || 'off';
  const title = { synced: 'Synced', syncing: 'Syncing…', error: 'Sync error', signedout: 'Not signed in', starting: 'Starting…', off: 'Sync off' }[s.status];
  return html`<a class=${'sync-dot ' + cls} href="#settings" title=${title} aria-label=${title}></a>`;
}

function ReceiptBadge({ e }) {
  if (!e.rc) return null;
  return e.rc === 'pending'
    ? html`<span class="badge pending" title="Receipt to hand in">🧾</span>`
    : html`<span class="badge done" title="Receipt handed in">✓</span>`;
}

function InvoiceBadge({ e }) {
  if (!e.inv) return null;
  return e.inv === 'todo'
    ? html`<span class="badge inv-todo" title="Invoice to download">📄</span>`
    : html`<span class="badge inv-done" title="Invoice downloaded">📄<i>✓</i></span>`;
}

function EntryRow({ e, settings, onClick, right }) {
  const c = catOf(settings, e.cat);
  return html`<button class="entry" onClick=${onClick}>
    <span class="cat-ico" style=${{ background: c.color + '22', color: c.color }}>${c.icon}</span>
    <span class="entry-main">
      <span class="entry-title">${e.note || c.name}</span>
      <span class="entry-sub">${e.note ? c.name : ''}${right ? (e.note ? ' · ' : '') + shortDate(e.date) : ''}</span>
    </span>
    ${e.rec && html`<span class="badge rec" title="Recurring payment">🔁</span>`}
    ${isCash(e) && html`<span class="badge cash" title="Paid in cash">💴</span>`}
    <${ReceiptBadge} e=${e} />
    <${InvoiceBadge} e=${e} />
    <span class="amt">${money(e.amount, e.cur)}</span>
  </button>`;
}

// ---------- Home ----------
function Home({ s, month, setMonth, onEdit }) {
  const { settings } = s;
  const base = settings.cur;
  const fx = useRates(base);
  const [filter, setFilter] = useState(null);
  const [cashOnly, setCashOnly] = useState(false);
  const [showCalc, setShowCalc] = useState(false);
  const [cashDl, setCashDl] = useState(false);

  const t = today();
  const all = useMemo(() => Object.values(s.entries)
    .filter(e => monthOf(e.date) === month)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0)), [s.entries, month]);
  // Spent = card payments dated today or earlier. Card payments dated later (e.g. a subscription added
  // ahead) are "to be paid". Cash is counted on its own and never in the budget.
  const list = useMemo(() => all.filter(e => e.date <= t && !isCash(e)), [all, t]);
  const future = useMemo(() => all.filter(e => e.date > t && !isCash(e)), [all, t]);
  const cash = useMemo(() => all.filter(isCash), [all]);
  const cashToHandIn = cash.filter(e => e.rc === 'pending').length;

  const stats = useMemo(() => {
    let total = 0;
    const byCat = {}, unconverted = [], converted = [];
    for (const e of list) {
      const v = convert(e.amount, e.cur, base, fx);
      if (v === null) { unconverted.push(e); continue; }
      if (e.cur !== base) converted.push(e);
      total += v;
      byCat[e.cat] = (byCat[e.cat] || 0) + v;
    }
    return { total, byCat, unconverted: sumByCur(unconverted), other: sumByCur(converted) };
  }, [list, fx, base]);

  // Still to be paid this month, shown faintly: expenses dated after today, plus recurring payments
  // that come due later this month and haven't been added yet.
  const up = useMemo(() => {
    const start = month + '-01', end = endOfMonth(start);
    const due = end < t ? [] : upcoming(s, start > t ? start : t, end).filter(p => p.r.pay !== 'cash')
      .map(p => ({ id: p.id, date: p.date, amount: p.amount, cur: p.cur, cat: p.cat, name: p.r.name, rule: p.r }));
    const ahead = future.map(e => ({ id: e.id, date: e.date, amount: e.amount, cur: e.cur, cat: e.cat,
      name: e.note || catOf(settings, e.cat).name, rule: e.rec ? s.recurring?.[e.rec] : null, entry: e }));
    const items = [...ahead, ...due].sort((a, b) => a.date.localeCompare(b.date));
    let total = 0;
    const byCat = {}, unconverted = [];
    for (const p of items) {
      const v = convert(p.amount, p.cur, base, fx);
      if (v === null) { unconverted.push(p); continue; }
      total += v;
      byCat[p.cat] = (byCat[p.cat] || 0) + v;
    }
    const left = Object.keys(sumByCur(unconverted)).length ? ' + ' + moneyMix(sumByCur(unconverted)) : '';
    return { items, total, byCat, extra: left };
  }, [s.recurring, s.entries, future, month, fx, base, settings, t]);

  const catRows = useMemo(() => [...new Set([...Object.keys(stats.byCat), ...Object.keys(up.byCat)])]
    .map(id => ({ c: catOf(settings, id), v: stats.byCat[id] || 0, u: up.byCat[id] || 0 }))
    .sort((a, b) => b.v + b.u - (a.v + a.u)), [stats, up, settings]);

  const pending = useMemo(() => Object.values(s.entries).filter(e => e.rc === 'pending'), [s.entries]);
  const invCount = useMemo(() => Object.values(s.entries).filter(e => invTodo(e, t)).length, [s.entries, t]);
  const rec = useMemo(() => {
    const rules = Object.values(s.recurring || {}).filter(r => r.active);
    if (!rules.length) return null;
    const monthly = monthlyCost(rules, base, fx);
    const next = rules.map(r => ({ r, d: nextDate(r) })).sort((a, b) => a.d.localeCompare(b.d))[0];
    return { n: rules.length, monthly, next };
  }, [s.recurring, fx, base]);
  const dayList = all.filter(e => e.date <= t || isCash(e));
  const shown = cashOnly ? dayList.filter(isCash) : filter ? dayList.filter(e => e.cat === filter) : dayList;
  const groups = [];
  for (const e of shown) {
    const g = groups[groups.length - 1];
    if (g && g.date === e.date) g.items.push(e); else groups.push({ date: e.date, items: [e] });
  }

  const thisMonth = month === monthOf(today());
  const budget = settings.budget || 0;
  const daysLeft = thisMonth ? new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate() - new Date().getDate() + 1 : 0;
  const maxCat = Math.max(1, ...catRows.map(x => x.v + x.u));

  // How much can still be spent per day: what's left of the budget at the start of today
  // (budget − spent before today − still to be paid), shared over the days left including today.
  const perDay = useMemo(() => {
    if (!budget || month < monthOf(t)) return null;
    const days = thisMonth ? daysLeft : new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
    let today_ = 0;
    if (thisMonth) for (const e of list) if (e.date === t) today_ += convert(e.amount, e.cur, base, fx) ?? 0;
    const before = stats.total - today_;
    const pool = budget - before - up.total;
    const daily = Math.max(0, Math.floor(pool / days));
    const todayLeft = daily - today_;
    const restDays = days - 1;
    const fromTomorrow = restDays > 0 ? Math.max(0, Math.floor((pool - today_) / restDays)) : null;
    return { days, today: today_, before, pool, daily, todayLeft, fromTomorrow };
  }, [budget, month, t, thisMonth, daysLeft, list, stats, up, fx, base]);
  const upShown = cashOnly ? [] : filter ? up.items.filter(p => p.cat === filter) : up.items;
  const pct = (v, of) => Math.max(0, Math.min(100, (v / of) * 100));

  return html`<div class="page">
    <header class="top">
      <button class="icon-btn" aria-label="Previous month" onClick=${() => setMonth(shiftMonth(month, -1))}>‹</button>
      <h1 onClick=${() => setMonth(monthOf(today()))}>${monthLabel(month)}</h1>
      <button class="icon-btn" aria-label="Next month" onClick=${() => setMonth(shiftMonth(month, 1))}>›</button>
      <${SyncDot} />
    </header>

    <section class="hero">
      <div class="hero-label">Spent</div>
      <div class="hero-total">${money(stats.total, base, { round: true })}</div>
      ${Object.keys(stats.other).length > 0 && html`<div class="hero-sub">incl. ${moneyMix(stats.other)} converted to ${base}</div>`}
      ${Object.keys(stats.unconverted).length > 0 && html`<div class="hero-sub">+ ${moneyMix(stats.unconverted)} (converts when online)</div>`}
      ${up.items.length > 0 && html`<div class="hero-up">＋ ${money(up.total, base, { round: true })}${up.extra} to be paid · ${up.items.length} payment${up.items.length === 1 ? '' : 's'}</div>`}
      ${budget > 0 && html`
        <div class="bar big"><i style=${{ width: pct(stats.total, budget) + '%' }} class=${stats.total > budget ? 'over' : ''}></i>${up.total > 0 && html`<i class="up" style=${{ width: Math.min(100 - pct(stats.total, budget), pct(up.total, budget)) + '%' }}></i>`}</div>
        <div class="hero-sub">${stats.total + up.total > budget
          ? html`<b class="neg">${money(stats.total + up.total - budget, base, { round: true })} over</b> the ${money(budget, base, { round: true })} budget`
          : html`<b>${money(budget - stats.total - up.total, base, { round: true })} left</b> of ${money(budget, base, { round: true })}${thisMonth ? ` · ${daysLeft} day${daysLeft === 1 ? '' : 's'} to go` : ''}`}</div>
        ${up.total > 0 && html`<div class="hero-up small">counting ${money(up.total, base, { round: true })} still to be paid</div>`}`}
      ${perDay && html`<button class=${'per-day' + (perDay.pool <= 0 ? ' over' : perDay.todayLeft < 0 ? ' warn' : '')} onClick=${() => setShowCalc(!showCalc)}>
        <span class="pd-top"><b>${money(perDay.daily, base, { round: true })}</b> a day${thisMonth ? '' : ` in ${monthLabel(month).split(' ')[0]}`}<span class="pd-days">${perDay.days} day${perDay.days === 1 ? '' : 's'}${thisMonth ? ' left' : ''}</span></span>
        ${thisMonth && perDay.pool > 0 && html`<span class="pd-sub">${perDay.todayLeft >= 0
          ? html`Today: <b>${money(perDay.todayLeft, base, { round: true })}</b> left${perDay.today > 0 ? ` (spent ${money(perDay.today, base, { round: true })})` : ''}`
          : html`Today: <b>${money(-perDay.todayLeft, base, { round: true })} over</b>${perDay.fromTomorrow !== null ? ` · from tomorrow ${money(perDay.fromTomorrow, base, { round: true })} a day` : ''}`}</span>`}
        ${perDay.pool <= 0 && html`<span class="pd-sub">Nothing left to spend this month</span>`}
        ${showCalc && html`<span class="pd-calc">
          <span><i>Budget</i>${money(budget, base, { round: true })}</span>
          ${perDay.before > 0 && html`<span><i>− Spent${thisMonth ? ' before today' : ''}</i>${money(perDay.before, base, { round: true })}</span>`}
          ${up.total > 0 && html`<span><i>− Still to be paid</i>${money(up.total, base, { round: true })}</span>`}
          <span class="pd-line"><i>= Left to spend</i>${money(Math.max(0, perDay.pool), base, { round: true })}</span>
          <span><i>÷ ${perDay.days} day${perDay.days === 1 ? '' : 's'}${thisMonth ? ' (incl. today)' : ''}</i><b>${money(perDay.daily, base, { round: true })} a day</b></span>
          <span class="pd-note">Cash isn't counted. Tap to hide.</span>
        </span>`}
        ${!showCalc && html`<span class="pd-hint">Tap to see the calculation</span>`}
      </button>`}
      ${!budget && month >= monthOf(t) && html`<a class="per-day empty-pd" href="#settings">Set a monthly budget in Settings to see how much you can spend per day ›</a>`}
    </section>

    ${cash.length > 0 && html`<button class=${'cash-card' + (cashOnly ? ' on' : '')} onClick=${() => { setCashOnly(!cashOnly); setFilter(null); }}>
      <span class="cash-ico">💴</span>
      <span class="cash-main"><small>Cash · not in budget</small><b>${moneyMix(sumByCur(cash))}</b></span>
      <span class="cash-side">${cash.length} payment${cash.length === 1 ? '' : 's'}${cashToHandIn > 0 ? html`<br />🧾 ${cashToHandIn} to hand in` : ''}</span>
    </button>`}

    ${invCount > 0 && html`<a class="inv-chip" href="#receipts" onClick=${() => { openInvoices = true; }}>
      <span>📄 <b>${invCount}</b> invoice${invCount === 1 ? '' : 's'} to download</span>
      <span class="muted small">tick when done ›</span>
    </a>`}

    ${pending.length > 0 && html`<a class="pending-chip" href="#receipts">
      <span>🧾 <b>${pending.length}</b> receipt${pending.length === 1 ? '' : 's'} to hand in</span>
      <span class="amt">${moneyMix(sumByCur(pending))}</span>
    </a>`}

    ${rec && html`<button class="rec-chip" onClick=${() => openOverlay('recurring')}>
      <span>🔁 <b>${rec.n}</b> recurring · ${money(rec.monthly.total, base, { round: true })}${rec.monthly.extra}/month</span>
      <span class="muted small">next: ${rec.next.r.name} · ${shortDate(rec.next.d)}</span>
    </button>`}

    ${catRows.length > 0 && html`<section class="card">
      ${catRows.map(({ c, v, u }) => {
        const of = c.budget > 0 ? c.budget : maxCat;
        return html`<button class=${'cat-row' + (filter === c.id ? ' on' : '') + (filter && filter !== c.id ? ' dim' : '')} onClick=${() => { setFilter(filter === c.id ? null : c.id); setCashOnly(false); }}>
        <span class="cat-ico sm" style=${{ background: c.color + '22', color: c.color }}>${c.icon}</span>
        <span class="cat-name">${c.name}</span>
        <span class="amt">${money(v, base, { round: true })}${u > 0 ? html`<small class="up"> +${money(u, base, { round: true })}</small>` : ''}${c.budget > 0 ? html`<small> / ${money(c.budget, base, { round: true })}</small>` : ''}</span>
        <span class="bar"><i style=${{ width: pct(v, of) + '%', background: c.budget > 0 && v > c.budget ? 'var(--neg)' : c.color }}></i>${u > 0 && html`<i class="up" style=${{ width: Math.min(100 - pct(v, of), pct(u, of)) + '%', background: c.color }}></i>`}</span>
      </button>`;
      })}
    </section>`}

    ${filter && html`<div class="filter-note">Showing ${catOf(settings, filter).name} only · <button class="link" onClick=${() => setFilter(null)}>show all</button></div>`}
    ${cashOnly && html`<div class="filter-note row-between">
      <span>Showing cash only · <button class="link" onClick=${() => setCashOnly(false)}>show all</button></span>
      <button class="btn dl" onClick=${() => setCashDl(true)}>⬇ Download list</button>
    </div>`}
    ${cashDl && html`<${CashDownload} s=${s} month=${month} onClose=${() => setCashDl(false)} />`}

    ${upShown.length > 0 && html`<section class="day upcoming">
      <div class="day-head"><span>To be paid ${thisMonth ? 'this month' : 'in ' + monthLabel(month).split(' ')[0]}</span><span>${moneyMix(sumByCur(upShown))}</span></div>
      ${upShown.map(p => {
        const c = catOf(settings, p.cat);
        return html`<button class="entry ghost" key=${p.id} onClick=${() => (p.entry ? onEdit(p.id) : openOverlay('recurring'))}>
          <span class="cat-ico" style=${{ background: c.color + '22', color: c.color }}>${c.icon}</span>
          <span class="entry-main"><span class="entry-title">${p.name}</span><span class="entry-sub">${dayLabel(p.date)}${p.rule ? ' · ' + ruleWhen(p.rule) : ''}</span></span>
          ${(p.rule || p.entry?.rec) && html`<span class="badge rec">🔁</span>`}
          ${p.entry && html`<${ReceiptBadge} e=${p.entry} />`}
          <span class="amt">${money(p.amount, p.cur)}</span>
        </button>`;
      })}
    </section>`}

    ${groups.length === 0 && upShown.length === 0 && html`<div class="empty">
      <div class="empty-ico">🪙</div>
      <p>No spending in ${monthLabel(month).split(' ')[0]}${filter ? ' for this category' : ''} yet.</p>
      <p class="muted">Tap <b>＋ Add</b> to type an amount, or <b>📷 Scan</b> to read a receipt.</p>
    </div>`}

    ${groups.map(g => html`<section class="day">
      <div class="day-head"><span>${dayLabel(g.date)}</span><span>${(() => {
        const card = g.items.filter(e => !isCash(e)), money_ = g.items.filter(isCash);
        return html`${card.length ? moneyMix(sumByCur(card)) : ''}${money_.length ? html`<span class="cash-sum">${card.length ? ' · ' : ''}💴 ${moneyMix(sumByCur(money_))}</span>` : ''}`;
      })()}</span></div>
      ${g.items.map(e => html`<${EntryRow} key=${e.id} e=${e} settings=${settings} onClick=${() => onEdit(e.id)} />`)}
    </section>`)}
  </div>`;
}

// ---------- Invoices ----------
function Invoices({ s, onEdit }) {
  const { settings } = s;
  const t = today();
  const [showAll, setShowAll] = useState(false);
  const byNew = (a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0);
  const all = Object.values(s.entries);
  const todo = all.filter(e => invTodo(e, t)).sort(byNew);
  const later = all.filter(e => e.inv === 'todo' && e.date > t).length;
  const done = all.filter(e => e.inv === 'done').sort((a, b) => (b.invAt || 0) - (a.invAt || 0) || byNew(a, b));
  const doneShown = showAll ? done : done.slice(0, 15);
  const tick = (e, on) => {
    store.putEntry({ ...e, inv: on ? 'done' : 'todo', invAt: on ? Date.now() : null });
    if (on) toast(`📄 ${e.note || catOf(settings, e.cat).name}: invoice downloaded`, { label: 'Undo', fn: () => store.putEntry(e) });
  };
  const tickAll = () => {
    const before = todo.map(e => ({ ...e }));
    store.putEntries(todo.map(e => ({ ...e, inv: 'done', invAt: Date.now() })));
    toast(`📄 ${before.length} invoices marked downloaded`, { label: 'Undo', fn: () => store.putEntries(before) });
  };
  const row = (e, on) => html`<div class="sel-row inv-row" key=${e.id}>
    <label class=${'tick' + (on ? ' on' : '')} aria-label=${on ? 'Mark as not downloaded' : 'Mark invoice downloaded'}>
      <input type="checkbox" checked=${on} onChange=${ev => tick(e, ev.target.checked)} /><span>✓</span>
    </label>
    <${EntryRow} e=${e} settings=${settings} right onClick=${() => onEdit(e.id)} />
  </div>`;

  return html`<div>
    ${todo.length === 0 && done.length === 0 && html`<div class="empty"><div class="empty-ico">📄</div>
      <p>No invoices to track yet.</p>
      <p class="muted">When you add an expense, set <b>Invoice → To download</b>. For subscriptions like Discord, turn on <b>Needs an invoice</b> in its recurring payment, and every payment will wait here until you tick it.</p></div>`}

    ${todo.length > 0 && html`<section class="day">
      <div class="day-head"><span>To download · ${moneyMix(sumByCur(todo))}</span>
        ${todo.length > 1 && html`<${Confirm} cls="link" label="Tick all" confirmLabel="Tick all ${todo.length}?" onConfirm=${tickAll} />`}</div>
      ${todo.map(e => row(e, false))}
    </section>`}
    ${todo.length === 0 && done.length > 0 && html`<div class="all-done">✓ All invoices downloaded</div>`}
    ${later > 0 && html`<p class="muted small pad">+ ${later} more later this month (they appear here on their payment date).</p>`}

    ${done.length > 0 && html`<section class="day">
      <div class="day-head"><span>Downloaded</span><span>${done.length}</span></div>
      ${doneShown.map(e => row(e, true))}
      ${done.length > doneShown.length && html`<button class="link pad" onClick=${() => setShowAll(true)}>Show all ${done.length}</button>`}
    </section>`}
  </div>`;
}
const invoiceCount = s => Object.values(s.entries).filter(e => invTodo(e)).length;

// ---------- Receipts ----------
function Receipts({ s, onEdit }) {
  const { settings } = s;
  const [view, setView] = useState(() => { const v = openInvoices ? 'invoices' : 'pending'; openInvoices = false; return v; });
  const [sel, setSel] = useState(() => new Set());
  const [handIn, setHandIn] = useState(false);
  const [open, setOpen] = useState(null);
  const [rename, setRename] = useState(null);
  const [payView, setPayView] = useState('all'); // all | card | cash

  const allPending = useMemo(() => Object.values(s.entries).filter(e => e.rc === 'pending')
    .sort((a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0)), [s.entries]);
  const hasCash = allPending.some(isCash);
  const pending = !hasCash || payView === 'all' ? allPending : allPending.filter(e => (payView === 'cash') === isCash(e));
  const split = list => {
    const card = list.filter(e => !isCash(e)), cash = list.filter(isCash);
    return cash.length ? html`${card.length ? html`💳 ${moneyMix(sumByCur(card))} · ` : ''}<span class="cash-sum">💴 ${moneyMix(sumByCur(cash))}</span>` : moneyMix(sumByCur(list));
  };
  const collected = useMemo(() => Object.values(s.entries).filter(e => e.rc === 'collected'), [s.entries]);

  // drop selections of receipts that are no longer pending
  useEffect(() => {
    const ids = new Set(pending.map(e => e.id));
    if ([...sel].some(id => !ids.has(id))) setSel(new Set([...sel].filter(id => ids.has(id))));
  }, [allPending, payView]);

  const months = [];
  for (const e of pending) {
    const m = monthOf(e.date), g = months[months.length - 1];
    if (g && g.m === m) g.items.push(e); else months.push({ m, items: [e] });
  }
  const toggle = ids => {
    const n = new Set(sel);
    const all = ids.every(id => n.has(id));
    for (const id of ids) all ? n.delete(id) : n.add(id);
    setSel(n);
  };
  const selected = pending.filter(e => sel.has(e.id));

  const batches = Object.values(s.batches).sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created)
    .map(b => ({ ...b, items: collected.filter(e => e.batch === b.id).sort((x, y) => y.date.localeCompare(x.date) || (y.created || 0) - (x.created || 0)) }));
  const loose = collected.filter(e => !e.batch || !s.batches[e.batch]).sort((x, y) => y.date.localeCompare(x.date) || (y.created || 0) - (x.created || 0));
  if (loose.length) batches.push({ id: '_loose', name: 'Handed in earlier', date: null, items: loose });

  return html`<div class="page">
    <header class="top"><h1>Receipts</h1><${SyncDot} /></header>
    <div class="seg">
      <button class=${view === 'pending' ? 'on' : ''} onClick=${() => setView('pending')}>To hand in <b>${allPending.length}</b></button>
      <button class=${view === 'done' ? 'on' : ''} onClick=${() => setView('done')}>Handed in <b>${collected.length}</b></button>
      <button class=${view === 'invoices' ? 'on' : ''} onClick=${() => setView('invoices')}>📄 Invoices${invoiceCount(s) > 0 ? html` <b class="warn">${invoiceCount(s)}</b>` : ''}</button>
    </div>

    ${view === 'invoices' && html`<${Invoices} s=${s} onEdit=${onEdit} />`}

    ${view === 'pending' && html`
      ${hasCash && html`<div class="chips pay-filter">
        ${[['all', 'All'], ['card', '💳 Card'], ['cash', '💴 Cash']].map(([k, l]) => html`<button class=${'chip' + (payView === k ? ' on' : '')} onClick=${() => setPayView(k)}>${l}</button>`)}
      </div>`}
      ${pending.length === 0 && html`<div class="empty"><div class="empty-ico">🧾</div>
        <p>No receipts waiting.</p>
        <p class="muted">Paper receipts you scan or mark as "To hand in" wait here until they're collected. Then select them and tap <b>Hand in</b>.</p></div>`}
      ${pending.length > 0 && html`<div class="row-between pad">
        <span class="muted">${split(pending)} in total</span>
        <button class="link" onClick=${() => toggle(pending.map(e => e.id))}>${selected.length === pending.length ? 'Select none' : 'Select all'}</button>
      </div>`}
      ${months.map(g => {
        const ids = g.items.map(e => e.id), all = ids.every(id => sel.has(id));
        return html`<section class="day">
          <label class="day-head check">
            <input type="checkbox" checked=${all} onChange=${() => toggle(ids)} />
            <span>${monthLabel(g.m)}</span><span>${split(g.items)}</span>
          </label>
          ${g.items.map(e => html`<div class="sel-row" key=${e.id}>
            <input type="checkbox" aria-label="Select" checked=${sel.has(e.id)} onChange=${() => toggle([e.id])} />
            <${EntryRow} e=${e} settings=${settings} right onClick=${() => onEdit(e.id)} />
          </div>`)}
        </section>`;
      })}
      ${selected.length > 0 && html`<div class="action-bar">
        <span><b>${selected.length}</b> selected · ${split(selected)}</span>
        <button class="btn primary" onClick=${() => setHandIn(true)}>Hand in</button>
      </div>`}
    `}

    ${view === 'done' && html`
      ${batches.length === 0 && html`<div class="empty"><div class="empty-ico">📦</div>
        <p>Nothing handed in yet.</p>
        <p class="muted">Each time receipts are collected they're kept here as one batch, with the date and total.</p></div>`}
      ${batches.map(b => html`<section class="card batch" key=${b.id}>
        <button class="batch-head" onClick=${() => setOpen(open === b.id ? null : b.id)}>
          <span><b>${b.name}</b><small>${b.date ? shortDate(b.date) + ' · ' : ''}${b.items.length} receipt${b.items.length === 1 ? '' : 's'}${b.items.some(isCash) ? html` · <span class="cash-sum">💴 ${moneyMix(sumByCur(b.items.filter(isCash)))} cash</span>` : ''}</small></span>
          <span class="amt">${moneyMix(sumByCur(b.items))}</span>
          <span class=${'chev' + (open === b.id ? ' up' : '')}>›</span>
        </button>
        ${open === b.id && html`<div class="batch-body">
          ${b.items.map(e => html`<${EntryRow} key=${e.id} e=${e} settings=${settings} right onClick=${() => onEdit(e.id)} />`)}
          ${b.id !== '_loose' && html`<div class="row-gap">
            <button class="btn ghost" onClick=${() => setRename(b)}>Rename</button>
            <${Confirm} label="Undo hand-in" confirmLabel="Move back to 'To hand in'?" onConfirm=${() => { store.delBatch(b.id); setOpen(null); toast('Receipts moved back to "To hand in"'); }} />
          </div>`}
        </div>`}
      </section>`)}
    `}

    ${handIn && html`<${HandIn} items=${selected} onClose=${() => setHandIn(false)} onDone=${b => {
      setHandIn(false); setSel(new Set()); setView('done'); setOpen(b.id);
      toast(`Handed in ${selected.length} receipt${selected.length === 1 ? '' : 's'}`, { label: 'Undo', fn: () => store.delBatch(b.id) });
    }} />`}
    ${rename && html`<${Modal} title="Rename batch" onClose=${() => setRename(null)}>
      <${BatchForm} batch=${rename} onSave=${(name, date) => { store.putBatch({ ...rename, name, date }); setRename(null); }} />
    </${Modal}>`}
  </div>`;
}

function BatchForm({ batch, onSave, cta = 'Save', summary }) {
  const [name, setName] = useState(batch.name);
  const [date, setDate] = useState(batch.date || today());
  return html`<form class="form" onSubmit=${e => { e.preventDefault(); onSave(name.trim() || 'Batch', date); }}>
    ${summary}
    <label>Name<input value=${name} onInput=${e => setName(e.target.value)} placeholder="e.g. Work, Nov" /></label>
    <label>Date collected<input type="date" value=${date} onInput=${e => setDate(e.target.value)} /></label>
    <button class="btn primary wide" type="submit">${cta}</button>
  </form>`;
}

function HandIn({ items, onClose, onDone }) {
  const d = today();
  return html`<${Modal} title="Hand in receipts" onClose=${onClose}>
    <${BatchForm} batch=${{ name: 'Collected ' + shortDate(d), date: d }} cta=${`Hand in ${items.length}`}
      summary=${html`<p class="muted">${items.length} receipt${items.length === 1 ? '' : 's'} · ${moneyMix(sumByCur(items))}. They'll be kept together as one batch.</p>`}
      onSave=${(name, date) => onDone(store.collect(items.map(e => e.id), name, date))} />
  </${Modal}>`;
}

// ---------- Add / edit ----------
const OCR_STEP = {
  'loading tesseract core': 'Loading the reader',
  'loading language traineddata': 'Loading language data',
  'loading language traineddata (from cache)': 'Loading language data',
  'initializing api': 'Starting the reader',
  'initializing tesseract': 'Starting the reader',
  'recognizing text': 'Reading the receipt',
};

function Editor({ route, file, s, onDone }) {
  const { settings } = s;
  const editId = route.startsWith('edit/') ? route.slice(5) : null;
  const existing = editId ? s.entries[editId] : null;
  const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
  const [cur, setCur] = useState(existing?.cur || settings.cur);
  const [cat, setCat] = useState(existing?.cat || null);
  const [date, setDate] = useState(existing?.date || today());
  const [note, setNote] = useState(existing?.note || '');
  const rule = existing?.rec ? s.recurring?.[existing.rec] : null;
  const [repeat, setRepeat] = useState(null); // null or a PLAN key: 'week' | 'month' | 'month3' | 'month6' | 'year'
  const [manageCats, setManageCats] = useState(false);
  const [eomPick, setEomPick] = useState(null); // null = automatic (on when the date is a month's last day)
  const [rc, setRc] = useState(existing?.rc || null);
  const [pay, setPay] = useState(existing && isCash(existing) ? 'cash' : 'card');
  const [inv, setInv] = useState(existing?.inv || null);
  const payTouched = useRef(!!existing);
  const choosePay = p => { payTouched.current = true; setPay(p); if (p === 'cash' && !existing && !rc) setRc('pending'); };
  const [batch, setBatch] = useState(existing?.batch || '');
  const [photo, setPhoto] = useState(null); // Blob
  const [photoUrl, setPhotoUrl] = useState(null);
  const [photoChanged, setPhotoChanged] = useState(false);
  const [scan, setScan] = useState(null); // {status, step, progress, parsed, error}
  const [viewer, setViewer] = useState(false);
  const [showText, setShowText] = useState(false);
  const [tried, setTried] = useState(false);
  const run = useRef(0);
  const lastFile = useRef(null);
  const rotation = useRef(0);
  const touched = useRef(!!existing);
  const camRef = useRef(), galRef = useRef(), amountRef = useRef();

  useEffect(() => {
    if (file) startScan(file);
    else if (!existing && route !== 'add/scan') setTimeout(() => amountRef.current?.focus(), 60);
    if (existing?.photo) photos.get(existing.id).then(b => b && !photoChanged && setPhoto(b));
  }, []);
  useEffect(() => {
    if (!photo) { setPhotoUrl(null); return; }
    const u = URL.createObjectURL(photo);
    setPhotoUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);
  if (editId && !existing) return html`<div class="editor"><header class="top"><button class="icon-btn" onClick=${onDone}>✕</button><h1>Not found</h1></header></div>`;

  async function startScan(f, rot = 0) {
    const my = ++run.current;
    lastFile.current = f; rotation.current = rot;
    setScan({ status: 'prep', step: 'Preparing photo' });
    if (!rc) setRc('pending');
    try {
      const { canvas, photo: p } = await prepare(f, rot);
      if (my !== run.current) return;
      setPhoto(p); setPhotoChanged(true);
      setScan({ status: 'reading', step: 'Loading the reader', progress: 0 });
      const r = await recognize(canvas, {
        langs: settings.ocr?.length ? settings.ocr : ['jpn', 'eng'],
        onProgress: m => my === run.current && setScan(x => ({ ...x, step: OCR_STEP[m.status] || x?.step, progress: m.progress })),
      });
      if (my !== run.current) return;
      if (r.cur && CUR[r.cur]) setCur(r.cur);
      if (r.pay && !payTouched.current) setPay(r.pay);
      if (r.total && !touched.current) setAmount(String(r.total));
      if (r.date) setDate(r.date);
      setScan({ status: 'done', parsed: r });
    } catch (e) {
      console.error(e);
      if (my === run.current) setScan({ status: 'error', error: e.message || String(e) });
    }
  }
  const pick = ref => { ref.current.value = ''; ref.current.click(); };
  const onPick = e => { const f = e.target.files[0]; if (f) { touched.current = false; startScan(f); } };

  const num = parseFloat(String(amount).replace(/[^\d.,]/g, '').replace(',', '.'));
  const valid = num > 0 && cat;
  function save() {
    setTried(true);
    if (!valid) return;
    const rid = repeat && !rule ? uid() : null;
    const e = {
      id: existing?.id || (rid ? `r-${rid}-${date}` : uid()), amount: roundAmount(num, cur), cur, cat, date, note: note.trim(),
      rc: rc || null, batch: rc === 'collected' ? batch || null : null, photo: !!photo, pay: pay === 'cash' ? 'cash' : null,
      inv: inv || null, invAt: inv === 'done' ? (existing?.inv === 'done' ? existing.invAt : Date.now()) : null,
      rec: rid || existing?.rec || null, created: existing?.created || Date.now(),
    };
    store.putEntry(e);
    // The rule starts at this payment; later payments are added on their dates (and right away if already past).
    const eomOn = !!repeat && PLAN[repeat].every === 'month' && (eomPick ?? isLastDay(date));
    if (rid) store.putRecurring({ id: rid, name: e.note || catOf(settings, cat).name, amount: e.amount, cur, cat, every: PLAN[repeat].every, n: PLAN[repeat].n, eom: eomOn, start: date, last: eomOn ? endOfMonth(date) : date, active: true, created: Date.now(), ...(pay === 'cash' ? { pay: 'cash' } : {}), ...(inv ? { inv: true } : {}) });
    if (photoChanged) photo ? photos.put(e.id, photo) : photos.del(e.id);
    toast((existing ? 'Saved' : `Added ${money(e.amount, cur)} · ${catOf(settings, cat).name}`) + (rid ? ` · repeats ${PLAN[repeat].label.toLowerCase()}` : ''));
    onDone();
  }
  const curOptions = [...new Set([...settings.curs, settings.cur, cur])];
  const batches = Object.values(s.batches).sort((a, b) => b.date.localeCompare(a.date));
  const busy = scan && (scan.status === 'prep' || scan.status === 'reading');

  return html`<div class="editor">
    <header class="top">
      <button class="icon-btn" aria-label="Close" onClick=${onDone}>✕</button>
      <h1>${existing ? 'Edit' : 'Add expense'}</h1>
      <span class="spacer"></span>
    </header>
    <input type="file" accept="image/*" capture="environment" ref=${camRef} onChange=${onPick} hidden />
    <input type="file" accept="image/*" ref=${galRef} onChange=${onPick} hidden />

    <div class="amount-box">
      <select class="cur-select" value=${cur} onChange=${e => setCur(e.target.value)} aria-label="Currency">
        ${curOptions.map(c => html`<option value=${c}>${c} ${CUR[c]?.[1] || ''}</option>`)}
        <option disabled>──────</option>
        ${CURRENCIES.filter(c => !curOptions.includes(c[0])).map(c => html`<option value=${c[0]}>${c[0]} ${c[1]} · ${c[2]}</option>`)}
      </select>
      <input ref=${amountRef} class="amount-input" inputmode="decimal" placeholder="0" value=${amount}
        onInput=${e => { touched.current = true; setAmount(e.target.value); }} aria-label="Amount" />
    </div>

    <div class=${'seg pay' + (pay === 'cash' ? ' is-cash' : '')}>
      <button class=${pay === 'card' ? 'on' : ''} onClick=${() => choosePay('card')}>💳 Card</button>
      <button class=${pay === 'cash' ? 'on' : ''} onClick=${() => choosePay('cash')}>💴 Cash <small>not in budget</small></button>
    </div>
    <div class="two meta">
      <label class="field">📅 Date<input type="date" value=${date} onInput=${e => setDate(e.target.value || today())} /></label>
      <label class="field">✏️ Note<input value=${note} placeholder="Shop, item…" onInput=${e => setNote(e.target.value)} /></label>
    </div>

    ${scan && html`<div class=${'scan-box ' + scan.status}>
      ${busy && html`<div class="scan-status"><span class="spin"></span>${scan.step}…${scan.status === 'reading' && scan.progress > 0 && scan.progress < 1 ? ` ${Math.round(scan.progress * 100)}%` : ''}</div>
        <div class="muted small">Pick a category while it reads.${scan.step?.startsWith('Loading') ? ' The first scan downloads the reader once (about 6 MB).' : ''}</div>`}
      ${scan.status === 'error' && html`<div class="scan-status neg">Couldn't read it: ${scan.error}</div>`}
      ${scan.status === 'done' && html`
        <div class="scan-msg">${scan.parsed.total
          ? html`Found <b>${money(scan.parsed.total, cur)}</b>${scan.parsed.date ? ` · ${shortDate(scan.parsed.date)}` : ''}. Tap another amount if that's wrong.`
          : html`Couldn't find the total. Tap the right amount or type it.`}</div>
        ${scan.parsed.candidates.length > 0 && html`<div class="chips">
          ${scan.parsed.candidates.map(c => html`<button class=${'chip' + (num === c.value ? ' on' : '')} onClick=${() => { touched.current = true; setAmount(String(c.value)); }}>
            ${money(c.value, cur)}${c.label ? html`<small>${c.label}</small>` : ''}</button>`)}
        </div>`}
        <div class="row-gap small">
          <button class="link" onClick=${() => startScan(lastFile.current, (rotation.current + 90) % 360)}>↻ Rotate & read again</button>
          <button class="link" onClick=${() => setShowText(!showText)}>${showText ? 'Hide' : 'Show'} text</button>
        </div>
        ${showText && html`<pre class="ocr-text">${scan.parsed.text}</pre>`}
      `}
    </div>`}

    <div class="section-label row-between">
      <span class=${tried && !cat ? 'neg' : ''}>${tried && !cat ? 'Pick a category' : 'Category'}</span>
      <button class="link" onClick=${() => setManageCats(true)}>✏️ Edit categories</button>
    </div>
    <${CatGrid} s=${s} value=${cat} onPick=${setCat} />
    ${manageCats && html`<${Modal} title="Categories" onClose=${() => setManageCats(false)}><${CategoryList} s=${s} /></${Modal}>`}

    <div class="photo-row">
      ${photoUrl
        ? html`<button class="thumb" onClick=${() => setViewer(true)}><img src=${photoUrl} alt="Receipt photo" /></button>`
        : html`<div class="thumb empty">🧾</div>`}
      <div class="photo-actions">
        <button class="btn scan" onClick=${() => pick(camRef)}>📷 ${photo ? 'Retake' : 'Scan receipt'}</button>
        <button class="btn ghost" onClick=${() => pick(galRef)}>🖼 From gallery</button>
        ${photo && html`<button class="link neg" onClick=${() => { run.current++; setPhoto(null); setPhotoChanged(true); setScan(null); }}>Remove photo</button>`}
      </div>
    </div>

    <div class="section-label">Paper receipt</div>
    <div class="seg three">
      <button class=${!rc ? 'on' : ''} onClick=${() => setRc(null)}>None</button>
      <button class=${rc === 'pending' ? 'on' : ''} onClick=${() => setRc('pending')}>To hand in</button>
      <button class=${rc === 'collected' ? 'on' : ''} onClick=${() => setRc('collected')}>Handed in</button>
    </div>
    ${rc === 'collected' && html`<label class="field">Batch
      <select value=${batch} onChange=${e => setBatch(e.target.value)}>
        <option value="">Earlier / no batch</option>
        ${batches.map(b => html`<option value=${b.id}>${b.name} (${shortDate(b.date)})</option>`)}
      </select></label>`}

    <div class="section-label">Invoice</div>
    <div class="seg three inv-seg">
      <button class=${!inv ? 'on' : ''} onClick=${() => setInv(null)}>None</button>
      <button class=${inv === 'todo' ? 'on' : ''} onClick=${() => setInv('todo')}>To download</button>
      <button class=${inv === 'done' ? 'on' : ''} onClick=${() => setInv('done')}>✓ Downloaded</button>
    </div>
    ${repeat && !rule && inv && html`<p class="muted small hint">Every future payment of this will also need its invoice.</p>`}

    ${rule ? html`<div class="rec-info">🔁 ${ruleWhen(rule)} payment “${rule.name}”${rule.active ? ` · next ${shortDate(nextDate(rule))}` : ' · paused'}
        <button class="link" onClick=${() => location.replace('#recurring')}>Manage</button></div>`
      : html`<div class="section-label">Repeats</div>
      <div class="chips plan">
        ${[[null, 'Once'], ...PLANS.map(([e, n, l]) => [planKey(e, n), l])].map(([k, l]) => html`<button class=${'chip' + (repeat === k ? ' on' : '')} onClick=${() => setRepeat(k)}>${l}</button>`)}
      </div>
      ${repeat && PLAN[repeat].every === 'month' && html`<${LastDayToggle} on=${eomPick ?? isLastDay(date)} date=${date}
        onChange=${on => { setEomPick(on); if (on) setDate(endOfMonth(date)); }} />`}
      ${repeat && html`<p class="muted small hint">Added automatically ${repeat === 'week' ? 'every week'
        : repeat === 'year' ? `every year on ${shortDate(date)}`
        : `${PLAN[repeat].label.toLowerCase()} ${(eomPick ?? isLastDay(date)) ? 'on the last day of the month' : `on day ${+date.slice(8)}`}`}${date < today() ? '. Payments after this date up to today are added too.' : '.'} Change or stop it anytime in Settings → Recurring payments.</p>`}`}

    ${existing && html`<div class="row-gap danger-zone">
      <${Confirm} label="Delete" confirmLabel="Tap again to delete" onConfirm=${() => {
        const copy = { ...existing };
        store.delEntry(existing.id); photos.del(existing.id);
        toast('Deleted', { label: 'Undo', fn: () => store.putEntry(copy) });
        onDone();
      }} />
    </div>`}

    <div class="save-bar">
      <button class=${'btn primary wide' + (valid ? '' : ' soft')} onClick=${save}>
        ${valid ? `Save ${money(roundAmount(num, cur), cur)}` : !(num > 0) ? 'Type or scan the amount' : 'Pick a category'}
      </button>
    </div>
    ${viewer && photoUrl && html`<div class="viewer" onClick=${() => setViewer(false)}><img src=${photoUrl} alt="Receipt photo" /></div>`}
  </div>`;
}

// ---------- Settings ----------
const OCR_LANGS = [['jpn', 'Japanese'], ['eng', 'English'], ['rus', 'Russian']];
const QUICK = ['JPY', 'USD', 'EUR', 'RUB', 'GBP', 'KRW', 'CNY', 'TWD', 'HKD', 'THB', 'VND', 'SGD', 'AUD', 'CAD', 'KZT', 'GEL', 'TRY', 'UAH'];

function Settings({ s }) {
  const { settings } = s;
  const sy = useSync();
  const fx = useRates(settings.cur);
  const [cashDl, setCashDl] = useState(false);
  const set = p => store.setSettings(p);
  const toggleIn = (key, v) => {
    const list = settings[key] || [];
    set({ [key]: list.includes(v) ? list.filter(x => x !== v) : [...list, v] });
  };
  const n = Object.keys(s.entries).length;

  return html`<div class="page">
    <header class="top"><h1>Settings</h1><${SyncDot} /></header>

    <section class="card pad">
      <h2>Phone ↔ PC sync</h2>
      ${sy.status === 'off' && html`<p class="muted">Sync isn't set up.</p>`}
      ${sy.user ? html`<p>Signed in as <b>${sy.user.email}</b> · ${{ synced: 'all synced ✓', syncing: 'syncing…', error: 'error' }[sy.status] || sy.status}</p>
        <button class="btn ghost" onClick=${signOutUser}>Sign out</button>`
      : sy.status !== 'off' && html`<p class="muted">Sign in with the same Google account on your phone and PC to share one budget. Works offline and catches up later.</p>
        <button class="btn primary" onClick=${signIn}>Sign in with Google</button>`}
      ${sy.error && html`<p class="neg small">${sy.error}</p>`}
    </section>

    <section class="card pad">
      <h2>Money</h2>
      <label class="field">Main currency (totals and budgets)
        <select value=${settings.cur} onChange=${e => set({ cur: e.target.value, curs: [...new Set([e.target.value, ...settings.curs])] })}>
          ${CURRENCIES.map(c => html`<option value=${c[0]}>${c[0]} ${c[1]} · ${c[2]}</option>`)}
        </select></label>
      <label class="field">Monthly budget, all categories (${settings.cur}, 0 = none)
        <input inputmode="decimal" value=${settings.budget || ''} placeholder="0"
          onChange=${e => set({ budget: parseFloat(e.target.value.replace(/[^\d.]/g, '')) || 0 })} /></label>
      <div class="field">Currencies you use
        <div class="chips">${[...new Set([...settings.curs, ...QUICK])].map(c => html`<button class=${'chip' + (settings.curs.includes(c) ? ' on' : '')} onClick=${() => c !== settings.cur && toggleIn('curs', c)}>${c} ${CUR[c]?.[1]}</button>`)}</div>
      </div>
      <p class="muted small">Other currencies are converted to ${settings.cur} for totals with daily rates${fx?.date ? ` (${shortDate(fx.date)})` : ''}. Receipt batches show each currency separately.</p>
    </section>

    <section class="card pad">
      <h2>Categories</h2>
      <${CategoryList} s=${s} />
    </section>

    <section class="card pad">
      <h2>Recurring payments</h2>
      <p class="muted small">Subscriptions and bills that repeat (Discord, Grammarly, rent…) are added automatically on their payment date.</p>
      <button class="btn ghost" onClick=${() => openOverlay('recurring')}>🔁 Manage recurring payments (${Object.keys(s.recurring || {}).length})</button>
    </section>

    <section class="card pad">
      <h2>Receipt scanning</h2>
      <p class="muted small">Receipts are read on your phone for free. Nothing is sent anywhere. Pick the languages your receipts are in (fewer = faster).</p>
      <div class="chips">${OCR_LANGS.map(([k, l]) => html`<button class=${'chip' + (settings.ocr?.includes(k) ? ' on' : '')} onClick=${() => { if (!(settings.ocr?.length === 1 && settings.ocr[0] === k)) toggleIn('ocr', k); }}>${l}</button>`)}</div>
      <label class="switch"><input type="checkbox" checked=${settings.photos} onChange=${e => set({ photos: e.target.checked })} />
        <span>Sync receipt photos to your PC (small, black & white)</span></label>
      <button class="btn ghost" onClick=${() => { warmUp(settings.ocr); toast('Downloading the reader for offline use…'); }}>Download reader for offline use</button>
    </section>

    <section class="card pad">
      <h2>Your data</h2>
      <p class="muted small">${n} expense${n === 1 ? '' : 's'}, ${Object.keys(s.batches).length} receipt batch${Object.keys(s.batches).length === 1 ? '' : 'es'}.</p>
      <div class="row-gap">
        <button class="btn ghost" onClick=${() => exportCsv(s)}>Export CSV (Excel / Sheets)</button>
        <button class="btn ghost" onClick=${() => setCashDl(true)}>💴 Download cash list</button>
      </div>
    </section>
    ${cashDl && html`<${CashDownload} s=${s} month=${monthOf(today())} onClose=${() => setCashDl(false)} />`}
    <p class="muted small center">Budget ${VERSION}</p>

  </div>`;
}

const ICONS = ['🛒', '🍜', '🍱', '☕', '🍺', '🍰', '🚃', '🚕', '✈️', '⛽', '🏠', '💡', '📱', '💻', '🌐', '🎮', '🃏', '🎬', '🎵', '📚',
  '💊', '🏥', '👕', '👟', '💇', '🧴', '🎁', '🐶', '👶', '🏋️', '⚽', '🎓', '💼', '🛠️', '🚗', '🏦', '💳', '🧾', '🔁', '📦'];
const newCat = settings => ({ id: uid(), name: '', icon: '🏷️', color: COLORS[settings.cats.length % COLORS.length], budget: 0, isNew: true });

// Category picker used when adding an expense or a recurring payment, with a "＋ New" tile at the end.
function CatGrid({ s, value, onPick }) {
  const { settings } = s;
  const [adding, setAdding] = useState(null);
  return html`<div class="cat-grid">
    ${settings.cats.map(c => html`<button type="button" class=${'cat-pick' + (value === c.id ? ' on' : '')} style=${{ '--c': c.color }} onClick=${() => onPick(c.id)}>
      <span class="cat-ico" style=${{ background: c.color + '22', color: c.color }}>${c.icon}</span><span>${c.name}</span>
    </button>`)}
    <button type="button" class="cat-pick add" onClick=${() => setAdding(newCat(settings))}>
      <span class="cat-ico">＋</span><span>New</span>
    </button>
  </div>
  ${adding && html`<${CatEditor} cat=${adding} s=${s} onClose=${() => setAdding(null)} onSaved=${c => onPick(c.id)} />`}`;
}

// Categories with a delete button on each row (Settings, and "Edit categories" on the Add screen).
function CategoryList({ s }) {
  const { settings } = s;
  const [edit, setEdit] = useState(null);
  const [del, setDel] = useState(null);
  const counts = useMemo(() => {
    const m = {};
    for (const e of Object.values(s.entries)) m[e.cat] = (m[e.cat] || 0) + 1;
    return m;
  }, [s.entries]);
  return html`<div class="cat-list">
    ${settings.cats.map(c => html`<div class="cat-line" key=${c.id}>
      <button class="cat-row plain" onClick=${() => setEdit(c)}>
        <span class="cat-ico sm" style=${{ background: c.color + '22', color: c.color }}>${c.icon}</span>
        <span class="cat-name">${c.name}</span>
        <span class="muted small">${c.budget > 0 ? money(c.budget, settings.cur, { round: true }) + '/mo' : ''}</span>
      </button>
      <button class="icon-btn trash" aria-label=${'Delete ' + c.name} disabled=${settings.cats.length < 2} onClick=${() => setDel(c)}>🗑</button>
    </div>`)}
    <button class="btn ghost add-cat" onClick=${() => setEdit(newCat(settings))}>＋ Add category</button>
    <p class="muted small">Tap a category to rename it or change its icon, color or budget.</p>
    ${edit && html`<${CatEditor} cat=${edit} s=${s} onClose=${() => setEdit(null)} />`}
    ${del && html`<${DeleteCat} cat=${del} s=${s} count=${counts[del.id] || 0} onClose=${() => setDel(null)} />`}
  </div>`;
}

// Removes a category; its expenses and recurring payments move to another one. Returns an undo function.
function deleteCategory(s, id, to) {
  const prevCats = s.settings.cats;
  const moved = Object.values(s.entries).filter(e => e.cat === id);
  const rules = Object.values(s.recurring || {}).filter(r => r.cat === id);
  store.setSettings({ cats: prevCats.filter(c => c.id !== id) });
  if (moved.length) store.putEntries(moved.map(e => ({ ...e, cat: to })));
  for (const r of rules) store.putRecurring({ ...r, cat: to });
  return () => {
    store.setSettings({ cats: prevCats });
    if (moved.length) store.putEntries(moved);
    for (const r of rules) store.putRecurring(r);
  };
}

function DeleteCat({ cat, s, count, onClose, onDeleted }) {
  const others = s.settings.cats.filter(c => c.id !== cat.id);
  const rules = Object.values(s.recurring || {}).filter(r => r.cat === cat.id).length;
  const [to, setTo] = useState((others.find(c => c.id === 'other') || others[0])?.id);
  const go = () => {
    const undo = deleteCategory(s, cat.id, to);
    toast(`Deleted ${cat.name}`, { label: 'Undo', fn: undo });
    onDeleted?.();
    onClose();
  };
  return html`<${Modal} title=${`Delete ${cat.icon} ${cat.name}?`} onClose=${onClose}>
    <div class="form">
      ${count + rules > 0
        ? html`<label>Move its ${count} expense${count === 1 ? '' : 's'}${rules ? ` and ${rules} recurring payment${rules === 1 ? '' : 's'}` : ''} to
            <select value=${to} onChange=${e => setTo(e.target.value)}>
              ${others.map(c => html`<option value=${c.id}>${c.icon} ${c.name}</option>`)}
            </select></label>`
        : html`<p class="muted">Nothing uses this category yet.</p>`}
      <button class="btn danger-solid wide" onClick=${go}>Delete category</button>
      <button class="btn ghost wide" onClick=${onClose}>Cancel</button>
    </div>
  </${Modal}>`;
}

function CatEditor({ cat, s, onClose, onSaved }) {
  const { settings } = s;
  const [c, setC] = useState({ ...cat });
  const [del, setDel] = useState(false);
  const idx = settings.cats.findIndex(x => x.id === cat.id);
  const count = Object.values(s.entries).filter(e => e.cat === cat.id).length;
  const save = () => {
    const { isNew, ...clean } = c;
    clean.name = clean.name.trim() || 'Category';
    clean.icon = [...(clean.icon || '🏷️')].slice(0, 2).join('') || '🏷️';
    const cats = isNew ? [...settings.cats, clean] : settings.cats.map(x => (x.id === c.id ? clean : x));
    store.setSettings({ cats });
    if (isNew) toast(`Added ${clean.icon} ${clean.name}`);
    onSaved?.(clean);
    onClose();
  };
  const move = d => {
    const cats = [...settings.cats];
    const [x] = cats.splice(idx, 1);
    cats.splice(Math.max(0, Math.min(cats.length, idx + d)), 0, x);
    store.setSettings({ cats });
  };
  return html`<${Modal} title=${cat.isNew ? 'New category' : 'Edit category'} onClose=${onClose}>
    <form class="form" onSubmit=${e => { e.preventDefault(); save(); }}>
      <label>Name<input value=${c.name} placeholder="e.g. Subscriptions" autoFocus=${!!cat.isNew} onInput=${e => setC({ ...c, name: e.target.value })} /></label>
      <div class="field-label">Icon <span class="muted">· tap one, or type any emoji</span></div>
      <div class="icon-pick">
        ${ICONS.map(i => html`<button type="button" class=${'icon-opt' + (c.icon === i ? ' on' : '')} onClick=${() => setC({ ...c, icon: i })}>${i}</button>`)}
        <input class="emoji-in" aria-label="Type an emoji" value=${ICONS.includes(c.icon) ? '' : c.icon} placeholder="✍️" onInput=${e => e.target.value && setC({ ...c, icon: e.target.value })} />
      </div>
      <div class="swatches">${COLORS.map(col => html`<button type="button" aria-label=${'Color ' + col} class=${'swatch' + (c.color === col ? ' on' : '')} style=${{ background: col }} onClick=${() => setC({ ...c, color: col })}></button>`)}</div>
      <label>Monthly budget (${settings.cur}, optional)<input inputmode="decimal" value=${c.budget || ''} placeholder="No budget"
        onInput=${e => setC({ ...c, budget: parseFloat(e.target.value.replace(/[^\d.]/g, '')) || 0 })} /></label>
      <button class="btn primary wide" type="submit">${cat.isNew ? 'Add category' : 'Save'}</button>
      ${!cat.isNew && html`<div class="row-gap">
        <button type="button" class="btn ghost" disabled=${idx === 0} onClick=${() => move(-1)}>↑ Up</button>
        <button type="button" class="btn ghost" disabled=${idx === settings.cats.length - 1} onClick=${() => move(1)}>↓ Down</button>
        <button type="button" class="btn danger ghost" disabled=${settings.cats.length < 2} onClick=${() => setDel(true)}>🗑 Delete</button>
      </div>`}
    </form>
    ${del && html`<${DeleteCat} cat=${cat} s=${s} count=${count} onClose=${() => setDel(false)} onDeleted=${onClose} />`}
  </${Modal}>`;
}

// Download a list of cash payments (when, what, how much, receipt status) as PDF or Excel.
function CashDownload({ s, month, onClose }) {
  const t = today();
  const thisM = monthOf(t), lastM = shiftMonth(thisM, -1);
  const [period, setPeriod] = useState(month === thisM ? 'this' : month === lastM ? 'last' : 'month');
  const [from, setFrom] = useState(month + '-01');
  const [to, setTo] = useState(endOfMonth(month + '-01'));
  const [onlyPending, setOnlyPending] = useState(false);
  const [fmt, setFmt] = useState('pdf');
  const [busy, setBusy] = useState(false);
  const range = {
    this: [thisM + '-01', endOfMonth(thisM + '-01')],
    last: [lastM + '-01', endOfMonth(lastM + '-01')],
    month: [month + '-01', endOfMonth(month + '-01')],
    custom: [from, to],
    all: [null, null],
  }[period];
  const rows = cashRows(s, { from: range[0], to: range[1], onlyPending });
  const periods = [['this', 'This month'], ['last', 'Last month'], ...(month !== thisM && month !== lastM ? [['month', monthLabel(month)]] : []), ['custom', 'Choose dates'], ['all', 'All']];
  const label = period === 'this' || period === 'last' || period === 'month' ? monthLabel(monthOf(range[0])) : periodText(range[0], range[1]);
  const name = 'cash-' + (period === 'all' ? 'all' : period === 'custom' ? `${range[0]}_${range[1]}` : monthOf(range[0])) + (onlyPending ? '-to-hand-in' : '') + (fmt === 'pdf' ? '.pdf' : '.csv');
  const make = () => (fmt === 'pdf' ? cashPdf(rows, { period: label + (onlyPending ? ' · receipts to hand in' : '') }) : Promise.resolve(cashCsv(rows)));
  const run = async share => {
    setBusy(true);
    try {
      const blob = await make();
      if (share && await shareFile(blob, name)) toast('Shared ' + name);
      else { saveFile(blob, name); toast('⬇ Saved ' + name); }
      onClose();
    } catch (e) { toast("Couldn't make the file: " + (e.message || e)); }
    finally { setBusy(false); }
  };
  return html`<${Modal} title="💴 Download cash list" onClose=${onClose}>
    <div class="form cash-dl">
      <div class="field-label">Period</div>
      <div class="chips">${periods.map(([k, l]) => html`<button type="button" class=${'chip' + (period === k ? ' on' : '')} onClick=${() => setPeriod(k)}>${l}</button>`)}</div>
      ${period === 'custom' && html`<div class="two">
        <label>From<input type="date" value=${from} onInput=${e => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value=${to} onInput=${e => setTo(e.target.value)} /></label>
      </div>`}
      <label class="switch"><input type="checkbox" checked=${onlyPending} onChange=${e => setOnlyPending(e.target.checked)} />
        <span>Only receipts still to hand in</span></label>
      <div class="field-label">File</div>
      <div class="seg">
        <button type="button" class=${fmt === 'pdf' ? 'on' : ''} onClick=${() => setFmt('pdf')}>📄 PDF</button>
        <button type="button" class=${fmt === 'csv' ? 'on' : ''} onClick=${() => setFmt('csv')}>📊 Excel (CSV)</button>
      </div>
      <div class="dl-preview">
        <b>${rows.length} cash payment${rows.length === 1 ? '' : 's'}${rows.length ? ` · ${moneyMix(sumByCur(rows))}` : ''}</b>
        ${rows.slice(0, 3).map(r => html`<span>${shortDate(r.date)} · ${r.what} · ${money(r.amount, r.cur)}</span>`)}
        ${rows.length > 3 && html`<span class="muted">+ ${rows.length - 3} more</span>`}
        ${!rows.length && html`<span class="muted">No cash payments in this period.</span>`}
      </div>
      <button class="btn primary wide" disabled=${busy || !rows.length} onClick=${() => run(false)}>${busy ? 'Making the file…' : `⬇ Download ${fmt === 'pdf' ? 'PDF' : 'CSV'}`}</button>
      ${canShareFiles() && html`<button class="btn ghost wide" disabled=${busy || !rows.length} onClick=${() => run(true)}>Share… (email, LINE, Drive)</button>`}
    </div>
  </${Modal}>`;
}

function exportCsv(s) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Category', 'Amount', 'Currency', 'Paid with', 'Note', 'Receipt', 'Batch', 'Batch date', 'Invoice']];
  for (const e of Object.values(s.entries).sort((a, b) => a.date.localeCompare(b.date))) {
    const b = e.batch && s.batches[e.batch];
    rows.push([e.date, catOf(s.settings, e.cat).name, e.amount, e.cur, isCash(e) ? 'Cash' : 'Card', e.note,
      { pending: 'To hand in', collected: 'Handed in' }[e.rc] || '', b?.name || '', b?.date || '',
      { todo: 'To download', done: 'Downloaded' }[e.inv] || '']);
  }
  const blob = new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `budget-${today()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- Recurring payments ----------
// Adds payments that came due (on start, when the app comes back to the screen, and when data changes).
function useRecurring() {
  useEffect(() => {
    let t = null;
    const run = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        if (sync.status === 'starting') return; // wait for sign-in state
        if (store.remote && !store.recReady && Date.now() - (store.remoteSince || 0) < 8000) { t = setTimeout(run, 1500); return; }
        const added = addDue(store, today());
        if (added.length === 1) toast(`🔁 Added ${added[0].note} ${money(added[0].amount, added[0].cur)} (${shortDate(added[0].date)})`);
        else if (added.length > 1) toast(`🔁 Added ${added.length} recurring payments`);
      }, 400);
    };
    run();
    const offStore = store.on(run), offSync = sync.on(run);
    const onVis = () => document.visibilityState === 'visible' && run();
    document.addEventListener('visibilitychange', onVis);
    return () => { offStore(); offSync(); document.removeEventListener('visibilitychange', onVis); clearTimeout(t); };
  }, []);
}

function RecurringPage({ s, onClose }) {
  const { settings } = s;
  const base = settings.cur;
  const fx = useRates(base);
  const [edit, setEdit] = useState(null);
  const rules = Object.values(s.recurring || {}).map(r => ({ r, next: nextDate(r) }))
    .sort((a, b) => (b.r.active ? 1 : 0) - (a.r.active ? 1 : 0) || a.next.localeCompare(b.next));
  const active = rules.filter(x => x.r.active);
  const cost = monthlyCost(active.map(x => x.r), base, fx), monthly = cost.total;
  const defaultCat = (settings.cats.find(c => c.id === 'bills') || settings.cats[0])?.id;

  return html`<div class="editor">
    <header class="top">
      <button class="icon-btn" aria-label="Close" onClick=${onClose}>✕</button>
      <h1>Recurring payments</h1>
      <span class="spacer"></span>
    </header>
    ${rules.length > 0 && html`<section class="hero">
      <div class="hero-label">Every month</div>
      <div class="hero-total">${money(monthly, base, { round: true })}</div>
      ${cost.extra && html`<div class="hero-sub">${cost.extra.slice(3)} more (converts when online)</div>`}
      <div class="hero-sub">${active.length} active · ${money(monthly * 12, base, { round: true })} a year · added automatically on each payment date</div>
    </section>`}
    ${rules.length === 0 && html`<div class="empty"><div class="empty-ico">🔁</div>
      <p>No recurring payments yet.</p>
      <p class="muted">Add Discord, Grammarly, rent or any bill that repeats. It's added to your spending by itself on every payment date.</p></div>`}
    ${rules.map(({ r, next }) => {
      const c = catOf(settings, r.cat);
      return html`<button class=${'entry' + (r.active ? '' : ' paused')} key=${r.id} onClick=${() => setEdit(r)}>
        <span class="cat-ico" style=${{ background: c.color + '22', color: c.color }}>${c.icon}</span>
        <span class="entry-main">
          <span class="entry-title">${r.name}</span>
          <span class="entry-sub">${ruleWhen(r)} · ${r.active ? 'next ' + shortDate(next) : 'paused'}</span>
        </span>
        <span class="amt">${money(r.amount, r.cur)}</span>
      </button>`;
    })}
    <div class="save-bar"><button class="btn primary wide" onClick=${() => setEdit({ isNew: true, name: '', amount: '', cur: base, cat: defaultCat, every: 'month', n: 1, start: today(), active: true })}>＋ Add recurring payment</button></div>
    ${edit && html`<${RuleEditor} rule=${edit} s=${s} onClose=${() => setEdit(null)} />`}
  </div>`;
}

function LastDayToggle({ on, onChange }) {
  return html`<label class=${'switch lastday' + (on ? ' on' : '')}>
    <input type="checkbox" checked=${on} onChange=${e => onChange(e.target.checked)} />
    <span><b>Last day of the month</b><small>Moves with the month: 31 Jan, 28 Feb, 31 Mar, 30 Apr…</small></span>
  </label>`;
}

function RuleEditor({ rule, s, onClose }) {
  const { settings } = s;
  const isNew = !!rule.isNew;
  const [name, setName] = useState(rule.name);
  const [amount, setAmount] = useState(rule.amount === '' ? '' : String(rule.amount));
  const [cur, setCur] = useState(rule.cur);
  const [cat, setCat] = useState(rule.cat);
  const [plan, setPlan] = useState(planKey(rule.every, rule.n));
  const firstNext = isNew ? rule.start : nextDate(rule);
  const [date, setDate] = useState(firstNext);
  const [active, setActive] = useState(rule.active);
  const [needInv, setNeedInv] = useState(!!rule.inv);
  const [eomPick, setEomPick] = useState(isNew ? null : !!rule.eom);
  const [tried, setTried] = useState(false);
  const num = parseFloat(String(amount).replace(/[^\d.,]/g, '').replace(',', '.'));
  const valid = num > 0 && cat && name.trim();
  const monthly = PLAN[plan].every === 'month', eom = monthly && (eomPick ?? isLastDay(date));
  const curOptions = [...new Set([...settings.curs, settings.cur, cur])];
  const yesterday = isoDateOffset(today(), -1);

  function save() {
    setTried(true);
    if (!valid) return;
    const { every, n } = PLAN[plan];
    const r = { ...rule, name: name.trim(), amount: roundAmount(num, cur), cur, cat, every, n, eom, active, inv: needInv };
    delete r.isNew;
    if (isNew) Object.assign(r, { id: uid(), start: date, last: null, created: Date.now() });
    else {
      // New schedule: payments continue from the chosen next date.
      if (date !== firstNext || plan !== planKey(rule.every, rule.n) || eom !== !!rule.eom) Object.assign(r, { start: date, last: isoDateOffset(date, -1) });
      // Resuming after a pause doesn't add the payments that were skipped.
      if (active && !rule.active && (!r.last || r.last < yesterday)) r.last = r.start <= yesterday ? yesterday : r.last;
    }
    store.putRecurring(r);
    toast(isNew ? `🔁 ${r.name} added · ${PLAN[plan].label.toLowerCase()}` : 'Saved');
    onClose();
  }

  return html`<${Modal} title=${isNew ? 'New recurring payment' : 'Edit recurring payment'} onClose=${onClose}>
    <div class="form">
      <label>Name<input value=${name} placeholder="e.g. Discord Nitro" onInput=${e => setName(e.target.value)} /></label>
      <div class="amount-box sm">
        <select class="cur-select" value=${cur} onChange=${e => setCur(e.target.value)} aria-label="Currency">
          ${curOptions.map(c => html`<option value=${c}>${c} ${CUR[c]?.[1] || ''}</option>`)}
          <option disabled>──────</option>
          ${CURRENCIES.filter(c => !curOptions.includes(c[0])).map(c => html`<option value=${c[0]}>${c[0]} ${c[1]} · ${c[2]}</option>`)}
        </select>
        <input class="amount-input" inputmode="decimal" placeholder="0" value=${amount} onInput=${e => setAmount(e.target.value)} aria-label="Amount" />
      </div>
      <div class="chips plan">
        ${PLANS.map(([e, n, l]) => html`<button type="button" class=${'chip' + (plan === planKey(e, n) ? ' on' : '')} onClick=${() => setPlan(planKey(e, n))}>${l}</button>`)}
      </div>
      <label>${isNew ? 'First payment' : 'Next payment'}<input type="date" value=${date} onInput=${e => setDate(e.target.value || today())} /></label>
      ${monthly && html`<${LastDayToggle} on=${eom} date=${date} onChange=${on => { setEomPick(on); if (on) setDate(endOfMonth(date)); }} />`}
      ${isNew && date < today() && html`<p class="muted small">Payments from this date up to today are added now.</p>`}
      <div class=${'section-label' + (tried && !cat ? ' neg' : '')}>Category</div>
      <${CatGrid} s=${s} value=${cat} onPick=${setCat} />
      <label class="switch"><input type="checkbox" checked=${needInv} onChange=${e => setNeedInv(e.target.checked)} />
        <span>📄 Needs an invoice each time <small class="muted">(each payment waits in Invoices until ticked)</small></span></label>
      ${!isNew && html`<label class="switch"><input type="checkbox" checked=${active} onChange=${e => setActive(e.target.checked)} />
        <span>Active (turn off to pause or stop it)</span></label>`}
      ${tried && !valid && html`<p class="neg small">${!name.trim() ? 'Give it a name' : !(num > 0) ? 'Type the amount' : 'Pick a category'}</p>`}
      <button class="btn primary wide" onClick=${save}>${isNew ? 'Add' : 'Save'}</button>
      ${!isNew && html`<${Confirm} label="Delete" confirmLabel="Delete? Payments already added stay"
        onConfirm=${() => { store.delRecurring(rule.id); toast(`Deleted ${rule.name}`); onClose(); }} />`}
    </div>
  </${Modal}>`;
}
// Monthly cost of active rules in the main currency; amounts without an exchange rate yet are listed apart.
function monthlyCost(rules, base, fx) {
  let total = 0;
  const unconverted = {};
  for (const r of rules) {
    const m = r.amount * perMonth(r), v = convert(m, r.cur, base, fx);
    if (v === null) unconverted[r.cur] = (unconverted[r.cur] || 0) + m; else total += v;
  }
  return { total, extra: Object.keys(unconverted).length ? ' + ' + moneyMix(unconverted) : '' };
}
const isoDateOffset = (iso, days) => { const d = parseISO(iso); d.setDate(d.getDate() + days); return isoDateStr(d); };

// ---------- App ----------
function App() {
  const s = useStore();
  const route = useRoute();
  const [tab, setTab] = useState(TABS.includes(route) ? route : 'home');
  const [month, setMonth] = useState(monthOf(today()));
  const [file, setFile] = useState(null);
  const fileRef = useRef();
  const isTab = TABS.includes(route);
  const overlay = !isTab && isOverlay(route) ? route : null;
  useRecurring();

  useEffect(() => {
    if (isTab) { setTab(route); pushedOverlay = false; }
    else if (!overlay) location.replace('#home');
  }, [route]);
  useEffect(() => { scrollTo(0, 0); }, [overlay]);

  const startScan = () => {
    fileRef.current.value = '';
    fileRef.current.click();
    warmUp(s.settings.ocr?.length ? s.settings.ocr : ['jpn', 'eng']);
  };
  const onFile = e => { const f = e.target.files[0]; if (f) { setFile(f); openOverlay('add'); } };
  const onEdit = id => openOverlay('edit/' + id);

  return html`
    <input type="file" accept="image/*" capture="environment" ref=${fileRef} onChange=${onFile} hidden />
    <main class=${overlay ? 'hidden' : ''}>
      ${tab === 'home' && html`<${Home} s=${s} month=${month} setMonth=${setMonth} onEdit=${onEdit} />`}
      ${tab === 'receipts' && html`<${Receipts} s=${s} onEdit=${onEdit} />`}
      ${tab === 'settings' && html`<${Settings} s=${s} />`}
    </main>
    ${!overlay && tab !== 'settings' && html`<div class="fab">
      <button class="btn scan big" onClick=${startScan}>📷 Scan</button>
      <button class="btn primary big" onClick=${() => openOverlay('add')}>＋ Add</button>
    </div>`}
    ${!overlay && html`<nav class="tabs">
      ${[['home', '🏠', 'Budget'], ['receipts', '🧾', 'Receipts'], ['settings', '⚙️', 'Settings']].map(([k, i, l]) => html`
        <a href=${'#' + k} class=${tab === k ? 'on' : ''}><span>${i}</span>${l}${k === 'receipts' && pendingCount(s) + invoiceCount(s) > 0 ? html`<b class="dot">${pendingCount(s) + invoiceCount(s)}</b>` : ''}</a>`)}
    </nav>`}
    ${overlay === 'recurring' && html`<${RecurringPage} s=${s} onClose=${() => closeOverlay(tab)} />`}
    ${overlay && overlay !== 'recurring' && html`<${Editor} key=${overlay} route=${overlay} file=${file} s=${s} onDone=${() => { setFile(null); closeOverlay(tab); }} />`}
    <${Toast} />
  `;
}
const pendingCount = s => Object.values(s.entries).filter(e => e.rc === 'pending').length;

render(html`<${App} />`, document.getElementById('app'));
initSync();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
