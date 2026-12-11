// Tour planner calendar: a horizontal timeline (room-rack style). One row per tour package or resource, one block per
// booking across its dates. It reads the same bookings as the Bookings page and changes them only through the booking
// API: the status endpoint and the reschedule endpoint.
import { api, esc, can, money, fmtDate, today, toast, setView, openModal, closeModal, $, state } from './core.js';

const HOLDING = ['confirmed', 'payment_pending', 'partially_paid', 'fully_paid'];
// Calendar states. "In progress" and "Completed" come from the dates of a confirmed booking; nothing extra is stored.
const STATES = [['pending', 'Pending'], ['confirmed', 'Confirmed'], ['progress', 'In progress'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
const STATE_LABEL = Object.fromEntries(STATES);
const VIEWS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
const ACTIONS = {
  confirm: { label: 'Confirm', to: 'confirmed', ask: b => `Confirm booking ${b.reference} for ${b.customer_name}? The customer will see it as confirmed.`, done: 'Booking confirmed.' },
  pending: { label: 'Move to pending', to: 'under_review', ask: b => `Move booking ${b.reference} back to pending (under review)? Any seats it holds on a departure are released.`, done: 'Booking moved to pending.' },
  cancel: { label: 'Cancel booking', to: 'cancelled', ask: b => `Cancel booking ${b.reference} for ${b.customer_name}? The customer will see it as cancelled.`, done: 'Booking cancelled.' },
  reopen: { label: 'Reopen', to: 'under_review', ask: b => `Reopen cancelled booking ${b.reference} and put it under review?`, done: 'Booking reopened.' },
};
const actionsFor = s => s === 'cancelled' ? ['reopen'] : HOLDING.includes(s) ? ['pending', 'cancel'] : ['confirm', 'cancel'];

// ----- dates (plain YYYY-MM-DD strings, no time zones involved) -----
const D = s => new Date(s + 'T00:00:00Z');
const iso = d => d.toISOString().slice(0, 10);
const addD = (s, n) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const diff = (a, b) => Math.round((D(b) - D(a)) / 86400000);
const fmt = (s, o) => D(s).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const short = s => fmt(s, { day: 'numeric', month: 'short' });
function rangeOf(view, anchor) {
  if (view === 'day') return [anchor, anchor];
  if (view === 'week') { const from = addD(anchor, -((D(anchor).getUTCDay() + 6) % 7)); return [from, addD(from, 6)]; }
  const d = D(anchor), from = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
  return [from, iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)))];
}
const rangeLabel = (view, from, to) => view === 'day' ? fmt(from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  : view === 'month' ? fmt(from, { month: 'long', year: 'numeric' })
  : `${fmt(from, { day: 'numeric', ...(from.slice(0, 7) !== to.slice(0, 7) ? { month: 'short' } : {}) })} – ${fmt(to, { day: 'numeric', month: 'short', year: 'numeric' })}`;

const stateOf = (b, t) => b.status === 'cancelled' ? 'cancelled' : !HOLDING.includes(b.status) ? 'pending' : b.end_date < t ? 'completed' : b.start_date <= t ? 'progress' : 'confirmed';
const overlap = (a, b) => a.start_date <= b.end_date && b.start_date <= a.end_date;
const pax = b => b.adults + b.children;

/** Scheduling problems, as a Map of booking id -> list of messages. Cancelled bookings never conflict. */
function findConflicts(d) {
  const out = new Map(), add = (b, msg) => { if (!out.has(b.id)) out.set(b.id, []); out.get(b.id).push(msg); };
  const live = d.bookings.filter(b => b.status !== 'cancelled');
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j]; if (!overlap(a, b)) continue;
    if (a.customer_id === b.customer_id) { add(a, `The same customer also has ${b.reference} on overlapping dates.`); add(b, `The same customer also has ${a.reference} on overlapping dates.`); }
    if (a.type === 'vehicle' && b.type === 'vehicle' && a.vehicle_id && a.vehicle_id === b.vehicle_id) { const m = x => `The same vehicle type is also hired on ${x.reference} for overlapping dates. Check that enough vehicles are free.`; add(a, m(b)); add(b, m(a)); }
  }
  for (const dep of d.departures) {
    const on = live.filter(b => b.package_date_id === dep.id), free = dep.capacity - dep.held;
    for (const b of on) {
      if (HOLDING.includes(b.status)) { if (free < 0) add(b, `This departure is overbooked: ${dep.held} travellers confirmed for ${dep.capacity} places.`); }
      else if (pax(b) > free) add(b, `Not enough places left on this departure to confirm it: ${Math.max(0, free)} free, ${pax(b)} needed.`);
    }
  }
  return out;
}

