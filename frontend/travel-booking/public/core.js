// Shared helpers for the customer booking site.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const S = { config: null, cur: null, last: null };
export const app = () => $('#app');

export async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch('api/' + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...opts.headers }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  } catch { const e = new Error('We could not reach the server. Please check your connection and try again.'); e.fields = {}; throw e; }
  let data = null; try { data = await res.json(); } catch { /* no body */ }
  if (!res.ok) { const e = new Error(data?.error || 'Something went wrong. Please try again.'); e.fields = data?.fields || {}; e.status = res.status; throw e; }
  return data;
}

const num = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 });
/** Formats an amount held in the base currency. With another display currency selected it shows an approximate conversion. */
export function money(n) {
  const base = S.config.currency, c = S.cur;
  if (c && c.code !== base.code) return '≈ ' + esc(c.symbol) + num(Math.round(n * c.rate * 100) / 100);
  return esc(base.symbol) + num(n);
}
export const baseMoney = n => esc(S.config.currency.symbol) + num(n);
export const curNote = () => S.cur && S.cur.code !== S.config.currency.code ? `<p class="fine muted">Converted amounts are approximate. Quotations are issued in ${esc(S.config.currency.code)}.</p>` : '';

const pad = n => String(n).padStart(2, '0');
export const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const today = () => iso(new Date());
export const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); };
export const dayDiff = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
// A plain date (2026-12-14) is shown as that calendar day. A timestamp (when something happened) is shown as the
// day it was for the person reading, not the day in UTC, which is hours behind Sri Lanka.
export const fmtDate = (s, opts) => s ? new Date(String(s).length > 10 ? s : s + 'T00:00:00').toLocaleDateString('en-GB', opts || { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const fmtDay = s => fmtDate(s, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
export const plural = (n, w, p) => `${n} ${n === 1 ? w : p || w + 's'}`;
export const size = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''));
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const bg = url => url ? ` style="background-image:url('${esc(encodeURI(url).replace(/'/g, "%27"))}')"` : '';

export function toast(msg) {
  $$('.toast').forEach(t => t.remove());
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 4200);
}

/** Shows a server or validation error: a message at the top of the form and a note under each named field. */
export function showErrors(root, err) {
  clearErrors(root);
  const slot = $('.alert-slot', root);
  if (slot) { slot.innerHTML = `<div class="alert" role="alert">${esc(err.message)}</div>`; }
  else toast(err.message);
  let first = null;
  for (const [k, msg] of Object.entries(err.fields || {})) {
    const f = $(`[data-f="${k}"]`, root); if (!f) continue;
    f.classList.add('bad'); f.insertAdjacentHTML('beforeend', `<span class="err">${esc(msg)}</span>`); first ||= f;
  }
  (first || slot)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  first?.querySelector('input,select,textarea')?.focus({ preventScroll: true });
}
export function clearErrors(root) {
  $$('.alert-slot', root).forEach(s => { s.innerHTML = ''; }); $$('.err', root).forEach(e => e.remove()); $$('.bad', root).forEach(e => e.classList.remove('bad'));
}
export const fail = (message, fields = {}) => Object.assign(new Error(message), { fields });

