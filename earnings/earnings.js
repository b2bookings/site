// Rep earnings portal: password login, then a cash stack of what the rep has earned.
// Each rep has their own key file (earnings/keys/<id>.json) and their own encrypted data; the
// password a rep types unlocks only their own key, so a rep never sees anyone else's numbers.
import { b64, unb64, unlockKey, decryptData } from '/portal/crypto.js';

const REFRESH_MS = 5 * 60 * 1000;
const STORE = 'b2-earnings';
const DATA_URLS = id => [
  `https://raw.githubusercontent.com/b2bookings/site/portal-data/earnings/${id}.enc.json`,
  `/earnings/data/${id}.enc.json`,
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

async function loadData() {
  let env, last;
  for (const url of DATA_URLS(session.id)) { try { env = await fetchJson(url); break; } catch (e) { last = e; } }
  if (!env) throw last;
  D = await decryptData(unb64(session.key), env);
  render();
}
function showGate(msg) {
  $('#gate').hidden = false; $('#report').hidden = true; $('#signout').hidden = true;
  $('#err').textContent = msg || ''; $('#pw').value = ''; $('#pw').focus();
}
async function showReport() {
  $('#gate').hidden = true; $('#report').hidden = false; $('#signout').hidden = false;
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
    if (!session) { $('#err').textContent = 'That password did not work. Check it and try again.'; return; }
    store.set(session, $('#remember').checked);
    shownBills = 0;
    await showReport();
  } catch { showGate('Could not load your earnings. Check your connection and try again.'); }
  finally { btn.disabled = false; }
});
$('#signout').addEventListener('click', () => { store.clear(); session = null; D = null; clearInterval(timer); showGate(); });

