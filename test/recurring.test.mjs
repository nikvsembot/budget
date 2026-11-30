import { occurrence, dueDates, nextDate, addDue, perMonth, ruleLabel, isLastDay, endOfMonth } from '../js/recurring.js';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };

const m31 = { id: 'a', every: 'month', start: '2026-01-31', last: null };
eq('31st -> month ends', [0, 1, 2, 3].map(n => occurrence(m31, n)), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
eq('leap year Feb 29 yearly', [0, 1, 4].map(n => occurrence({ every: 'year', start: '2028-02-29' }, n)), ['2028-02-29', '2029-02-28', '2032-02-29']);
eq('weekly across month', [0, 1, 2].map(n => occurrence({ every: 'week', start: '2026-11-25' }, n)), ['2026-11-25', '2026-12-02', '2026-12-09']);
eq('monthly over year end', [0, 1, 2].map(n => occurrence({ every: 'month', start: '2026-11-05' }, n)), ['2026-11-05', '2026-12-05', '2027-01-05']);
const discord = { id: 'd', every: 'month', start: '2026-09-05', last: '2026-09-05' };
eq('due after last up to today', dueDates(discord, '2026-11-30'), ['2026-10-05', '2026-11-05']);
eq('due includes today', dueDates({ ...discord, last: '2026-11-05' }, '2026-12-05'), ['2026-12-05']);
eq('nothing due', dueDates({ ...discord, last: '2026-11-05' }, '2026-11-30'), []);
eq('next date', nextDate({ ...discord, last: '2026-11-05' }), '2026-12-05');
eq('new rule, start in future', dueDates({ id: 'x', every: 'month', start: '2026-12-10', last: null }, '2026-11-30'), []);

eq('every 6 months from 31 Aug', [0, 1, 2].map(n => occurrence({ every: 'month', n: 6, start: '2026-08-31' }, n)), ['2026-08-31', '2027-02-28', '2027-08-31']);
eq('every 3 months', [0, 1, 4].map(n => occurrence({ every: 'month', n: 3, start: '2026-11-15' }, n)), ['2026-11-15', '2027-02-15', '2027-11-15']);
eq('6-month due dates', dueDates({ every: 'month', n: 6, start: '2025-12-01', last: '2025-12-01' }, '2026-11-30'), ['2026-06-01']);
eq('labels and monthly cost', [ruleLabel({ every: 'month', n: 6 }), ruleLabel({ every: 'month' }), perMonth({ every: 'month', n: 6 })], ['Every 6 months', 'Monthly', 1 / 6]);
eq('last day of month from 30 Nov', [0, 1, 2, 3, 4].map(n => occurrence({ every: 'month', eom: true, start: '2026-11-30' }, n)), ['2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);
eq('without it, 30th stays 30th', occurrence({ every: 'month', start: '2026-11-30' }, 1), '2026-12-30');
eq('last day, leap Feb', occurrence({ every: 'month', eom: true, start: '2028-01-31' }, 1), '2028-02-29');
eq('last day every 6 months', [0, 1].map(n => occurrence({ every: 'month', n: 6, eom: true, start: '2026-08-31' }, n)), ['2026-08-31', '2027-02-28']);
eq('last-day helpers', [isLastDay('2026-11-30'), isLastDay('2026-12-30'), endOfMonth('2027-02-10')], [true, false, '2027-02-28']);
// addDue: adds missing payments once, with stable ids, and moves `last`
const store = {
  state: { entries: { 'r-d-2026-10-05': { id: 'r-d-2026-10-05', amount: 999 } }, recurring: { d: { ...discord, name: 'Discord', amount: 1200, cur: 'JPY', cat: 'fun', active: true }, p: { id: 'p', every: 'month', start: '2026-01-01', last: null, active: false } } },
  putEntries(l) { for (const e of l) this.state.entries[e.id] = e; },
  putRecurring(r) { this.state.recurring[r.id] = r; },
};
const added = addDue(store, '2026-11-30');
eq('adds only missing payment (Oct already there, paused rule skipped)', added.map(e => e.id), ['r-d-2026-11-05']);
eq('keeps edited Oct entry', store.state.entries['r-d-2026-10-05'].amount, 999);
eq('moves last', store.state.recurring.d.last, '2026-11-05');
eq('second run adds nothing', addDue(store, '2026-11-30').length, 0);
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(fail ? 1 : 0);