export function field({ label, name, type = 'text', value = '', hint = '', attrs = '', optional = false }) {
  const lab = `<span>${esc(label)}${optional ? ' <em>(optional)</em>' : ''}</span>`;
  const ctl = type === 'textarea' ? `<textarea name="${name}" ${attrs}>${esc(value)}</textarea>` : `<input type="${type}" name="${name}" value="${esc(value)}" ${attrs}>`;
  return `<label class="field" data-f="${name}">${lab}${ctl}${hint ? `<span class="fine muted">${esc(hint)}</span>` : ''}</label>`;
}
export function stepper(name, value, min, max, label) {
  return `<div class="field" data-f="${name}"><span>${esc(label)}</span><div class="stepper" role="group" aria-label="${esc(label)}">
    <button type="button" data-step="${name}" data-d="-1" aria-label="Fewer" ${value <= min ? 'disabled' : ''}>−</button><output>${value}</output>
    <button type="button" data-step="${name}" data-d="1" aria-label="More" ${value >= max ? 'disabled' : ''}>+</button></div></div>`;
}
export function option({ name, value, on, title, desc = '', price = '', multi = false, off = false, extra = '', cls = '' }) {
  return `<label class="opt ${multi ? 'sq' : ''} ${on ? 'on' : ''} ${off ? 'off' : ''} ${cls}"><input type="${multi ? 'checkbox' : 'radio'}" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}>
    <span class="mark"></span>${extra}<span><span class="t">${esc(title)}</span>${desc ? `<span class="d">${esc(desc)}</span>` : ''}</span>${price ? `<span class="p">${price}</span>` : ''}</label>`;
}
export function stepsNav(labels, current, reached) {
  return `<ol class="steps" aria-label="Booking progress">${labels.map((l, i) => `<li class="${i === current ? 'on' : i < current || i <= reached ? 'done' : ''}">
    <button type="button" data-goto="${i}" ${i > reached ? 'disabled' : ''} ${i === current ? 'aria-current="step"' : ''}><b>${i < current ? '✓' : i + 1}</b><span>${esc(l)}</span></button></li>`).join('')}</ol>`;
}
export function customerFields(c) {
  return `<div class="grid2">
    ${field({ label: 'Full name', name: 'name', value: c.name, attrs: 'autocomplete="name" maxlength="120" required' })}
    ${field({ label: 'Email address', name: 'email', type: 'email', value: c.email, attrs: 'autocomplete="email" maxlength="160" required', hint: 'We send your quotation here. You also use it to open your booking.' })}
    ${field({ label: 'Phone or WhatsApp', name: 'phone', type: 'tel', value: c.phone, attrs: 'autocomplete="tel" maxlength="40"', optional: true })}
    ${field({ label: 'Country', name: 'country', value: c.country, attrs: 'autocomplete="country-name" maxlength="80"', optional: true })}
  </div>`;
}
export function checkCustomer(c) {
  if (!c.name?.trim()) throw fail('Please enter your name.', { name: 'Required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email || '')) throw fail('Please enter a valid email address.', { email: 'Enter a valid email address.' });
}

export function priceLines(q, { title = 'Estimated total', note = '' } = {}) {
  if (!q) return '<p class="muted fine">Your price appears here as you make your choices.</p>';
  return `<div class="lines">${q.items.map(it => `<div class="line"><span>${esc(it.description)}<small>${it.qty} × ${money(it.unit_price)}${it.unit_label ? ' ' + esc(it.unit_label) : ''}</small></span><b>${money(it.amount)}</b></div>`).join('')}
    ${q.unpriced?.length ? `<div class="line"><span>${q.unpriced.map(esc).join(', ')}<small>Priced in your quotation</small></span><b class="muted">Quoted</b></div>` : ''}</div>
    <div class="total"><span>${esc(title)}</span><b>${money(q.total)}</b></div>${curNote()}${note ? `<p class="fine muted" style="margin-top:.5rem">${esc(note)}</p>` : ''}`;
}

const CAR = '<path d="M6 26h52M10 26l4-9c1-2 3-3 5-3h18c3 0 5 1 7 3l6 6 5 1c2 0 3 2 3 4v2M4 29v-3" /><circle cx="18" cy="29" r="4.5"/><circle cx="46" cy="29" r="4.5"/><path d="M22.500 29h19M17 22h24M29 14v8"/>';
const VAN = '<path d="M4 29V12c0-2 1-3 3-3h34c3 0 5 1 7 4l5 8 5 2c1 0 2 1 2 3v4M4 29h8M24 29h18M54 29h6"/><circle cx="18" cy="29" r="4.5"/><circle cx="48" cy="29" r="4.5"/><path d="M9 14h10v7H9zM23 14h10v7H23zM37 14h6l4 7H37z"/>';
export const vehicleArt = v => v.image_url ? `<img src="${esc(v.image_url)}" alt="">` : `<svg viewBox="0 0 64 38" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${v.capacity_max > 3 ? VAN : CAR}</svg>`;
export const capacity = v => v.capacity_min && v.capacity_min !== v.capacity_max && v.capacity_min > 1 ? `${v.capacity_min}–${v.capacity_max} passengers` : `Up to ${plural(v.capacity_max, 'passenger')}`;

export function setTitle(t) { document.title = `${t} · ${S.config?.company_name || 'Travel booking'}`; }
export const loading = () => { app().innerHTML = '<div class="spin" role="status" aria-label="Loading"></div>'; };
export function errorPage(e) {
  app().innerHTML = `<div class="wrap page-head"><h1>We hit a problem</h1><p>${esc(e.message || 'Please try again.')}</p><p style="margin-top:1rem"><a class="btn primary" href="#/">Back to booking home</a></p></div>`;
}
/** Simple cache so moving between pages does not refetch the catalogue every time. */
const cache = new Map();
export const cached = (path, ttl = 60000) => { const c = cache.get(path); if (c && Date.now() - c.t < ttl) return c.p; const p = api(path); cache.set(path, { t: Date.now(), p }); p.catch(() => cache.delete(path)); return p; };
/** Keeps an open page in step with the admin dashboard. The server keeps a version of everything customers see
 *  (packages, prices, guides, vehicles, settings); when it moves, the saved copies are dropped and onChange runs. */
export function watchContent(onChange, every = 12000) {
  let seen = null, busy = false;
  const check = async () => {
    if (busy || document.hidden) return; busy = true;
    try { const { v } = await api('sync'); const moved = seen !== null && v !== seen; seen = v; if (moved) { cache.clear(); await onChange(); } } catch { /* offline: try again next time */ }
    busy = false;
  };
  setInterval(check, every); document.addEventListener('visibilitychange', check); window.addEventListener('focus', check); check();
}
export const store = { get: k => { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } }, del: k => { try { sessionStorage.removeItem(k); } catch { /* ignore */ } } };