// ---- numbers
const money = (n, cents) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
const hrs = m => (m / 60).toFixed(1) + ' h';
function weekStart(ds) { const d = new Date(ds + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); }
function todayLocal() { return new Intl.DateTimeFormat('en-CA', { timeZone: D.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function dayLabel(ds, opts) { return new Date(ds + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...opts }); }
function ago(iso) { const m = Math.round((Date.now() - new Date(iso)) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const h = Math.round(m / 60); return h < 48 ? h + ' hr ago' : Math.round(h / 24) + ' days ago'; }

function totals(inRange) {
  const t = D.terms;
  const q = D.qualified.filter(c => inRange(c.time.slice(0, 10)));
  const s = D.sessions.filter(x => inRange(x.date));
  const paidMin = s.filter(x => x.date >= t.hourlyFrom).reduce((a, x) => a + x.minutes, 0);
  const allMin = s.reduce((a, x) => a + x.minutes, 0);
  const qPay = q.length * t.perQualified, hPay = Math.round(paidMin / 60 * t.perHour * 100) / 100;
  return { q: q.length, qPay, paidMin, allMin, hPay, total: qPay + hPay };
}

// ---- render
function render() {
  const t = D.terms, all = totals(() => true), wk = weekStart(todayLocal()), week = totals(d => weekStart(d) === wk);
  document.title = D.rep + ' · Earnings · B2 Bookings';
  $('#hello').textContent = `${D.rep}, here's what you've made`;
  $('#updated').textContent = 'Updated ' + ago(D.updatedAt);
  $('#chipQ').textContent = money(all.qPay); $('#chipH').textContent = money(all.hPay, true); $('#chipW').textContent = money(week.total, true);
  countUp($('#total'), all.total);
  renderStack(all.total);
  $('#cQ').textContent = money(all.qPay); $('#cQhow').textContent = `${all.q} qualified conversation${all.q === 1 ? '' : 's'} × ${money(t.perQualified)}`;
  $('#cH').textContent = money(all.hPay, true); $('#cHhow').textContent = `${hrs(all.paidMin)} of dial time since ${dayLabel(t.hourlyFrom, { month: 'short', day: 'numeric' })} × ${money(t.perHour)}/h`;
  $('#cW').textContent = money(week.total, true); $('#cWhow').textContent = `${week.q} qualified · ${hrs(week.paidMin)} paid dial time, week of ${dayLabel(wk, { month: 'short', day: 'numeric' })}`;
  $('#dialTotal').textContent = `${hrs(all.allMin)} total · ${hrs(all.paidMin)} paid`;
  renderDial(); renderLog();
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
  $('#stackcap').textContent = n ? `${n} bill${n === 1 ? '' : 's'} · each one is ${money(per)}` : `Your first ${money(per)} bill lands with your first qualified conversation`;
}

const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs, txt) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (txt != null) e.textContent = txt; return e; }
function renderDial() {
  const host = $('#dialChart'); host.textContent = '';
  const byDay = {};
  D.sessions.forEach(x => { byDay[x.date] = byDay[x.date] || { min: 0, dials: 0, n: 0 }; byDay[x.date].min += x.minutes; byDay[x.date].dials += x.dials; byDay[x.date].n++; });
  const days = Object.keys(byDay).sort();
  if (!days.length) { host.appendChild(el('div', { cls: 'empty', text: 'No dial time yet.' })); return; }
  const W = Math.max(320, host.clientWidth || 900), H = 220, l = 40, r = 8, t0 = 22, b = 40;
  const max = Math.max(1, ...days.map(d => byDay[d].min / 60));
  const band = (W - l - r) / days.length, bw = Math.max(4, Math.min(34, band * 0.7));
  const y = v => t0 + (H - t0 - b) * (1 - v / max);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Dial time by day' });
  [0, max / 2, max].forEach(v => { svg.appendChild(s('line', { x1: l, x2: W - r, y1: y(v), y2: y(v), stroke: 'var(--rule-40)' })); svg.appendChild(s('text', { x: l - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--rule-gray)' }, v.toFixed(1) + 'h')); });
  const tip = host.querySelector('.tip') || host.appendChild(Object.assign(el('div', { cls: 'tip' }), { hidden: true }));
  const every = Math.ceil(days.length / Math.max(1, Math.floor((W - l) / 56)));
  days.forEach((d, i) => {
    const v = byDay[d].min / 60, x = l + i * band + (band - bw) / 2, paid = d >= D.terms.hourlyFrom;
    const rect = s('rect', { x, y: y(v), width: bw, height: Math.max(1, y(0) - y(v)), rx: 2, fill: paid ? 'var(--cash)' : 'var(--rule-gray)', 'fill-opacity': paid ? 1 : 0.45 });
    const show = () => { tip.textContent = `${dayLabel(d, { weekday: 'short', month: 'short', day: 'numeric' })}: ${hrs(byDay[d].min)} · ${byDay[d].dials} dials${paid ? ' · ' + money(v * D.terms.perHour, true) : ' · not paid'}`; tip.style.left = (x + bw / 2) / W * 100 + '%'; tip.style.top = (y(v) / H * host.clientHeight) + 'px'; tip.hidden = false; };
    rect.addEventListener('mouseenter', show); rect.addEventListener('mouseleave', () => tip.hidden = true); rect.addEventListener('click', show);
    svg.appendChild(rect);
    if (i % every === 0) svg.appendChild(s('text', { x: x + bw / 2, y: H - b + 16, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--rule-gray)' }, dayLabel(d, { month: 'short', day: 'numeric' })));
  });
  host.appendChild(svg);
}

function renderLog() {
  const t = $('#logTable'); t.textContent = '';
  const list = D.qualified.slice().sort((a, b) => b.time.localeCompare(a.time));
  $('#logTitle').textContent = `Qualified conversations (${list.length})`;
  t.appendChild(el('thead', {}, [el('tr', {}, ['Date (ET)', 'Prospect', 'Company', 'Earned'].map((h, i) => el('th', { cls: i === 3 ? 'n' : '', text: h })))]));
  const tb = el('tbody');
  if (!list.length) tb.appendChild(el('tr', {}, [el('td', { colspan: '4', cls: 'empty', text: 'No qualified conversations yet. The first one is worth ' + money(D.terms.perQualified) + '.' })]));
  list.forEach(c => {
    const d = new Date(c.time + ':00Z');
    const when = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' · ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
    tb.appendChild(el('tr', {}, [el('td', { cls: 'small', text: when }), el('td', {}, [el('div', { cls: 'who', text: c.prospect }), el('div', { cls: 'small', text: c.title || '' })]), el('td', { text: c.company }), el('td', { cls: 'n money', text: '+' + money(D.terms.perQualified) })]));
  });
  t.appendChild(tb);
  $('#terms').textContent = `How pay is counted: ${money(D.terms.perQualified)} for every qualified conversation (you delivered the full pitch and the prospect answered, yes or no). ${money(D.terms.perHour)} per hour of dial time from ${dayLabel(D.terms.hourlyFrom, { month: 'long', day: 'numeric' })} on. Dial time runs from the first call to the end of the last call in a session; a ${D.terms.sessionGapMinutes}+ minute break starts a new session. Times are Eastern. Numbers refresh every couple of hours during the business day.`;
}

let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => D && renderDial(), 150); });
setInterval(() => { if (D) $('#updated').textContent = 'Updated ' + ago(D.updatedAt); }, 60000);

session = store.get();
if (session && session.id && session.key) showReport().catch(() => { store.clear(); session = null; showGate(); });
else { session = null; showGate(); }
