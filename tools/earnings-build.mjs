#!/usr/bin/env node
// Build one rep's earnings data for the /earnings portal (plain JSON, encrypt before committing).
//
// Usage:
//   node tools/earnings-build.mjs --name Cliff --calls calls.json --hoplite data.json --out earnings.json
//
// --calls    JSON array of the rep's Nooks dialer calls: [{ "time": ISO, "duration": seconds }, ...]
// --hoplite  the Hoplite portal data.json; its conversations with rep === --name and qualified === true
//            are the rep's qualified conversations
// --held     earnings/held.json: meetings marked as held, [{ "rep": <portal id>, "date": "YYYY-MM-DD",
//            "ref": <first 10 hex of sha256(lowercased company)> }]. No names, because the repo is public;
//            the company is looked up in the Hoplite data's meetingsBooked. Needs --id.
//
// Pay terms: $30 per qualified conversation (always), $30 per hour of dial time for sessions on or
// after --hourly-from, $100 per held meeting. A dial session runs from its first call to the end of
// its last call; a gap of --gap-min minutes or more between one call ending and the next starting
// begins a new session. Paychecks go out every --period-days days from --first-payday and cover
// work through --lag-days before payday (a Friday payday with a 5-day lag pays through Sunday).
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';

const { values: a } = parseArgs({ options: {
  name: { type: 'string' }, id: { type: 'string' }, held: { type: 'string' }, calls: { type: 'string' }, hoplite: { type: 'string' }, out: { type: 'string' },
  'rate-qualified': { type: 'string', default: '30' }, 'rate-qualified-new': { type: 'string', default: '40' }, 'rate-qualified-from': { type: 'string', default: '2026-12-08' }, 'rate-hour': { type: 'string', default: '30' },
  'hourly-from': { type: 'string', default: '2026-11-27' }, 'gap-min': { type: 'string', default: '20' },
  'rate-held': { type: 'string', default: '100' }, 'first-payday': { type: 'string', default: '2026-12-04' },
  'period-days': { type: 'string', default: '14' }, 'lag-days': { type: 'string', default: '5' },
  tz: { type: 'string', default: 'America/Indianapolis' },
} });
if (!a.name || !a.calls || !a.out) {
  console.error('Usage: node tools/earnings-build.mjs --name <rep> --calls <calls.json> [--hoplite <data.json>] --out <earnings.json>');
  process.exit(1);
}

const parts = new Intl.DateTimeFormat('en-CA', { timeZone: a.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const local = ms => { const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` }; };

// Dial sessions
const gap = Number(a['gap-min']) * 60000;
const calls = JSON.parse(readFileSync(a.calls, 'utf8'))
  .map(c => ({ start: Date.parse(c.time), end: Date.parse(c.time) + (c.duration || 0) * 1000 }))
  .filter(c => !Number.isNaN(c.start))
  .sort((x, y) => x.start - y.start);
const raw = [];
for (const c of calls) {
  const s = raw[raw.length - 1];
  if (s && c.start - s.end < gap) { s.end = Math.max(s.end, c.end); s.dials++; }
  else raw.push({ start: c.start, end: c.end, dials: 1 });
}
const sessions = raw.map(s => {
  const st = local(s.start);
  return { date: st.date, start: st.hm, end: local(s.end).hm, minutes: Math.round((s.end - s.start) / 600) / 100, dials: s.dials };
});

// Qualified conversations
let qualified = [], meetingsHeld = [];
if (a.hoplite) {
  const d = JSON.parse(readFileSync(a.hoplite, 'utf8'));
  if (a.held && a.id) {
    const ref = c => createHash('sha256').update(String(c).trim().toLowerCase()).digest('hex').slice(0, 10);
    const booked = d.meetingsBooked || [];
    meetingsHeld = JSON.parse(readFileSync(a.held, 'utf8'))
      .filter(h => h.rep === a.id)
      .map(h => { const m = booked.find(b => ref(b.company) === h.ref); return { date: h.date, prospect: m ? m.prospect : '', company: m ? m.company : 'Meeting held' }; })
      .sort((x, y) => x.date.localeCompare(y.date));
  }
  qualified = (d.conversations || [])
    .filter(c => c.rep === a.name && c.qualified)
    .map(c => ({ time: c.time, prospect: c.prospect, title: c.title, company: c.company, client: 'Hoplite' }))
    .sort((x, y) => x.time.localeCompare(y.time));
}

const out = {
  rep: a.name,
  updatedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  timezone: a.tz,
  terms: {
    perQualified: Number(a['rate-qualified']),
    // Rate steps by conversation date (Eastern): each applies from its date on.
    qualifiedRates: [{ from: a['rate-qualified-from'], rate: Number(a['rate-qualified-new']) }],
    perHour: Number(a['rate-hour']), perHeldMeeting: Number(a['rate-held']),
    hourlyFrom: a['hourly-from'], sessionGapMinutes: Number(a['gap-min']),
    firstPayday: a['first-payday'], periodDays: Number(a['period-days']), lagDays: Number(a['lag-days']),
    // Holiday moves: scheduled payday -> actual deposit date. The pay period does not change.
    paydayMoves: { '2027-01-01': '2026-12-31' },
  },
  qualified,
  meetingsHeld,
  sessions,
};
writeFileSync(a.out, JSON.stringify(out, null, 1) + '\n');
const paidMin = sessions.filter(s => s.date >= a['hourly-from']).reduce((t, s) => t + s.minutes, 0);
console.log(`${a.name}: ${qualified.length} qualified, ${meetingsHeld.length} meetings held, ${sessions.length} sessions, ${(sessions.reduce((t, s) => t + s.minutes, 0) / 60).toFixed(2)} h total, ${(paidMin / 60).toFixed(2)} h paid`);
