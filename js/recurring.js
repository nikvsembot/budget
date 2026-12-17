// Recurring payments (subscriptions like Discord or Grammarly).
// A rule: {id, name, amount, cur, cat, every: 'week'|'month'|'year', n: months between payments (monthly rules),
//          eom: true = always on the last day of the month (28/29/30/31), start: 'YYYY-MM-DD', last: date|null, active, created}
// `last` is the newest payment date already added. Payments are added on their due date with the id
// "r-<rule>-<date>", so the phone and the PC can both add them without making duplicates.
import { isoDate, parseISO } from './util.js';

// Repeat choices offered in the app: [every, n, label]
export const PLANS = [['week', 1, 'Weekly'], ['month', 1, 'Monthly'], ['month', 3, 'Every 3 months'], ['month', 6, 'Every 6 months'], ['year', 1, 'Yearly']];
export const planKey = (every, n = 1) => every + (every === 'month' && n > 1 ? n : '');
export const PLAN = Object.fromEntries(PLANS.map(([every, n, label]) => [planKey(every, n), { every, n, label }]));
export const ruleLabel = r => PLAN[planKey(r.every, r.n)]?.label || (r.every === 'month' ? `Every ${r.n} months` : r.every);
export const perMonth = r => (r.every === 'week' ? 52 / 12 : r.every === 'year' ? 1 / 12 : 1 / (r.n || 1));

const dim = (y, m) => new Date(y, m + 1, 0).getDate(); // days in month (m is 0-based)

// n-th payment date of a rule (n = 0 is the first payment).
export function occurrence(r, n) {
  const s = parseISO(r.start);
  if (r.every === 'week') return isoDate(new Date(s.getFullYear(), s.getMonth(), s.getDate() + 7 * n));
  const months = r.every === 'year' ? 12 * n : n * (r.n || 1);
  const y = s.getFullYear() + Math.floor((s.getMonth() + months) / 12), m = (s.getMonth() + months) % 12;
  const day = r.every === 'month' && r.eom ? dim(y, m) : Math.min(s.getDate(), dim(y, m)); // 31st -> last day of shorter months
  return isoDate(new Date(y, m, day));
}

export const isLastDay = iso => { const d = parseISO(iso); return d.getDate() === dim(d.getFullYear(), d.getMonth()); };
export const endOfMonth = iso => { const d = parseISO(iso); return isoDate(new Date(d.getFullYear(), d.getMonth(), dim(d.getFullYear(), d.getMonth()))); };
export const ruleWhen = r => ruleLabel(r) + (r.every === 'month' && r.eom ? ', last day' : '');

// Payment dates after `last` up to and including `upto`.
export function dueDates(r, upto) {
  const out = [];
  for (let n = 0; n < 2000; n++) {
    const d = occurrence(r, n);
    if (d > upto) break;
    if (!r.last || d > r.last) out.push(d);
  }
  return out;
}

export function nextDate(r) {
  for (let n = 0; n < 2000; n++) {
    const d = occurrence(r, n);
    if (!r.last || d > r.last) return d;
  }
  return null;
}

export const entryId = (r, date) => `r-${r.id}-${date}`;

// Payments of active rules still to come between `from` and `to` (dates), not added yet. Sorted by date.
export function upcoming(state, from, to) {
  const out = [];
  for (const r of Object.values(state.recurring || {})) {
    if (!r.active) continue;
    for (let n = 0; n < 2000; n++) {
      const d = occurrence(r, n);
      if (d > to) break;
      if (d < from || (r.last && d <= r.last) || state.entries[entryId(r, d)]) continue;
      out.push({ r, id: entryId(r, d), date: d, amount: r.amount, cur: r.cur, cat: r.cat });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
export const makeEntry = (r, date) => ({
  id: entryId(r, date), amount: r.amount, cur: r.cur, cat: r.cat, date, note: r.name,
  rc: null, batch: null, photo: false, rec: r.id, created: Date.now(), ...(r.pay === 'cash' ? { pay: 'cash' } : {}),
  ...(r.inv ? { inv: 'todo' } : {}), // rule needs an invoice each time
});

// Adds every payment that has come due. Returns the new entries.
export function addDue(store, upto) {
  const added = [], rules = [];
  for (const r of Object.values(store.state.recurring || {})) {
    if (!r.active) continue;
    const dates = dueDates(r, upto);
    if (!dates.length) continue;
    for (const d of dates) if (!store.state.entries[entryId(r, d)]) added.push(makeEntry(r, d));
    rules.push({ ...r, last: dates[dates.length - 1] });
  }
  if (added.length) store.putEntries(added);
  for (const r of rules) store.putRecurring(r);
  return added;
}
