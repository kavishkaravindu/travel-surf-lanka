// Shared helpers for the Travel Admin dashboard: API client, escaping, formatting, forms, modal, event delegation.
export const API = '../api/admin/';
export const state = { me: null };
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class ApiError extends Error { constructor(status, message, fields) { super(message); this.status = status; this.fields = fields || {}; } }
let onUnauth = () => {};
export const setUnauth = fn => { onUnauth = fn; };

export async function api(path, { method = 'GET', body, form } = {}) {
  const o = { method, headers: {}, credentials: 'same-origin' };
  if (method !== 'GET') o.headers['X-Requested-With'] = 'tsl-admin';
  if (form) o.body = form; else if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(API + path, o); } catch { throw new ApiError(0, 'Could not reach the server. Check your connection and try again.'); }
  let data = null;
  try { data = await res.json(); } catch { /* empty or non-JSON body */ }
  if (!res.ok) {
    if (res.status === 401 && path !== 'login') onUnauth();
    throw new ApiError(res.status, data?.error || `Request failed (${res.status}).`, data?.fields);
  }
  return data;
}
export const upload = (path, file) => { const f = new FormData(); f.append('file', file); return api(path, { method: 'POST', form: f }); };

// ----- permissions -----
export const can = (area, level = 'read') => { const p = state.me?.permissions?.[area] || 'none'; return level === 'read' ? p !== 'none' : p === 'write'; };

// ----- formatting -----
export const money = (n, sym) => { const v = Number(n || 0); return (v < 0 ? '-' : '') + (sym ?? state.me?.currency?.symbol ?? '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
// A plain date is shown as that calendar day; a timestamp as the local day it happened (not the UTC day).
export const fmtDate = s => { if (!s) return ''; const stamp = String(s).length > 10, d = new Date(stamp ? s : s + 'T00:00:00Z'); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(stamp ? {} : { timeZone: 'UTC' }) }); };
export const fmtDateTime = s => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
export const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
export const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
export const imgUrl = u => !u ? '' : /^(https?:|data:)/.test(u) ? u : '../' + u.replace(/^\/+/, '');
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const statusBadge = (code, label) => `<span class="badge st-${esc(code)}">${esc(label ?? (state.me?.statuses.find(s => s[0] === code)?.[1] || code))}</span>`;
export const qs = o => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== '' && v != null) p.set(k, v); const s = p.toString(); return s ? '?' + s : ''; };

// ----- toast -----
export function toast(msg, kind = 'ok') {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; t.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  $('#toasts').append(t); setTimeout(() => t.remove(), kind === 'err' ? 7000 : 3500);
}
/** Show an API error and mark the offending inputs inside `scope` when the server named them. */
export function fail(e, scope) {
  toast(e?.message || 'Something went wrong.', 'err');
  if (!(e instanceof ApiError)) console.error(e);
  if (scope && e?.fields) for (const [k, m] of Object.entries(e.fields)) {
    const el = scope.querySelector(`[name="${CSS.escape(k)}"]`); if (!el) continue;
    el.classList.add('invalid'); el.setAttribute('aria-invalid', 'true');
    const lab = el.closest('.f'); if (lab && !lab.querySelector('.ferr')) { const s = document.createElement('span'); s.className = 'ferr'; s.textContent = m; lab.append(s); }
  }
}
export function clearErrors(scope) { $$('.invalid', scope).forEach(e => { e.classList.remove('invalid'); e.removeAttribute('aria-invalid'); }); $$('.ferr', scope).forEach(e => e.remove()); }

