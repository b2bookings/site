// Rep earnings portal: password login, then a cash stack of what the rep has earned.
// Each rep has their own key file (earnings/keys/<id>.json) and their own encrypted data; the
// password a rep types unlocks only their own key, so a rep never sees anyone else's numbers.
import { b64, unb64, unlockKey, decryptData, openWithPassword } from '/portal/crypto.js';

const REFRESH_MS = 5 * 60 * 1000;
const STORE = 'b2-earnings';
const DATA_URLS = (id, kind = '') => [
  `https://raw.githubusercontent.com/b2bookings/site/portal-data/earnings/${id}${kind}.enc.json`,
  `/earnings/data/${id}${kind}.enc.json`,
];
const $ = s => document.querySelector(s);
const store = {
  get() { try { return JSON.parse(sessionStorage.getItem(STORE) || localStorage.getItem(STORE)); } catch { return null; } },
  set(v, remember) { try { const s = JSON.stringify(v); sessionStorage.setItem(STORE, s); if (remember) localStorage.setItem(STORE, s); } catch {} },
  clear() { try { sessionStorage.removeItem(STORE); localStorage.removeItem(STORE); } catch {} },
};
function el(tag, attrs, kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) { if (k === 'text') e.textContent = attrs[k]; else if (k === 'cls') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); }
  (kids || []).forEach(c => c && e.appendChild(c));
  return e;
}
async function fetchJson(url) { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }

let session = null, D = null, timer = null, shownBills = 0;

async function fetchEnvelope(kind) {
  let last;
  for (const url of DATA_URLS(session.id, kind)) { try { return await fetchJson(url); } catch (e) { last = e; } }
  throw last;
}
async function loadData() {
  const env = await fetchEnvelope('');
  // Payments already made through Gusto: [{ date: check date, amount }]. Optional.
  const payEnv = await fetchEnvelope('.payments').catch(() => null);
  D = await decryptData(unb64(session.key), env);
  D.payments = payEnv ? await decryptData(unb64(session.key), payEnv) : [];
  D.terms = { perHeldMeeting: 100, qualifiedRates: [{ from: '2026-12-08', rate: 40 }], firstPayday: '2026-12-04', periodDays: 14, lagDays: 5, paydayMoves: { '2027-01-01': '2026-12-31' }, ...D.terms };
  D.meetingsHeld = D.meetingsHeld || [];
  render();
}
function showGate(msg) {
  $('#gate').hidden = false; $('#report').hidden = true; $('#signout').hidden = true; $('#repPick').hidden = true;
  $('#err').textContent = msg || ''; $('#pw').value = ''; $('#pw').focus();
}
async function showReport() {
  $('#gate').hidden = true; $('#report').hidden = false; $('#signout').hidden = false;
  renderPicker();
  await loadData();
  clearInterval(timer);
  timer = setInterval(() => loadData().catch(() => { $('#updated').textContent += ' · could not check for updates'; }), REFRESH_MS);
}

$('#gateForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#gateForm button'); btn.disabled = true; $('#err').textContent = '';
  try {
    session = null;
    const ids = await fetchJson('/earnings/reps.json');
    const pw = $('#pw').value;
    // Try the password against each rep's key; only the right one unlocks.
    for (const id of ids) {
      const keys = await fetchJson(`/earnings/keys/${id}.json`);
      try { session = { id, key: b64(await unlockKey(keys, pw)) }; break; } catch {}
    }
    // The owner's password opens the admin vault: every rep's key, with a switcher between them.
    if (!session) {
      try {
        const vault = await openWithPassword(await fetchJson('/earnings/keys/admin.json'), pw);
        session = { id: vault.reps[0].id, key: vault.reps[0].key, admin: vault.reps };
      } catch {}
    }
    if (!session) { $('#err').textContent = 'That password did not work. Check it and try again.'; return; }
    store.set(session, $('#remember').checked);
    shownBills = 0;
    await showReport();
  } catch { showGate('Could not load your earnings. Check your connection and try again.'); }
  finally { btn.disabled = false; }
});
$('#signout').addEventListener('click', () => { store.clear(); session = null; D = null; clearInterval(timer); showGate(); });