// What the page remembers while you move around the dashboard.
const S = { view: 'month', anchor: '', pkg: '', dest: '', states: new Set(['pending', 'confirmed', 'progress', 'completed']), onlyConf: false, sel: null };

export async function calendar() {
  if (!S.anchor) S.anchor = today();
  const wB = can('bookings', 'write');
  let data = null, conflicts = new Map(), dragged = false, seq = 0;
  const byId = id => data.bookings.find(b => b.id === id);

  setView(`<div class="cal" id="calRoot"><div class="cal-load">Loading the calendar…</div></div><aside class="cal-panel" id="calPanel" aria-label="Booking details" hidden></aside>`, {
    'cal-prev': () => step(-1), 'cal-next': () => step(1),
    'cal-today': () => { S.anchor = today(); return load(); },
    'cal-view': el => { S.view = el.dataset.v; return load(); },
    'cal-state': el => { const s = el.dataset.s; S.states.has(s) ? S.states.delete(s) : S.states.add(s); draw(); },
    'cal-conf': () => { S.onlyConf = !S.onlyConf; draw(); },
    'cal-clear': () => { S.pkg = ''; S.dest = ''; S.onlyConf = false; S.states = new Set(STATES.map(s => s[0]).filter(s => s !== 'cancelled')); draw(); },
    'cal-open': el => { if (dragged) { dragged = false; return; } S.sel = Number(el.dataset.id); draw(); panel(); },
    'cal-close': () => { S.sel = null; panel(); draw(); },
    'cal-status': async el => {
      const b = byId(S.sel), a = ACTIONS[el.dataset.a]; if (!b || !a || !await ask(a.label, a.ask(b), a.label)) return;
      await api(`bookings/${b.id}/status`, { method: 'POST', body: { status: a.to, note: `${a.label} from the tour calendar` } });
      toast(a.done); await load();
    },
    'cal-move': () => { const b = byId(S.sel), v = $('#calMoveDate')?.value; if (!b || !v) return; if (v === b.start_date) { toast('Choose a different start date to move this booking.'); return; } return move(b, v); },
    'change:calf': el => {
      if (el.name === 'date') { if (el.value) { S.anchor = el.value; return load(); } return; }
      S[el.name] = el.value; draw();
    },
  });
  $('#calRoot').addEventListener('keydown', e => { if (e.key === 'Escape' && S.sel && $('#modal').hidden) { S.sel = null; panel(); draw(); } });

  function step(n) {
    if (S.view === 'month') { const d = D(S.anchor); S.anchor = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))); }
    else S.anchor = addD(S.anchor, n * (S.view === 'week' ? 7 : 1));
    return load();
  }
  const ask = (title, message, label) => new Promise(resolve => openModal(title, `<p>${esc(message)}</p><div class="actions end"><button type="button" class="btn ghost" data-act="no">Keep as it is</button><button type="button" class="btn" data-act="yes">${esc(label)}</button></div>`,
    { yes: () => { closeModal(); resolve(true); }, no: () => { closeModal(); resolve(false); }, 'modal-close': () => { closeModal(); resolve(false); } }));

  async function load() {
    const mine = ++seq, [from, to] = rangeOf(S.view, S.anchor);
    const d = await api(`calendar?from=${from}&to=${to}`);
    if (mine !== seq || !$('#calRoot')) return;
    data = d; conflicts = findConflicts(d);
    for (const b of d.bookings) b.state = stateOf(b, d.today);
    if (S.sel && !byId(S.sel)) S.sel = null;
    draw(); panel();
  }

  /** Moves a booking so that it starts on `start`. The server checks departures and seats and keeps the booking's length. */
  async function move(b, start) {
    if (start === b.start_date) return;
    const end = addD(b.end_date, diff(b.start_date, start));
    const ok = await ask('Move booking', `Move ${b.reference} (${b.customer_name}) from ${fmtDate(b.start_date)} – ${fmtDate(b.end_date)} to ${fmtDate(start)} – ${fmtDate(end)}? The price and any quotation stay as they are, and the customer is not told automatically.`, 'Move booking');
    if (!ok) { draw(); return; }
    try { await api(`bookings/${b.id}/reschedule`, { method: 'POST', body: { start_date: start } }); toast(`${b.reference} moved to ${fmtDate(start)}.`); }
    catch (e) { toast(e?.message || 'The booking could not be moved.', 'err'); }
    await load();
  }

  // ----- drawing -----
  function rowsFor(shown) {
    const used = k => shown.some(b => b.row === k), narrowed = S.dest || S.onlyConf, groups = [];
    const want = k => !S.pkg || S.pkg === k || (S.pkg === 'v' && k.startsWith('v:'));
    const pk = data.packages.filter(p => want('p:' + p.id) && (used('p:' + p.id) || (!narrowed && (p.status === 'published' || data.departures.some(d => d.package_id === p.id)))))
      .map(p => ({ key: 'p:' + p.id, name: p.title, sub: `${p.days} day${p.days === 1 ? '' : 's'}${p.status === 'published' ? '' : ' · not published'}`, pid: p.id }));
    if (pk.length) groups.push(['Fixed packages', pk]);
    if (want('c') && (used('c') || !narrowed)) groups.push(['Custom tours', [{ key: 'c', name: 'Custom tours', sub: 'Build-your-own and Trip planner' }]]);
    const vh = [...data.vehicles.map(v => ({ key: 'v:' + v.id, name: v.name, sub: v.active ? 'Vehicle hire' : 'Vehicle hire · inactive', on: v.active })), { key: 'v:0', name: 'Other vehicle', sub: 'Vehicle hire', on: 0 }]
      .filter(v => want(v.key) && (used(v.key) || (!narrowed && v.on)));
    if (vh.length) groups.push(['Vehicle hire', vh]);
    return groups;
  }

  function draw() {
    const root = $('#calRoot'); if (!root || !data) return;
    const sc = root.querySelector('.cal-scroll'), keep = sc ? [sc.scrollLeft, sc.scrollTop] : null;
    const { from, to } = data, n = diff(from, to) + 1, days = Array.from({ length: n }, (_, i) => addD(from, i));
    for (const b of data.bookings) b.row = b.type === 'package' ? 'p:' + b.package_id : b.type === 'custom' ? 'c' : 'v:' + (data.vehicles.some(v => v.id === b.vehicle_id) ? b.vehicle_id : 0);
    const inScope = data.bookings.filter(b => (!S.pkg || b.row === S.pkg || (S.pkg === 'v' && b.type === 'vehicle')) && (!S.dest || b.destinations.includes(S.dest)));
    const shown = inScope.filter(b => S.states.has(b.state) && (!S.onlyConf || conflicts.has(b.id)));
    const count = s => inScope.filter(b => b.state === s).length, nConf = inScope.filter(b => conflicts.has(b.id)).length;
    const dests = [...new Set(data.bookings.flatMap(b => b.destinations))].sort((a, b) => a.localeCompare(b));
    if (S.dest && !dests.includes(S.dest)) dests.unshift(S.dest);
    const groups = rowsFor(shown), minW = { day: 320, week: 112, month: 40 }[S.view];
    const dayHead = d => { const wd = D(d).getUTCDay(), cls = `${d === data.today ? ' today' : ''}${wd === 0 || wd === 6 ? ' we' : ''}`;
      return `<div class="cal-day${cls}"><span>${fmt(d, { weekday: S.view === 'month' ? 'narrow' : 'short' })}</span><b>${D(d).getUTCDate()}</b>${S.view !== 'month' ? `<i>${fmt(d, { month: 'short' })}</i>` : ''}</div>`; };
    const bg = days.map((d, i) => { const wd = D(d).getUTCDay(); return d === data.today ? `<i class="cal-bg today" style="grid-column:${i + 1}"></i>` : wd === 0 || wd === 6 ? `<i class="cal-bg we" style="grid-column:${i + 1}"></i>` : ''; }).join('');
    const block = (b, lane) => {
      const s = Math.max(0, diff(from, b.start_date)), e = Math.min(n - 1, diff(from, b.end_date)), cf = conflicts.get(b.id);
      const tip = `${b.title || b.type_label} · ${b.customer_name} · ${b.reference}\n${fmtDate(b.start_date)} to ${fmtDate(b.end_date)} · ${pax(b)} traveller${pax(b) === 1 ? '' : 's'} · ${STATE_LABEL[b.state]} (${b.status_label})${cf ? '\n⚠ ' + cf.join('\n⚠ ') : ''}`;
      return `<button type="button" class="cal-bk s-${b.state}${cf ? ' conflict' : ''}${S.sel === b.id ? ' sel' : ''}${b.start_date < from ? ' cut-l' : ''}${b.end_date > to ? ' cut-r' : ''}${wB && b.state !== 'cancelled' && S.view !== 'day' ? ' drag' : ''}" style="grid-column:${s + 1} / span ${e - s + 1};grid-row:${lane + 1}" data-act="cal-open" data-id="${b.id}" title="${esc(tip)}" aria-label="${esc(tip)}">
        ${cf ? '<span class="cal-warn" aria-hidden="true">!</span>' : ''}<span class="cal-t"><b>${esc(b.title || b.type_label)}</b><span>${esc(b.customer_name)}</span><em>${esc(b.reference)}</em></span></button>`;
    };
    const track = r => {
      const list = shown.filter(b => b.row === r.key).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id - b.id), ends = [];
      const blocks = list.map(b => { let lane = ends.findIndex(x => x < b.start_date); if (lane < 0) lane = ends.length; ends[lane] = b.end_date; return block(b, lane); }).join('');
      const deps = r.pid ? data.departures.filter(d => d.package_id === r.pid).map(d => { const s = Math.max(0, diff(from, d.start_date)), e = Math.min(n - 1, diff(from, d.end_date)), left = d.capacity - d.held;
        return `<i class="cal-dep${left <= 0 ? ' full' : ''}${d.status === 'open' ? '' : ' closed'}" style="grid-column:${s + 1} / span ${e - s + 1}" title="Departure ${esc(fmtDate(d.start_date))}: ${d.held} of ${d.capacity} places confirmed, ${Math.max(0, left)} free${d.status === 'open' ? '' : ' (closed)'}"><u>${d.held}/${d.capacity}</u></i>`; }).join('') : '';
      const lanes = Math.max(1, ends.length);
      return `<div class="cal-res${ends.length > 1 ? ' multi' : ''}"><b title="${esc(r.name)}">${esc(r.name)}</b><span>${esc(r.sub)}${list.length ? ` · ${list.length} booking${list.length === 1 ? '' : 's'}` : ''}</span></div>
        <div class="cal-track" style="grid-template-columns:repeat(${n},minmax(0,1fr));grid-template-rows:repeat(${lanes},var(--lane));background-size:calc(100% / ${n}) 100%">${bg}${deps}${blocks}</div>`;
    };
    const any = shown.length, filtered = S.pkg || S.dest || S.onlyConf || S.states.size !== 4 || S.states.has('cancelled');

    root.className = 'cal v-' + S.view;
    root.innerHTML = `<div class="cal-head"><div><h1>Tour planner calendar</h1><p class="muted">Every booking on a timeline. Click a booking for its details${wB ? ', or drag it sideways to move its dates' : ''}.</p></div>
        <div class="cal-seg" role="group" aria-label="Calendar view">${VIEWS.map(([k, l]) => `<button type="button" class="${S.view === k ? 'on' : ''}" data-act="cal-view" data-v="${k}" aria-pressed="${S.view === k}">${l}</button>`).join('')}</div></div>
      <div class="cal-bar">
        <div class="cal-nav"><button type="button" class="cal-ib" data-act="cal-prev" aria-label="Previous ${S.view}">‹</button><button type="button" class="cal-tb" data-act="cal-today">Today</button><button type="button" class="cal-ib" data-act="cal-next" aria-label="Next ${S.view}">›</button>
          <input type="date" name="date" value="${esc(S.anchor)}" data-on="calf" aria-label="Go to date"><strong class="cal-range">${esc(rangeLabel(S.view, from, to))}</strong></div>
        <div class="cal-filters">
          <select name="pkg" data-on="calf" aria-label="Tour package or resource"><option value="">All tours and resources</option><optgroup label="Fixed packages">${data.packages.map(p => `<option value="p:${p.id}"${S.pkg === 'p:' + p.id ? ' selected' : ''}>${esc(p.title)}</option>`).join('')}</optgroup>
            <option value="c"${S.pkg === 'c' ? ' selected' : ''}>Custom tours</option><option value="v"${S.pkg === 'v' ? ' selected' : ''}>Vehicle hire</option></select>
          <select name="dest" data-on="calf" aria-label="Destination"><option value="">All destinations</option>${dests.map(x => `<option value="${esc(x)}"${S.dest === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
        </div>
      </div>
      <div class="cal-legend" role="group" aria-label="Booking status">
        ${STATES.map(([k, l]) => `<button type="button" class="cal-chip s-${k}${S.states.has(k) ? ' on' : ''}" data-act="cal-state" data-s="${k}" aria-pressed="${S.states.has(k)}"><i></i>${l}<span>${count(k)}</span></button>`).join('')}
        <button type="button" class="cal-chip conf${S.onlyConf ? ' on' : ''}${nConf ? ' has' : ''}" data-act="cal-conf" aria-pressed="${S.onlyConf}" title="Show only bookings with a scheduling conflict"><i></i>Conflicts<span>${nConf}</span></button>
        <span class="cal-key"><i class="cal-dep"></i>Fixed departure (confirmed / places)</span>
        ${filtered ? '<button type="button" class="cal-link" data-act="cal-clear">Reset filters</button>' : ''}
      </div>
      <div class="cal-wrap"><div class="cal-scroll" tabindex="0" aria-label="Booking timeline"><div class="cal-grid" style="grid-template-columns:var(--res) minmax(${n * minW}px,1fr)">
        <div class="cal-corner">Tour / resource</div><div class="cal-days" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${days.map(dayHead).join('')}</div>
        ${groups.map(([g, rows]) => `<div class="cal-group"><span>${esc(g)}</span></div><div class="cal-group fill"></div>${rows.map(track).join('')}`).join('')}
      </div>${groups.length ? '' : '<div class="cal-none">No tours or resources match these filters.</div>'}</div></div>
      <p class="cal-foot muted fine">${any} booking${any === 1 ? '' : 's'} shown for ${esc(rangeLabel(S.view, from, to))}${any < inScope.length ? ` (${inScope.length - any} hidden by the status filter)` : ''}. In progress and Completed are worked out from the dates of confirmed bookings.</p>`;
    const sc2 = root.querySelector('.cal-scroll');
    if (keep) { sc2.scrollLeft = keep[0]; sc2.scrollTop = keep[1]; }
    else if (S.view === 'month') { const t = sc2.querySelector('.cal-day.today'); if (t) sc2.scrollLeft = Math.max(0, t.offsetLeft - 260); }
    if (wB && S.view !== 'day') for (const el of root.querySelectorAll('.cal-bk.drag')) el.addEventListener('pointerdown', startDrag);
  }

  // ----- drag a block sideways to move the booking -----
  function startDrag(e) {
    if (e.button !== 0) return;
    const el = e.currentTarget, b = byId(Number(el.dataset.id)), tr = el.parentElement; if (!b) return;
    const n = diff(data.from, data.to) + 1, colW = tr.getBoundingClientRect().width / n, x0 = e.clientX;
    let moving = false, days = 0, tip = null;
    const onMove = ev => {
      const dx = ev.clientX - x0;
      if (!moving) { if (Math.abs(dx) < 6) return; moving = true; el.classList.add('dragging'); el.setPointerCapture(e.pointerId); tip = document.createElement('div'); tip.className = 'cal-tip'; document.body.append(tip); }
      days = Math.round(dx / colW); el.style.transform = `translateX(${days * colW}px)`;
      tip.textContent = days ? `${short(addD(b.start_date, days))} – ${short(addD(b.end_date, days))} (${days > 0 ? '+' : ''}${days} day${Math.abs(days) === 1 ? '' : 's'})` : 'Same dates';
      tip.style.left = Math.min(innerWidth - 220, ev.clientX + 14) + 'px'; tip.style.top = (ev.clientY + 16) + 'px';
    };
    const end = cancel => {
      el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp); el.removeEventListener('pointercancel', onCancel); tip?.remove();
      if (!moving) return;
      dragged = true; setTimeout(() => { dragged = false; }, 0);
      el.classList.remove('dragging');
      if (cancel || !days) { el.style.transform = ''; return; }
      move(b, addD(b.start_date, days));
    };
    const onUp = () => end(false), onCancel = () => end(true);
    el.addEventListener('pointermove', onMove); el.addEventListener('pointerup', onUp); el.addEventListener('pointercancel', onCancel);
  }

  // ----- side panel -----
  function panel() {
    const p = $('#calPanel'); if (!p) return;
    const b = S.sel && data ? byId(S.sel) : null;
    if (!b) { p.hidden = true; p.innerHTML = ''; return; }
    const cf = conflicts.get(b.id) || [], dep = data.departures.find(d => d.id === b.package_date_id), nDays = diff(b.start_date, b.end_date) + 1;
    const row = (k, v) => v ? `<dt>${k}</dt><dd>${v}</dd>` : '';
    p.hidden = false;
    p.innerHTML = `<header><div><span class="cal-pill s-${b.state}">${STATE_LABEL[b.state]}</span><h2>${esc(b.reference)}</h2><p>${esc(b.title || b.type_label)}</p></div><button type="button" class="icon" data-act="cal-close" aria-label="Close details">&times;</button></header>
      <div class="cal-pbody">
        ${cf.length ? `<div class="cal-alert"><b>Scheduling conflict</b>${cf.map(m => `<p>${esc(m)}</p>`).join('')}</div>` : ''}
        <dl class="dl">${row('Customer', `<a href="#/customers/${b.customer_id}">${esc(b.customer_name)}</a><br><span class="muted fine">${esc(b.customer_email)}${b.customer_country ? ' · ' + esc(b.customer_country) : ''}</span>`)}
          ${row('Booking type', esc(b.type_label))}${row('Status', esc(b.status_label))}
          ${row('Dates', `${esc(fmtDate(b.start_date))} to ${esc(fmtDate(b.end_date))}<br><span class="muted fine">${nDays} day${nDays === 1 ? '' : 's'}</span>`)}
          ${row('Travellers', `${b.adults} adult${b.adults === 1 ? '' : 's'}${b.children ? `, ${b.children} child${b.children === 1 ? '' : 'ren'}` : ''}`)}
          ${dep ? row('Departure', `${esc(fmtDate(dep.start_date))}<br><span class="muted fine">${dep.held} of ${dep.capacity} places confirmed</span>`) : ''}
          ${row('Value', b.quoted_total != null ? `${money(b.quoted_total)} <span class="muted fine">quoted</span>` : `${money(b.estimate_total)} <span class="muted fine">estimate</span>`)}
          ${row('Paid', b.paid ? money(b.paid) : '<span class="muted">Nothing yet</span>')}
          ${b.destinations.length ? row('Destinations', b.destinations.map(x => `<span class="cal-tag">${esc(x)}</span>`).join('')) : ''}</dl>
        ${wB && b.state !== 'cancelled' ? `<div class="cal-move"><label for="calMoveDate">Move to a new start date</label><div><input type="date" id="calMoveDate" value="${esc(b.start_date)}"><button type="button" class="btn sm" data-act="cal-move">Move</button></div>
          <p class="muted fine">${b.package_date_id ? 'This booking is on a fixed departure: it can only move to another open departure of the same package.' : `The booking keeps its ${nDays} day${nDays === 1 ? '' : 's'}; the price is not changed.`}</p></div>` : ''}
      </div>
      <footer><a class="btn" href="#/bookings/${b.id}">Open full booking</a>${wB ? actionsFor(b.status).map(a => `<button type="button" class="btn ghost${a === 'cancel' ? ' danger-t' : ''}" data-act="cal-status" data-a="${a}">${ACTIONS[a].label}</button>`).join('') : ''}</footer>`;
  }

  await load();
}