// ----- forms -----
// field: { k, label, type: text|email|password|number|money|date|textarea|lines|select|check|coord, options: [[value,label]], help, req, num, wide, step, min, max, ph }
export function field(f, v) {
  const id = 'f_' + f.k + '_' + Math.random().toString(36).slice(2, 7), req = f.req ? ' required' : '', dis = f.disabled ? ' disabled' : '';
  const help = f.help ? `<span class="help">${esc(f.help)}</span>` : '';
  const wrap = inner => `<label class="f${f.wide ? ' wide' : ''}" for="${id}"><span class="fl">${esc(f.label)}${f.req ? ' <i>*</i>' : ''}</span>${inner}${help}</label>`;
  if (f.type === 'check') return `<label class="f chk${f.wide ? ' wide' : ''}" for="${id}"><input type="checkbox" id="${id}" name="${esc(f.k)}"${v ? ' checked' : ''}${dis}><span>${esc(f.label)}</span>${help}</label>`;
  if (f.type === 'select') return wrap(`<select id="${id}" name="${esc(f.k)}"${req}${dis}>${f.options.map(([val, lab]) => `<option value="${esc(val)}"${String(v ?? '') === String(val) ? ' selected' : ''}>${esc(lab)}</option>`).join('')}</select>`);
  if (f.type === 'textarea' || f.type === 'lines') return wrap(`<textarea id="${id}" name="${esc(f.k)}" rows="${f.rows || (f.type === 'lines' ? 5 : 3)}"${req}${dis} placeholder="${esc(f.ph || (f.type === 'lines' ? 'One per line' : ''))}">${esc(f.type === 'lines' ? (Array.isArray(v) ? v.join('\n') : '') : v ?? '')}</textarea>`);
  const num = ['number', 'money', 'coord'].includes(f.type);
  const attrs = num ? ` type="number" step="${f.step || (f.type === 'money' ? '0.01' : f.type === 'coord' ? 'any' : '1')}"${f.min != null ? ` min="${f.min}"` : f.type === 'money' ? ' min="0"' : ''}${f.max != null ? ` max="${f.max}"` : ''} inputmode="decimal"` : ` type="${f.type || 'text'}"`;
  return wrap(`<input id="${id}" name="${esc(f.k)}"${attrs} value="${esc(v ?? '')}"${req}${dis}${f.ph ? ` placeholder="${esc(f.ph)}"` : ''}${f.type === 'password' ? ' autocomplete="new-password"' : ''}>`);
}
export const fields = (defs, values = {}) => defs.map(f => field(f, values[f.k] ?? f.def)).join('');
export function readFields(scope, defs) {
  const out = {};
  for (const f of defs) {
    const el = scope.querySelector(`[name="${CSS.escape(f.k)}"]`); if (!el || f.disabled) continue;
    if (f.type === 'check') out[f.k] = el.checked ? 1 : 0;
    else if (f.type === 'lines') out[f.k] = el.value.split('\n').map(s => s.trim()).filter(Boolean);
    else if (f.type === 'coord') out[f.k] = el.value === '' ? null : Number(el.value);
    else if (f.type === 'number' || f.type === 'money' || f.num) { if (el.value !== '') out[f.k] = Number(el.value); else if (f.nullable) out[f.k] = null; }
    else out[f.k] = el.value;
  }
  return out;
}

// ----- view + event delegation (CSP forbids inline handlers) -----
let viewH = {}, modalH = {};
export function setView(html, handlers = {}) { viewH = handlers; $('#main').innerHTML = html; }
export function setHandlers(handlers) { viewH = handlers; }
const handler = name => modalH[name] || viewH[name];
const run = (fn, el, e) => { if (!fn) return; Promise.resolve().then(() => fn(el, e)).catch(err => fail(err, el.closest('form') || el.closest('.modal-box') || $('#main'))); };

export function initEvents() {
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
    if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
    run(handler(el.dataset.act), el, e);
  });
  document.addEventListener('submit', e => {
    const form = e.target.closest('form[data-form]'); if (!form) return;
    e.preventDefault(); clearErrors(form);
    const fn = handler('submit:' + form.dataset.form), btn = form.querySelector('[type=submit]');
    if (!fn) return;
    if (btn) btn.disabled = true;
    Promise.resolve().then(() => fn(form, e)).catch(err => fail(err, form)).finally(() => { if (btn) btn.disabled = false; });
  });
  for (const ev of ['input', 'change']) document.addEventListener(ev, e => {
    const el = e.target.closest('[data-on]'); if (el) run(handler(ev + ':' + el.dataset.on), e.target, e);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });
}

export function openModal(title, html, handlers = {}, { wide = false } = {}) {
  modalH = { ...handlers, 'modal-close': closeModal };
  const m = $('#modal'); m.hidden = false;
  m.innerHTML = `<div class="modal-box${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="icon" data-act="modal-close" aria-label="Close">&times;</button></div><div class="modal-body">${html}</div></div>`;
  (m.querySelector('input:not([type=hidden]),select,textarea') || m.querySelector('button'))?.focus();
}
export function closeModal() { modalH = {}; const m = $('#modal'); m.hidden = true; m.innerHTML = ''; }
export function confirmBox(title, message, label = 'Delete') {
  return new Promise(resolve => openModal(title, `<p>${esc(message)}</p><div class="actions end"><button type="button" class="btn ghost" data-act="no">Cancel</button><button type="button" class="btn danger" data-act="yes">${esc(label)}</button></div>`,
    { yes: () => { closeModal(); resolve(true); }, no: () => { closeModal(); resolve(false); }, 'modal-close': () => { closeModal(); resolve(false); } }));
}

// ----- small render helpers -----
export const pageHead = (title, sub = '', actions = '') => `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p class="muted">${sub}</p>` : ''}</div><div class="actions">${actions}</div></div>`;
export const empty = msg => `<div class="empty">${esc(msg)}</div>`;
export const loading = () => { $('#main').innerHTML = '<div class="empty">Loading…</div>'; };
export function table(cols, rows, { emptyMsg = 'Nothing here yet.' } = {}) {
  if (!rows.length) return empty(emptyMsg);
  return `<div class="table-wrap"><table><thead><tr>${cols.map(c => `<th${c.n ? ' class="n"' : ''}>${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${cols.map(c => `<td${c.n ? ' class="n"' : ''}>${c.r(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
export const go = hash => { if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash; };