// Admin only: switch between reps' pay sheets.
function renderPicker() {
  const sel = $('#repPick');
  if (!session.admin) { sel.hidden = true; return; }
  sel.textContent = '';
  session.admin.forEach(r => sel.appendChild(Object.assign(el('option', { value: r.id, text: r.name }), { selected: r.id === session.id })));
  sel.hidden = false;
}
$('#repPick').addEventListener('change', async e => {
  const r = session.admin.find(x => x.id === e.target.value); if (!r) return;
  let remembered = false; try { remembered = !!localStorage.getItem(STORE); } catch {}
  session = { ...session, id: r.id, key: r.key };
  store.set(session, remembered);
  shownBills = 0; $('#stack').textContent = ''; $('#stack').dataset.per = ''; $('#total').dataset.v = 0;
  await loadData().catch(() => { $('#updated').textContent = 'Could not load this pay sheet.'; });
});

// ---- numbers
const money = (n, cents) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
const hrs = m => (m / 60).toFixed(1) + ' h';
function weekStart(ds) { const d = new Date(ds + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); }
function todayLocal() { return new Intl.DateTimeFormat('en-CA', { timeZone: D.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function dayLabel(ds, opts) { return new Date(ds + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...opts }); }
function ago(iso) { const m = Math.round((Date.now() - new Date(iso)) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const h = Math.round(m / 60); return h < 48 ? h + ' hr ago' : Math.round(h / 24) + ' days ago'; }

// Qualified-conversation rate on a given day: the latest qualifiedRates step on or before it, else perQualified.
const qRate = ds => (D.terms.qualifiedRates || []).filter(r => r.from <= ds).reduce((v, r) => r.rate, D.terms.perQualified);
const qNow = () => qRate(todayLocal());

// Every earning as a dated line item. Dial time before terms.hourlyFrom is tracked but pays $0.
function items() {
  const t = D.terms, out = [];
  D.qualified.forEach(c => out.push({ date: c.time.slice(0, 10), kind: 'q', amount: qRate(c.time.slice(0, 10)) }));
  D.sessions.forEach(x => out.push({ date: x.date, kind: 'h', minutes: x.minutes, paid: x.date >= t.hourlyFrom, amount: x.date >= t.hourlyFrom ? x.minutes / 60 * t.perHour : 0 }));
  (D.meetingsHeld || []).forEach(m => out.push({ date: m.date, kind: 'm', amount: t.perHeldMeeting }));
  return out;
}
// Paycheck k is paid on firstPayday + k*periodDays and covers work through lagDays before payday.
const addDays = (ds, n) => { const d = new Date(ds + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);
// Scheduled payday; a holiday can move the deposit date (terms.paydayMoves) without moving the period.
const scheduled = k => addDays(D.terms.firstPayday, k * D.terms.periodDays);
const payday = k => (D.terms.paydayMoves || {})[scheduled(k)] || scheduled(k);
const periodEnd = k => addDays(scheduled(k), -D.terms.lagDays);
const checkFor = ds => { const over = daysBetween(periodEnd(0), ds); return over <= 0 ? 0 : Math.ceil(over / D.terms.periodDays); };
const nextCheck = () => { const today = todayLocal(); let k = 0; while (payday(k) < today) k++; return k; };
function sum(list) {
  const r = { q: 0, qPay: 0, paidMin: 0, allMin: 0, hPay: 0, m: 0, mPay: 0, total: 0 };
  list.forEach(i => {
    if (i.kind === 'q') { r.q++; r.qPay += i.amount; }
    if (i.kind === 'h') { r.allMin += i.minutes; if (i.paid) { r.paidMin += i.minutes; r.hPay += i.amount; } }
    if (i.kind === 'm') { r.m++; r.mPay += i.amount; }
    r.total += i.amount;
  });
  r.hPay = Math.round(r.hPay * 100) / 100; r.total = Math.round(r.total * 100) / 100;
  return r;
}
const cash = n => money(n, n % 1 !== 0);
const short = ds => dayLabel(ds, { month: 'short', day: 'numeric' });
const longDay = ds => dayLabel(ds, { weekday: 'short', month: 'short', day: 'numeric' });

// Payments before the first scheduled payday were advances and come off the first paycheck.
const advances = () => D.payments.filter(p => p.date < D.terms.firstPayday);
const paidOn = k => D.payments.filter(p => p.date === payday(k));
const sumPay = list => Math.round(list.reduce((a, p) => a + Number(p.amount), 0) * 100) / 100;
const net = (all, k) => Math.max(0, Math.round((sum(all.filter(i => checkFor(i.date) === k)).total - (k === 0 ? sumPay(advances()) : 0)) * 100) / 100);

// ---- render
function render() {
  const t = D.terms, all = items(), k = nextCheck();
  const tot = sum(all), check = { total: net(all, k) }, building = { total: net(all, k + 1) }, adv = sumPay(advances());
  const isToday = payday(k) === todayLocal();
  document.title = D.rep + ' · Earnings · B2 Bookings';
  $('#hello').textContent = session.admin ? `${D.rep}'s next paycheck` : `${D.rep}, your next paycheck`;
  $('#paydate').textContent = (isToday ? 'Payday today · ' : 'Arrives ') + longDay(payday(k));
  $('#covers').textContent = k === 0 ? `For everything you've earned through ${longDay(periodEnd(0))}${adv ? `, minus ${cash(adv)} already paid` : ''}` : `For ${short(addDays(periodEnd(k - 1), 1))} – ${short(periodEnd(k))}`;
  $('#updated').textContent = 'Updated ' + ago(D.updatedAt);
  $('#chipB').textContent = cash(building.total); $('#chipBlabel').textContent = `Building for ${short(payday(k + 1))}`;
  $('#chipA').textContent = cash(tot.total);
  $('#chipP').textContent = cash(sumPay(D.payments));
  countUp($('#total'), check.total);
  renderStack(check.total);
  $('#cQ').textContent = money(tot.qPay); $('#cQhow').textContent = `${tot.q} qualified conversation${tot.q === 1 ? '' : 's'} × ${money(qNow())}${(t.qualifiedRates || []).length ? ` (${money(t.perQualified)} before ${short(t.qualifiedRates[t.qualifiedRates.length - 1].from)})` : ''}`;
  $('#cH').textContent = money(tot.hPay, true); $('#cHhow').textContent = `${hrs(tot.paidMin)} of dial time since ${short(t.hourlyFrom)} × ${money(t.perHour)}/h`;
  $('#cM').textContent = money(tot.mPay); $('#cMhow').textContent = `${tot.m} meeting${tot.m === 1 ? '' : 's'} held × ${money(t.perHeldMeeting)}`;
  $('#dialTotal').textContent = `${hrs(tot.allMin)} total · ${hrs(tot.paidMin)} paid`;
  renderChecks(all, k); renderDial(); renderLog();
}

function renderSchedule(next) {
  const ul = $('#schedule'); ul.textContent = '';
  for (let k = next; k < next + 4; k++) {
    const covers = k === 0 ? `everything through ${longDay(periodEnd(0))}` : `${longDay(addDays(periodEnd(k - 1), 1))} – ${longDay(periodEnd(k))}`;
    const moved = payday(k) !== scheduled(k) ? ` (moved from ${short(scheduled(k))} for the holiday)` : '';
    ul.appendChild(el('li', { cls: k === next ? 'next' : '' }, [el('b', { text: longDay(payday(k)) }), el('span', { text: ' pays ' + covers + moved })]));
  }
}
function renderChecks(all, next) {
  renderSchedule(next);
  const t = $('#checkTable'); t.textContent = '';
  t.appendChild(el('thead', {}, [el('tr', {}, ['Week', 'Conversations', 'Dial time', 'Meetings held', 'Earned'].map((h, i) => el('th', { cls: i ? 'n' : '', text: h })))]));
  const tb = el('tbody'), last = Math.max(next + 1, ...all.map(i => checkFor(i.date)));
  for (let k = last; k >= 0; k--) {
    const inCheck = all.filter(i => checkFor(i.date) === k), s = { total: net(all, k) };
    const status = payday(k) < todayLocal() || paidOn(k).length ? 'Paid' : k === next ? 'Next paycheck' : 'Building';
    tb.appendChild(el('tr', { cls: 'paycheck' + (k === next ? ' next' : '') }, [
      el('td', { colspan: '4' }, [el('span', { cls: 'tag', text: status }), el('span', { cls: 'who', text: ' ' + longDay(payday(k)) }), el('span', { cls: 'small', text: k === 0 ? ` · through ${short(periodEnd(0))}` : ` · ${short(addDays(periodEnd(k - 1), 1))} – ${short(periodEnd(k))}` })]),
      el('td', { cls: 'n money', text: cash(s.total) })]));
    const weeks = [...new Set(inCheck.map(i => weekStart(i.date)))].sort().reverse();
    if (k >= 1) for (const w of [addDays(periodEnd(k), -6), addDays(periodEnd(k), -13)]) if (!weeks.includes(w) && w <= todayLocal()) weeks.push(w);
    weeks.sort().reverse().forEach(w => {
      const ws = sum(inCheck.filter(i => weekStart(i.date) === w));
      tb.appendChild(el('tr', {}, [
        el('td', { cls: 'small', text: 'Week of ' + short(w) }),
        el('td', { cls: 'n', text: ws.q ? `${ws.q} · ${money(ws.qPay)}` : '—' }),
        el('td', { cls: 'n', text: ws.allMin ? (ws.paidMin ? `${hrs(ws.paidMin)} · ${money(ws.hPay, true)}` : `${hrs(ws.allMin)} · unpaid`) : '—' }),
        el('td', { cls: 'n', text: ws.m ? `${ws.m} · ${money(ws.mPay)}` : '—' }),
        el('td', { cls: 'n', text: cash(ws.total) })]));
    });
    if (k === 0) advances().slice().sort((x, y) => y.date.localeCompare(x.date)).forEach(p => tb.appendChild(el('tr', { cls: 'adv' }, [
      el('td', { colspan: '4', cls: 'small', text: `Already paid ${short(p.date)} (Gusto)` }), el('td', { cls: 'n', text: '−' + cash(Number(p.amount)) })])));
  }
  t.appendChild(tb);
}

function countUp(node, to) {
  const from = Number(node.dataset.v || 0); node.dataset.v = to;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || from === to) { node.textContent = money(to, to % 1 !== 0); return; }
  const t0 = performance.now(), dur = 1400;
  const step = now => { const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3); node.textContent = money(from + (to - from) * e, p === 1 && to % 1 !== 0); if (p < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

// One bill per $30 until the stack gets tall, then bigger bills so it still fits.
function renderStack(total) {
  const stack = $('#stack');
  const per = [30, 100, 500, 1000, 5000].find(v => total / v <= 90) || 10000;
  const n = Math.floor(total / per);
  if (stack.dataset.per !== String(per)) { stack.textContent = ''; shownBills = 0; stack.dataset.per = per; }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (let i = shownBills; i < n; i++) {
    const b = el('div', { cls: 'bill' + ((i + 1) % 10 === 0 ? ' strap' : '') + (shownBills ? ' new' : '') });
    if (!reduce) b.style.animationDelay = Math.min(2.2, (i - shownBills) * 0.045) + 's';
    stack.appendChild(b);
  }
  while (stack.children.length > n) stack.lastChild.remove();
  shownBills = n;
  $('#stackcap').textContent = n ? `${n} bill${n === 1 ? '' : 's'} · each one is ${money(per)}` : total > 0 ? `${cash(total)} on the way · a full bill is ${money(per)}` : `Every ${money(per)} you earn adds a bill to this stack`;
}

const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs, txt) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (txt != null) e.textContent = txt; return e; }
// Earnings by day, stacked: dial-time pay (bottom) and qualified-conversation pay (top).
function renderDial() {
  const host = $('#dialChart'); host.textContent = '';
  const t = D.terms, byDay = {};
  const day = d => byDay[d] = byDay[d] || { min: 0, dials: 0, q: 0 };
  D.sessions.forEach(x => { const r = day(x.date); r.min += x.minutes; r.dials += x.dials; });
  D.qualified.forEach(c => { const r = day(c.time.slice(0, 10)); r.q++; r.qPay = (r.qPay || 0) + qRate(c.time.slice(0, 10)); });
  const days = Object.keys(byDay).sort();
  if (!days.length) { host.appendChild(el('div', { cls: 'empty', text: 'Nothing earned yet.' })); return; }
  days.forEach(d => { const r = byDay[d]; r.hPay = d >= t.hourlyFrom ? r.min / 60 * t.perHour : 0; r.qPay = r.qPay || 0; });
  const W = Math.max(320, host.clientWidth || 900), H = 240, l = 48, r = 8, t0 = 22, b = 40;
  const max = Math.max(30, ...days.map(d => byDay[d].hPay + byDay[d].qPay));
  const band = (W - l - r) / days.length, bw = Math.max(4, Math.min(34, band * 0.7));
  const y = v => t0 + (H - t0 - b) * (1 - v / max);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Earnings by day from dial time and qualified conversations' });
  [0, max / 2, max].forEach(v => { svg.appendChild(s('line', { x1: l, x2: W - r, y1: y(v), y2: y(v), stroke: 'var(--rule-40)' })); svg.appendChild(s('text', { x: l - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--rule-gray)' }, money(Math.round(v)))); });
  const tip = host.querySelector('.tip') || host.appendChild(Object.assign(el('div', { cls: 'tip' }), { hidden: true }));
  const every = Math.ceil(days.length / Math.max(1, Math.floor((W - l) / 56)));
  days.forEach((d, i) => {
    const rd = byDay[d], x = l + i * band + (band - bw) / 2, top = rd.hPay + rd.qPay;
    const g = s('g', { class: 'daybar' });
    // Invisible full-height target so thin bars are still easy to hover or tap.
    g.appendChild(s('rect', { x: l + i * band, y: t0, width: band, height: H - t0 - b, fill: 'transparent' }));
    if (rd.hPay > 0) g.appendChild(s('rect', { x, y: y(rd.hPay), width: bw, height: Math.max(1, y(0) - y(rd.hPay)), fill: 'var(--cash)' }));
    if (rd.qPay > 0) g.appendChild(s('rect', { x, y: y(top), width: bw, height: Math.max(1, y(rd.hPay) - y(top)), fill: 'var(--gold)' }));
    if (top === 0 && rd.min > 0) g.appendChild(s('rect', { x, y: y(0) - 2, width: bw, height: 2, fill: 'var(--rule-gray)', 'fill-opacity': 0.5 }));
    const show = () => {
      const parts = [`${dayLabel(d, { weekday: 'short', month: 'short', day: 'numeric' })}: ${money(top, top % 1 !== 0)}`];
      if (rd.min) parts.push(`dial ${hrs(rd.min)}${d >= t.hourlyFrom ? ' = ' + money(rd.hPay, true) : ' (not paid yet)'}`);
      if (rd.q) parts.push(`${rd.q} conversation${rd.q === 1 ? '' : 's'} = ${money(rd.qPay)}`);
      tip.textContent = parts.join(' · '); tip.hidden = false;
      const cw = host.clientWidth, half = tip.offsetWidth / 2, cx = (x + bw / 2) / W * cw;
      tip.style.left = Math.min(cw - half, Math.max(half, cx)) + 'px'; tip.style.top = (y(top) / H * host.clientHeight) + 'px';
    };
    g.addEventListener('mouseenter', show); g.addEventListener('mouseleave', () => tip.hidden = true); g.addEventListener('click', show);
    svg.appendChild(g);
    if (i % every === 0) svg.appendChild(s('text', { x: x + bw / 2, y: H - b + 16, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--rule-gray)' }, dayLabel(d, { month: 'short', day: 'numeric' })));
  });
  host.appendChild(svg);
}

function renderLog() {
  const t = $('#logTable'); t.textContent = '';
  const list = D.qualified.map(c => ({ ...c, amt: qRate(c.time.slice(0, 10)) }))
    .concat((D.meetingsHeld || []).map(m => ({ time: m.date + 'T12:00', prospect: m.prospect, title: 'Meeting held', company: m.company, amt: D.terms.perHeldMeeting, held: true })))
    .sort((a, b) => b.time.localeCompare(a.time));
  $('#logTitle').textContent = `Conversations and meetings (${list.length})`;
  t.appendChild(el('thead', {}, [el('tr', {}, ['Date (ET)', 'Prospect', 'Company', 'Earned'].map((h, i) => el('th', { cls: i === 3 ? 'n' : '', text: h })))]));
  const tb = el('tbody');
  if (!list.length) tb.appendChild(el('tr', {}, [el('td', { colspan: '4', cls: 'empty', text: 'No qualified conversations yet. The first one is worth ' + money(qNow()) + '.' })]));
  list.forEach(c => {
    const d = new Date(c.time + ':00Z');
    const when = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) + (c.held ? '' : ' · ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }));
    tb.appendChild(el('tr', {}, [el('td', { cls: 'small', text: when }), el('td', {}, [el('div', { cls: 'who', text: c.prospect }), el('div', { cls: 'small', text: c.title || '' })]), el('td', { text: c.company }), el('td', { cls: 'n money', text: '+' + money(c.amt) })]));
  });
  t.appendChild(tb);
  $('#terms').textContent = `How pay is counted: ${money(qNow())} for every qualified conversation (you delivered the full pitch and the prospect answered, yes or no)${(D.terms.qualifiedRates || []).length ? `; ${money(D.terms.perQualified)} each for conversations before ${dayLabel(D.terms.qualifiedRates[D.terms.qualifiedRates.length - 1].from, { month: 'long', day: 'numeric' })}` : ''}. ${money(D.terms.perHeldMeeting)} for every meeting you booked that is held. ${money(D.terms.perHour)} per hour of dial time from ${dayLabel(D.terms.hourlyFrom, { month: 'long', day: 'numeric' })} on. Paychecks go out every other Friday and cover the two weeks ending the Sunday before. Dial time runs from the first call to the end of the last call in a session; a ${D.terms.sessionGapMinutes}+ minute break starts a new session. Times are Eastern. Numbers refresh every couple of hours during the business day.`;
}

let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => D && renderDial(), 150); });
setInterval(() => { if (D) $('#updated').textContent = 'Updated ' + ago(D.updatedAt); }, 60000);

session = store.get();
if (session && session.id && session.key) showReport().catch(() => { store.clear(); session = null; showGate(); });
else { session = null; showGate(); }
