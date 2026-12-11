// Booking management: filtered list, CSV export, and the booking detail page with status, notes, documents,
// payments and the quotation editor.
import { api, API, esc, can, money, fmtDate, fmtDateTime, fmtSize, today, round2, statusBadge, qs, toast, setView, confirmBox, openModal, closeModal, pageHead, table, loading, go, $, $$, state, upload } from './core.js';

export const bookingCols = () => [
  { h: 'Reference', r: r => `<a href="#/bookings/${r.id}"><b>${esc(r.reference)}</b></a><br><span class="muted fine">${fmtDate(r.created_at)}</span>` },
  { h: 'Type', r: r => `${esc(r.type_label)}<br><span class="muted fine">${esc(r.title || '')}</span>` },
  { h: 'Customer', r: r => `<a href="#/customers/${r.customer_id}">${esc(r.customer_name)}</a><br><span class="muted fine">${esc(r.customer_email)}</span>` },
  { h: 'Travel dates', r: r => `${fmtDate(r.start_date)}<br><span class="muted fine">to ${fmtDate(r.end_date)} · ${r.adults + r.children} pax</span>` },
  { h: 'Value', n: 1, r: r => r.quoted_total != null ? `${money(r.quoted_total)}<br><span class="muted fine">quoted</span>` : `${money(r.estimate_total)}<br><span class="muted fine">estimate</span>` },
  { h: 'Paid', n: 1, r: r => r.paid ? money(r.paid) : '<span class="muted">–</span>' },
  { h: 'Status', r: r => statusBadge(r.status, r.status_label) },
];

export const GROUPS = [['new,under_review,quote_preparing', 'Needs action (new, review, preparing)'], ['quote_sent,awaiting_approval', 'Awaiting customer']];
/** Used by dashboard tiles to open the bookings list already filtered. */
export const presetStatus = status => { Object.assign(filters.all, { type: '', status, q: '', from: '', to: '', page: 1 }); };
// Tabs above the list. Each one is a group of statuses; the quick actions offered on a row depend on its status.
const TABS = [['', 'All'], ['new,under_review,quote_preparing', 'Pending'], ['quote_sent,awaiting_approval', 'Awaiting customer'], ['confirmed,payment_pending,partially_paid', 'Confirmed'], ['fully_paid', 'Fully paid'], ['cancelled', 'Cancelled']];
// Switch above the list on the Bookings page: divides it by kind of booking.
const KINDS_OF = [['', 'All bookings', 'Every booking'], ['package', 'Fixed packages', 'Ready-made tours'], ['custom', 'Custom tours', 'Build-your-own and Trip planner'], ['vehicle', 'Vehicle hire', 'Car and van hire']];
const ACTIONS = {
  confirm: { label: 'Confirm', to: 'confirmed', cls: '', ask: r => `Confirm booking ${r.reference} for ${r.customer_name}? The customer will see it as confirmed.`, done: 'Booking confirmed.' },
  pending: { label: 'Move to pending', to: 'under_review', cls: 'ghost', ask: r => `Move booking ${r.reference} back to pending (under review)? Any seats it holds on a departure are released.`, done: 'Booking moved to pending.' },
  cancel: { label: 'Cancel', to: 'cancelled', cls: 'ghost danger-t', ask: r => `Cancel booking ${r.reference} for ${r.customer_name}? The customer will see it as cancelled.`, done: 'Booking cancelled.' },
  reopen: { label: 'Reopen', to: 'under_review', cls: 'ghost', ask: r => `Reopen cancelled booking ${r.reference} and put it under review?`, done: 'Booking reopened.' },
};
const actionsFor = s => ['new', 'under_review', 'quote_preparing', 'quote_sent', 'awaiting_approval'].includes(s) ? ['confirm', 'cancel'] : ['confirmed', 'payment_pending', 'partially_paid'].includes(s) ? ['pending', 'cancel'] : s === 'cancelled' ? ['reopen'] : [];
const filters = { all: { type: '', status: '', q: '', from: '', to: '', page: 1 }, custom: { type: 'custom', status: '', q: '', from: '', to: '', page: 1 } };
export async function bookings(mode = 'all') {
  const f = filters[mode], custom = mode === 'custom';
  const opts = (list, v, any) => `<option value="">${any}</option>` + list.map(([k, l]) => `<option value="${esc(k)}"${v === k ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const wB = can('bookings', 'write');
  let shown = [];
  const cols = () => [...bookingCols(), { h: 'Actions', n: 1, r: r => `<span class="actions end"><a class="btn sm ghost" href="#/bookings/${r.id}">Open</a>${wB ? actionsFor(r.status).map(a => `<button type="button" class="btn sm ${ACTIONS[a].cls}" data-act="quick" data-a="${a}" data-id="${r.id}">${ACTIONS[a].label}</button>`).join('') : ''}</span>` }];
  const kinds = async () => {
    if (custom) return;
    const { status, page, type, ...rest } = f, n = await api('bookings/counts' + qs({ ...rest, by: 'type' })), total = Object.values(n).reduce((a, x) => a + x, 0);
    $('#bkKinds').innerHTML = KINDS_OF.map(([k, l, sub]) => `<button type="button" class="kind${f.type === k ? ' on' : ''}" data-act="kind" data-t="${k}" aria-pressed="${f.type === k}"><b>${l}</b><span class="n">${k ? n[k] || 0 : total}</span><small>${sub}</small></button>`).join('');
  };
  const tabs = async () => {
    const { status, page, ...rest } = f, n = await api('bookings/counts' + qs(rest)), total = Object.values(n).reduce((a, x) => a + x, 0);
    $('#bkTabs').innerHTML = TABS.map(([k, l]) => `<button type="button" class="tab${f.status === k ? ' on' : ''}" data-act="tab" data-s="${k}">${l} <span class="badge">${k ? k.split(',').reduce((a, s) => a + (n[s] || 0), 0) : total}</span></button>`).join('');
  };
  const load = async () => {
    const [d] = await Promise.all([api('bookings' + qs(f)), tabs(), kinds()]);
    shown = d.rows;
    $('#bkList').innerHTML = `<p class="muted fine">${d.total} booking${d.total === 1 ? '' : 's'}</p>${table(cols(), d.rows, { emptyMsg: 'No bookings match these filters.' })}
      ${d.pages > 1 ? `<div class="pager"><button type="button" class="btn sm ghost" data-act="page" data-p="${d.page - 1}"${d.page <= 1 ? ' disabled' : ''}>← Previous</button><span>Page ${d.page} of ${d.pages}</span><button type="button" class="btn sm ghost" data-act="page" data-p="${d.page + 1}"${d.page >= d.pages ? ' disabled' : ''}>Next →</button></div>` : ''}`;
  };
  setView(`${pageHead(custom ? 'Custom tour requests' : 'Bookings', custom ? 'Build-your-own tour requests. Review each one and send a final quotation.' : 'Every fixed package, custom tour and vehicle booking.', `<a class="btn ghost" id="csvLink" href="#">Export CSV</a>`)}
    <form class="toolbar" data-form="filter" novalidate>
      <input type="search" name="q" value="${esc(f.q)}" placeholder="Reference, name or email" aria-label="Search">
      ${custom ? '' : `<select name="type" aria-label="Booking type" data-on="f">${opts(Object.entries(state.me.types), f.type, 'All types')}</select>`}
      <select name="status" aria-label="Status" data-on="f">${opts([...GROUPS, ...state.me.statuses], f.status, 'All statuses')}</select>
      <label class="inline">Created from <input type="date" name="from" value="${esc(f.from)}" data-on="f"></label><label class="inline">to <input type="date" name="to" value="${esc(f.to)}" data-on="f"></label>
      <button type="submit" class="btn sm">Search</button><button type="button" class="btn sm ghost" data-act="reset">Reset</button>
    </form>${custom ? '' : '<div class="kinds" id="bkKinds" role="group" aria-label="Kind of booking"></div>'}<div class="tabs" id="bkTabs" role="group" aria-label="Booking status"></div><div id="bkList"><div class="empty">Loading…</div></div>`, {
    kind: async el => { f.type = el.dataset.t; f.page = 1; const s = $('[data-form=filter] [name=type]'); if (s) s.value = f.type; csv(); await load(); },
    tab: async el => { f.status = el.dataset.s; f.page = 1; const s = $('[data-form=filter] [name=status]'); if (s) s.value = [...s.options].some(o => o.value === f.status) ? f.status : ''; csv(); await load(); },
    quick: async el => {
      const r = shown.find(x => x.id === Number(el.dataset.id)), a = ACTIONS[el.dataset.a];
      if (!r || !a || !await confirmBox(`${a.label}: ${r.reference}`, a.ask(r), a.label)) return;
      await api(`bookings/${r.id}/status`, { method: 'POST', body: { status: a.to, note: `${a.label} from the bookings list` } });
      toast(a.done); await load();
    },
    'submit:filter': async form => { for (const k of ['q', 'type', 'status', 'from', 'to']) if (form.elements[k]) f[k] = form.elements[k].value.trim(); f.page = 1; csv(); await load(); },
    'change:f': el => el.form.requestSubmit(),
    reset: () => { Object.assign(f, { type: custom ? 'custom' : '', status: '', q: '', from: '', to: '', page: 1 }); bookings(mode); },
    page: async el => { f.page = Number(el.dataset.p); await load(); window.scrollTo(0, 0); },
  });
  const csv = () => { const { page, ...rest } = f; $('#csvLink').href = API + 'bookings/export.csv' + qs(rest); };
  csv(); await load();
}

// ----- booking detail -----
const KINDS = [['package', 'Package'], ['vehicle', 'Vehicle'], ['accommodation', 'Accommodation'], ['transport', 'Transport'], ['activity', 'Activity'], ['addon', 'Add-on'], ['other', 'Other'], ['charge', 'Additional charge'], ['discount', 'Discount']];
const Q_STATUS = { draft: ['Draft', 'off'], sent: ['Sent to customer', 'info'], accepted: ['Accepted', 'ok'], superseded: ['Superseded', 'off'] };
const qBadge = s => `<span class="badge ${Q_STATUS[s]?.[1] || 'off'}">${esc(Q_STATUS[s]?.[0] || s)}</span>`;

/** Same arithmetic as totals() in src/pricing.mjs, so the editor shows what the server will store. */
export function totals(items) {
  let subtotal = 0, charges = 0, discount = 0, cost = 0;
  for (const it of items) {
    const amt = round2((Number(it.qty) || 0) * (Number(it.unit_price) || 0));
    if (it.kind === 'charge') charges += amt; else if (it.kind === 'discount') discount += Math.abs(amt); else subtotal += amt;
    cost += round2((Number(it.qty) || 0) * (it.kind === 'discount' ? 0 : Number(it.unit_cost) || 0));
  }
  subtotal = round2(subtotal); charges = round2(charges); discount = round2(discount); cost = round2(cost);
  const total = round2(Math.max(0, subtotal + charges - discount));
  return { subtotal, charges, discount, total, cost, profit: round2(total - cost) };
}

function summaryRows(b) {
  const d = b.details || {}, rows = [['Travel dates', `${fmtDate(b.start_date)} to ${fmtDate(b.end_date)}`], ['Travellers', `${b.adults} ${b.type === 'vehicle' ? 'passenger(s)' : 'adult(s)'}${b.children ? `, ${b.children} child(ren)` : ''}`]];
  if (d.source) rows.unshift(['Source', d.source]);
  if (d.package) rows.push(['Package', `${d.package.title} (${d.package.days} days / ${d.package.nights} nights)`]);
  if (b.departure) rows.push(['Departure', `${fmtDate(b.departure.start_date)} · ${b.departure.seats_left} of ${b.departure.capacity} seats free (excluding this booking)`]);
  if (d.accommodation?.label) rows.push(['Accommodation', d.accommodation.label]);
  if (d.accommodation?.mode) rows.push(['Accommodation', { self: 'Arranged by the customer', recommend: 'Recommendations requested', arrange: `Arranged by us${d.accommodation.tier ? ': ' + d.accommodation.tier.name : ''}${d.accommodation.rooms ? `, ${d.accommodation.rooms} room(s)` : ''}` }[d.accommodation.mode]]);
  if (d.transport?.label) rows.push(['Transport', d.transport.label]);
  if (d.extras?.length) rows.push(['Extras', d.extras.map(x => x.label).join(', ')]);
  if (d.season) rows.push(['Price season', d.season]);
  if (d.guide) rows.push(['Guide', `${d.guide.guides > 1 ? d.guide.guides + ' guides' : d.guide.guide_name || 'Yes'}${d.guide.type ? ', ' + (d.guide.type === 'group' ? 'group guide' : 'private guide') : ''}${d.guide.language ? ', ' + d.guide.language : ''}${d.guide.included ? ' (included with the package)' : ''}`]);
  if (d.guide) rows.push(['Assigned guide', b.assigned_guide ? `${b.assigned_guide.name}${b.assigned_guide.phone ? ', ' + b.assigned_guide.phone : ''}` : 'Not assigned yet (assign under Travel Guides)']);
  if (d.vehicle) rows.push(['Vehicle', `${d.vehicle.name}${d.vehicle.models ? ' (' + d.vehicle.models + ')' : ''}`]);
  if (d.pickup) rows.push(['Pick-up', `${fmtDate(d.pickup.date)} ${d.pickup.time}, ${d.pickup.location}`], ['Drop-off', `${fmtDate(d.dropoff.date)} ${d.dropoff.time}, ${d.dropoff.location}`], ['Billable days', d.days]);
  else if (d.days) rows.push(['Duration', `${d.days} days${d.nights != null ? ` / ${d.nights} nights` : ''}`]);
  if (d.pace) rows.push(['Travel pace', d.pace]);
  if (d.start_location) rows.push(['Starts at', d.start_location]);
  if (d.end_location) rows.push(['Ends at', d.end_location]);
  if (d.other_activities) rows.push(['Other activities', d.other_activities]);
  if (d.unpriced?.length) rows.push(['To be priced', d.unpriced.join(', ')]);
  return `<dl class="dl">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}

export async function bookingDetail(id) {
  loading();
  let b = await api(`bookings/${id}`), selId = null, draft = null;
  const wB = can('bookings', 'write'), wF = can('finance', 'write'), del = can('settings', 'write');
  const selected = () => b.quotations.find(q => q.id === selId) || b.quotations.find(q => q.status === 'draft') || b.quotations.find(q => q.status === 'accepted') || b.quotations.find(q => q.status === 'sent') || b.quotations[0];
  const active = () => b.quotations.find(q => q.status === 'accepted') || b.quotations.find(q => q.status === 'sent');
  const apply = nb => { b = nb; draft = null; planDraft = null; draw(); };
  // ----- trip plan written for the customer (custom tours and Trip planner inquiries) -----
  let planDraft = null;
  const plan = () => planDraft || { intro: b.plan?.intro || '', closing: b.plan?.closing || '', days: (b.plan?.days || []).map(d => ({ ...d })) };
  const collectPlan = () => { const box = $('#planBox'); if (!box) return plan(); return planDraft = { intro: box.querySelector('[data-k=intro]').value, closing: box.querySelector('[data-k=closing]').value,
    days: $$('.pl-row', box).map(r => ({ label: r.querySelector('[data-k=label]').value, title: r.querySelector('[data-k=title]').value, text: r.querySelector('[data-k=text]').value })) }; };
  const dayDate = n => { const d = new Date(b.start_date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };
  /** A first draft from what the customer asked for: one entry per place, in their order, with day numbers and dates. */
  function planFromRequest() {
    const stops = b.items.filter(i => i.kind === 'destination'), total = (b.details || {}).days || 0; let day = 1;
    const days = stops.map(s => { const n = Math.max(1, s.nights || 0), from = day, to = day + n - 1; day += s.nights >= 1 ? s.nights : 0;
      return { label: s.nights >= 1 && to > from ? `Days ${from} to ${to} (${dayDate(from - 1)} to ${dayDate(to - 1)})` : `Day ${from} (${dayDate(from - 1)})`, title: s.label, text: s.nights >= 1 ? `${s.nights} night${s.nights === 1 ? '' : 's'} in ${s.label}.` : `Visit ${s.label} on the way.` }; });
    return { intro: `Thank you for your inquiry. Based on the places you chose, this is the route we suggest for your ${total ? total + ' days' : 'trip'} in Sri Lanka.`, closing: 'Tell us what you would like to change and we will update the plan. Your quotation follows once the plan suits you.', days };
  }
  function planHtml() {
    const p = plan(), sent = b.plan?.sent_at, c = b.customer;
    const row = (d, i) => `<div class="row-card pl-row"><div class="row-head"><b>Part ${i + 1}</b>${wB ? `<span class="actions"><button type="button" class="btn sm ghost" data-act="pl-up" data-i="${i}">↑ Up</button><button type="button" class="btn sm ghost" data-act="pl-down" data-i="${i}">↓ Down</button><button type="button" class="btn sm ghost danger-t" data-act="pl-del" data-i="${i}">Remove</button></span>` : ''}</div>
      <div class="grid"><input data-on="pl" data-k="label" value="${esc(d.label || '')}" placeholder="Day or dates (e.g. Days 1 to 2)" aria-label="Day or dates"><input data-on="pl" data-k="title" value="${esc(d.title || '')}" placeholder="Place or title" aria-label="Place or title"><textarea data-on="pl" data-k="text" rows="3" class="wide" placeholder="What happens: transfers, sights, where they stay" aria-label="Details">${esc(d.text || '')}</textarea></div></div>`;
    return `<section class="card" id="planBox"><div class="card-head"><h2>Trip plan for the customer</h2><span>${sent ? `<span class="badge ok">Sent ${fmtDateTime(sent)}</span>` : '<span class="badge off">Not sent yet</span>'}</span></div>
      <p class="muted fine">Write the plan for this request, then email it to ${esc(c.email)}. The customer also sees a sent plan under "My booking". ${sent ? `Last sent to ${esc(b.plan.sent_to)} by ${esc(b.plan.sent_by)}${b.plan.sent_via === 'manual' ? ' from your own email app' : ''}.` : ''}</p>
      <fieldset${wB ? '' : ' disabled'}>
        <label class="f"><span class="fl">Opening message</span><textarea data-on="pl" data-k="intro" rows="3">${esc(p.intro)}</textarea></label>
        ${p.days.length ? p.days.map(row).join('') : '<p class="muted">No plan yet. Start from what the customer asked for, or add the days yourself.</p>'}
        <label class="f"><span class="fl">Closing message</span><textarea data-on="pl" data-k="closing" rows="3">${esc(p.closing)}</textarea></label>
        ${wB ? `<div class="actions"><button type="button" class="btn sm ghost" data-act="pl-fill">Fill from the customer's request</button><button type="button" class="btn sm ghost" data-act="pl-add">Add a day</button></div>
        <div class="actions end" style="margin-top:10px"><button type="button" class="btn ghost" data-act="pl-save">Save plan</button><button type="button" class="btn ghost" data-act="pl-preview">Preview email</button>
          ${b.mail_ready ? `<button type="button" class="btn" data-act="pl-send">${sent ? 'Email plan again' : 'Email plan to customer'}</button>` : `<button type="button" class="btn" data-act="pl-mailto">Open in my email app</button><button type="button" class="btn ghost" data-act="pl-manual">Mark as sent</button>`}</div>
        ${b.mail_ready ? '' : '<p class="muted fine" style="margin-top:8px">This server has no email account set up yet, so the plan opens in your own email app, ready to send. After sending it, press "Mark as sent" so the customer can also see the plan under "My booking".</p>'}` : ''}
      </fieldset></section>`;
  }
  const savePlan = async () => { const p = collectPlan(); b = await api(`bookings/${id}/plan`, { method: 'PUT', body: p }); planDraft = null; return b; };
  const planEdit = fn => el => { collectPlan(); const y = scrollY; fn(Number(el?.dataset.i)); draw(); scrollTo(0, y); };

  const collect = () => {
    const box = $('#qEdit'); if (!box) return null;
    return {
      items: $$('.q-row', box).map(r => ({ kind: r.querySelector('[data-k=kind]').value, description: r.querySelector('[data-k=description]').value, qty: r.querySelector('[data-k=qty]').value, unit_price: r.querySelector('[data-k=unit_price]').value, unit_cost: r.querySelector('[data-k=unit_cost]').value })),
      customer_note: box.querySelector('[data-k=customer_note]').value, internal_note: box.querySelector('[data-k=internal_note]').value, valid_until: box.querySelector('[data-k=valid_until]').value,
    };
  };
  const payload = d => ({ ...d, valid_until: d.valid_until || null, items: d.items.map(it => ({ kind: it.kind, description: it.description, qty: it.qty === '' ? 1 : Number(it.qty), unit_price: Number(it.unit_price || 0), unit_cost: it.kind === 'discount' ? 0 : Number(it.unit_cost || 0) })) });
  const totalsHtml = (t, cur) => `<table class="tot"><tbody>
      <tr><td>Subtotal</td><td class="n">${money(t.subtotal)}</td></tr><tr><td>Additional charges</td><td class="n">${money(t.charges)}</td></tr><tr><td>Discount</td><td class="n">${t.discount ? '-' : ''}${money(t.discount)}</td></tr>
      <tr class="grand"><td>Final customer quotation (${esc(cur)})</td><td class="n">${money(t.total)}</td></tr>
      <tr class="internal"><td>Supplier cost <span class="tag">internal</span></td><td class="n">${money(t.cost)}</td></tr><tr class="internal"><td>Gross profit <span class="tag">internal</span></td><td class="n">${money(t.profit)}${t.total ? ` <span class="muted fine">(${round2(100 * t.profit / t.total)}%)</span>` : ''}</td></tr></tbody></table>`;
  const liveTotals = () => { const d = collect(); if (!d) return; $$('.q-row').forEach((r, i) => { const it = d.items[i], amt = round2((Number(it.qty) || 0) * (Number(it.unit_price) || 0)); r.querySelector('.amt').textContent = (it.kind === 'discount' ? '-' : '') + money(amt); r.querySelector('[data-k=unit_cost]').disabled = it.kind === 'discount'; }); $('#qTotals').innerHTML = totalsHtml(totals(d.items), selected().currency); };

  function quotationHtml() {
    const q = selected();
    if (!q) return '<p class="muted">No quotation yet.</p>';
    const tabs = `<div class="tabs">${b.quotations.map(x => `<button type="button" class="tab${x.id === q.id ? ' on' : ''}" data-act="q-sel" data-id="${x.id}">v${x.version} ${qBadge(x.status)}</button>`).join('')}</div>`;
    const meta = `<p class="muted fine">Version ${q.version} · created ${fmtDateTime(q.created_at)} by ${esc(q.created_by)}${q.sent_at ? ` · sent ${fmtDateTime(q.sent_at)}` : ''}${q.accepted_at ? ` · accepted ${fmtDateTime(q.accepted_at)}` : ''}${q.valid_until ? ` · valid until ${fmtDate(q.valid_until)}` : ''}</p>`;
    const print = `<a class="btn sm ghost" target="_blank" rel="noopener" href="${API}print/quotation/${q.id}">Printable quotation</a>`;
    if (q.status === 'draft' && wB) {
      const d = draft || { items: q.items.map(i => ({ ...i })), customer_note: q.customer_note, internal_note: q.internal_note, valid_until: q.valid_until || '' };
      const ksel = v => `<select data-k="kind" aria-label="Line type">${KINDS.map(([k, l]) => `<option value="${k}"${v === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
      return `${tabs}${meta}<div id="qEdit" data-on="q">
        <div class="table-wrap"><table class="edit"><thead><tr><th>Type</th><th>Description</th><th>Qty</th><th>Unit price</th><th>Unit cost <span class="tag">internal</span></th><th class="n">Amount</th><th></th></tr></thead><tbody>
        ${d.items.map((it, i) => `<tr class="q-row"><td>${ksel(it.kind)}</td><td><input data-k="description" value="${esc(it.description)}" aria-label="Description" class="desc"></td><td><input data-k="qty" type="number" step="any" min="0" value="${esc(it.qty)}" aria-label="Quantity" class="num"></td>
          <td><input data-k="unit_price" type="number" step="0.01" min="0" value="${esc(it.unit_price)}" aria-label="Unit price" class="num"></td><td><input data-k="unit_cost" type="number" step="0.01" min="0" value="${esc(it.unit_cost)}" aria-label="Unit cost (internal)" class="num"${it.kind === 'discount' ? ' disabled' : ''}></td>
          <td class="n amt"></td><td><button type="button" class="icon" data-act="q-del" data-i="${i}" aria-label="Remove line">&times;</button></td></tr>`).join('')}</tbody></table></div>
        <div class="actions"><button type="button" class="btn sm ghost" data-act="q-add" data-kind="other">+ Line</button><button type="button" class="btn sm ghost" data-act="q-add" data-kind="charge">+ Additional charge</button><button type="button" class="btn sm ghost" data-act="q-add" data-kind="discount">+ Discount</button></div>
        <div class="q-foot"><div class="grid"><label class="f"><span class="fl">Valid until</span><input type="date" data-k="valid_until" value="${esc(d.valid_until || '')}"><span class="help">Empty: set automatically when sent</span></label>
          <label class="f wide"><span class="fl">Note to customer (shown on the quotation)</span><textarea data-k="customer_note" rows="3">${esc(d.customer_note || '')}</textarea></label>
          <label class="f wide"><span class="fl">Internal note <span class="tag">internal</span></span><textarea data-k="internal_note" rows="2">${esc(d.internal_note || '')}</textarea></label></div>
          <div id="qTotals"></div></div></div>
        <div class="actions end"><button type="button" class="btn ghost danger-t" data-act="q-delete">Delete draft</button>${print}<button type="button" class="btn ghost" data-act="q-save">Save draft</button><button type="button" class="btn ghost" data-act="q-accept">Record customer approval</button><button type="button" class="btn" data-act="q-send">Save and send to customer</button></div>`;
    }
    return `${tabs}${meta}<div class="table-wrap"><table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Unit cost <span class="tag">internal</span></th><th class="n">Amount</th></tr></thead><tbody>
      ${q.items.map(it => `<tr><td>${esc(it.description)} <span class="muted fine">${esc(KINDS.find(k => k[0] === it.kind)?.[1] || it.kind)}</span></td><td class="n">${it.qty}</td><td class="n">${money(it.unit_price)}</td><td class="n muted">${money(it.unit_cost)}</td><td class="n">${it.kind === 'discount' ? '-' : ''}${money(round2(it.qty * it.unit_price))}</td></tr>`).join('')}</tbody></table></div>
      <div class="q-foot"><div>${q.customer_note ? `<p class="fl">Note to customer</p><p class="pre">${esc(q.customer_note)}</p>` : ''}${q.internal_note ? `<p class="fl">Internal note <span class="tag">internal</span></p><p class="pre">${esc(q.internal_note)}</p>` : ''}</div>
      ${totalsHtml({ subtotal: q.subtotal, charges: q.charges_total, discount: q.discount_total, total: q.total, cost: q.cost_total, profit: q.profit }, q.currency)}</div>
      <div class="actions end">${print}${wB ? `<button type="button" class="btn ghost" data-act="q-new">New version from this one</button>${q.status === 'sent' ? '<button type="button" class="btn" data-act="q-accept">Record customer approval</button>' : ''}` : ''}</div>`;
  }

  function draw() {
    const aq = active(), balance = aq ? round2(aq.total - b.paid) : null, c = b.customer;
    const dests = b.items.filter(i => i.kind === 'destination'), acts = b.items.filter(i => i.kind === 'activity');
    setView(`${pageHead(b.reference, `<a href="#/bookings">← Bookings</a> · ${esc(b.type_label)} · created ${fmtDateTime(b.created_at)} ${statusBadge(b.status, b.status_label)}`,
      `<a class="btn ghost" target="_blank" rel="noopener" href="${API}print/booking/${b.id}">Print booking sheet</a><a class="btn ghost" href="${API}bookings/${b.id}/export.json">Download JSON</a>${del ? '<button type="button" class="btn ghost danger-t" data-act="b-delete">Delete booking</button>' : ''}`)}
    <div class="cols"><div class="col-main">
      <section class="card"><h2>Trip summary</h2>${summaryRows(b)}
        ${dests.length ? `<h3>Destinations (in order)</h3><ol class="mini">${dests.map(i => `<li><b>${esc(i.label)}</b> · ${i.nights} night${i.nights === 1 ? '' : 's'}${i.notes ? `<br><span class="muted">${esc(i.notes)}</span>` : ''}</li>`).join('')}</ol>` : ''}
        ${acts.length ? `<h3>Activities</h3><p>${acts.map(i => `<span class="chip">${esc(i.label)}</span>`).join(' ')}</p>` : ''}
        ${b.special_requests ? `<h3>Additional requests</h3><p class="pre">${esc(b.special_requests)}</p>` : ''}
        <p class="muted fine">Estimate shown to the customer at submission: ${money(b.estimate_total)} ${esc(b.currency)}</p></section>

      ${(b.details || {}).plan_request ? `<section class="card"><h2>Plan the customer built</h2><p class="muted fine">Sent from the Trip planner on the main website.</p><p class="pre">${esc(b.details.plan_request)}</p></section>` : ''}
      ${b.type === 'custom' ? planHtml() : ''}

      <section class="card"><h2>Quotations</h2>${quotationHtml()}</section>

      <section class="card"><h2>Payments</h2>
        <div class="tiles sm"><div class="tile"><span>Quoted</span><b>${aq ? money(aq.total) : '–'}</b></div><div class="tile"><span>Paid</span><b>${money(b.paid)}</b></div><div class="tile${balance > 0 ? ' warn' : ''}"><span>Balance due</span><b>${balance == null ? '–' : money(Math.max(0, balance))}</b></div></div>
        ${aq ? '' : '<p class="muted fine">The balance appears once a quotation has been sent or accepted. No payment gateway is configured: record payments received by bank transfer, cash or card here.</p>'}
        ${b.payments.length ? table([{ h: 'Date', r: p => fmtDate(p.paid_at) }, { h: 'Method', r: p => esc(p.method) }, { h: 'Reference', r: p => esc(p.reference) }, { h: 'Note', r: p => esc(p.note) }, { h: 'Recorded by', r: p => esc(p.recorded_by) }, { h: 'Amount', n: 1, r: p => `<b>${money(p.amount)}</b>${p.amount < 0 ? ' <span class="muted fine">refund</span>' : ''}` },
          ...(wF ? [{ h: '', n: 1, r: p => `<button type="button" class="icon" data-act="pay-del" data-id="${p.id}" aria-label="Delete payment">&times;</button>` }] : [])], b.payments) : '<p class="muted">No payments recorded.</p>'}
        ${wF ? `<form data-form="pay" class="grid g4 sub-form" novalidate><label class="f"><span class="fl">Amount (${esc(b.currency)}) <i>*</i></span><input name="amount" type="number" step="0.01" required><span class="help">Negative = refund</span></label><label class="f"><span class="fl">Date <i>*</i></span><input name="paid_at" type="date" value="${today()}" max="${today()}" required></label>
          <label class="f"><span class="fl">Method</span><input name="method" list="payMethods" placeholder="Bank transfer"><datalist id="payMethods"><option>Bank transfer</option><option>Cash</option><option>Card</option><option>Online transfer</option></datalist></label><label class="f"><span class="fl">Reference</span><input name="reference"></label>
          <label class="f wide"><span class="fl">Note</span><input name="note"></label><div class="actions end wide"><button type="submit" class="btn sm">Record payment</button></div></form>` : ''}</section>

      <section class="card"><h2>Documents</h2>
        ${b.documents.length ? table([{ h: 'File', r: d => `<a href="${API}documents/${d.id}/download">${esc(d.original_name)}</a>` }, { h: 'Size', r: d => fmtSize(d.size) }, { h: 'Uploaded by', r: d => esc(d.uploaded_by) }, { h: 'Date', r: d => fmtDate(d.created_at) },
          ...(wB ? [{ h: '', n: 1, r: d => `<button type="button" class="icon" data-act="doc-del" data-id="${d.id}" aria-label="Delete document">&times;</button>` }] : [])], b.documents) : '<p class="muted">No documents attached.</p>'}
        ${wB ? '<div class="actions"><label class="btn sm ghost">Attach a file…<input type="file" data-on="doc" hidden accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp,.txt,.rtf"></label></div>' : ''}</section>
    </div><aside class="col-side">
      <section class="card"><h2>Status</h2><p>${statusBadge(b.status, b.status_label)}</p>
        ${wB ? `<form data-form="status" novalidate><label class="f"><span class="fl">Change to</span><select name="status">${state.me.statuses.map(([k, l]) => `<option value="${k}"${k === b.status ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label><label class="f"><span class="fl">Note (optional)</span><input name="note" maxlength="500"></label><div class="actions end"><button type="submit" class="btn sm">Update status</button></div></form>` : ''}</section>
      <section class="card"><h2>Customer</h2><p><a href="#/customers/${c.id}"><b>${esc(c.name)}</b></a><br><a href="mailto:${esc(c.email)}">${esc(c.email)}</a>${c.phone ? `<br>${esc(c.phone)}` : ''}${c.country ? `<br>${esc(c.country)}` : ''}</p>${c.notes ? `<p class="pre muted fine">${esc(c.notes)}</p>` : ''}</section>
      <section class="card"><h2>Notes</h2>
        ${wB ? '<form data-form="note" novalidate><label class="f"><span class="fl">Add an internal note</span><textarea name="body" rows="3" required></textarea></label><div class="actions end"><button type="submit" class="btn sm">Add note</button></div></form>' : ''}
        ${b.notes.length ? b.notes.map(n => `<div class="note${n.from_customer ? ' cust' : ''}"><div class="fine"><b>${esc(n.author)}</b>${n.from_customer ? ' <span class="badge warn">Customer message</span>' : ''} · ${fmtDateTime(n.created_at)}</div><div class="pre">${esc(n.body)}</div></div>`).join('') : '<p class="muted">No notes yet.</p>'}</section>
      <section class="card"><h2>Status history</h2><ul class="timeline">${b.history.map(h => `<li><b>${esc(h.to_label)}</b><div class="fine muted">${fmtDateTime(h.created_at)} · ${esc(h.actor)}</div>${h.note ? `<div class="fine">${esc(h.note)}</div>` : ''}</li>`).join('')}</ul></section>
    </aside></div>`, H);
    liveTotals();
  }

  const saveDraft = async () => { const q = selected(), d = collect(); draft = d; return api(`quotations/${q.id}`, { method: 'PUT', body: payload(d) }); };
  const H = {
    'q-sel': el => { draft = null; selId = Number(el.dataset.id); draw(); },
    'input:q': liveTotals, 'change:q': liveTotals,
    'q-add': el => { draft = collect(); draft.items.push({ kind: el.dataset.kind, description: el.dataset.kind === 'discount' ? 'Discount' : el.dataset.kind === 'charge' ? 'Additional charge' : '', qty: 1, unit_price: 0, unit_cost: 0 }); draw(); $$('.q-row').pop()?.querySelector('[data-k=description]').focus(); },
    'q-del': el => { draft = collect(); draft.items.splice(Number(el.dataset.i), 1); draw(); },
    'q-save': async () => { apply(await saveDraft()); toast('Draft saved.'); },
    'q-send': async () => {
      const q = selected(); await saveDraft();
      if (!await confirmBox('Send quotation', `Send version ${q.version} to the customer? They will see it when they look up their booking, and any earlier sent version is replaced. A sent quotation can no longer be edited.`, 'Send quotation')) { apply(await api(`bookings/${id}`)); return; }
      apply(await api(`quotations/${q.id}/send`, { method: 'POST', body: {} })); toast('Quotation sent.');
    },
    'q-accept': async () => {
      const q = selected(); if (q.status === 'draft') await saveDraft();
      if (!await confirmBox('Record customer approval', `Mark version ${q.version} as approved by the customer? The booking becomes Confirmed and, for a fixed departure, seats are reserved.`, 'Record approval')) { apply(await api(`bookings/${id}`)); return; }
      apply(await api(`quotations/${q.id}/accept`, { method: 'POST', body: {} })); toast('Approval recorded.');
    },
    'q-delete': async () => { const q = selected(); if (!await confirmBox('Delete draft', `Delete draft version ${q.version}?`)) return; selId = null; apply(await api(`quotations/${q.id}`, { method: 'DELETE' })); toast('Draft deleted.'); },
    'q-new': async () => {
      const q = selected();
      const nb = await api(`bookings/${id}/quotations`, { method: 'POST', body: { items: q.items.map(({ kind, description, qty, unit_price, unit_cost }) => ({ kind, description, qty, unit_price, unit_cost })), customer_note: q.customer_note, internal_note: q.internal_note, valid_until: null } });
      selId = nb.quotations[0].id; apply(nb); toast(`Draft version ${nb.quotations[0].version} created.`);
    },
    'input:pl': () => { collectPlan(); },
    'pl-add': planEdit(() => planDraft.days.push({ label: `Day ${planDraft.days.length + 1}`, title: '', text: '' })),
    'pl-del': planEdit(i => planDraft.days.splice(i, 1)),
    'pl-up': planEdit(i => { if (i > 0) [planDraft.days[i - 1], planDraft.days[i]] = [planDraft.days[i], planDraft.days[i - 1]]; }),
    'pl-down': planEdit(i => { if (i < planDraft.days.length - 1) [planDraft.days[i + 1], planDraft.days[i]] = [planDraft.days[i], planDraft.days[i + 1]]; }),
    'pl-fill': async () => {
      const cur = collectPlan();
      if (!b.items.some(i => i.kind === 'destination')) return toast('This request has no destinations to start from. Add the days yourself.', 'err');
      if (cur.days.length && !await confirmBox('Fill from the request', 'Replace the plan you have written with a fresh draft from the customer\'s request?', 'Replace')) return;
      const y = scrollY; planDraft = planFromRequest(); draw(); scrollTo(0, y); toast('Draft created. Edit it, then save.');
    },
    'pl-save': async () => { const y = scrollY; await savePlan(); draw(); scrollTo(0, y); toast('Plan saved.'); },
    'pl-preview': async () => {
      await savePlan(); const m = await api(`bookings/${id}/plan/email`);
      openModal('Email preview', `<p class="fine muted">To: ${esc(m.to)}<br>Subject: ${esc(m.subject)}</p><p class="pre" id="mailText" style="max-height:55vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:10px;background:#fff">${esc(m.text)}</p><div class="actions end"><button type="button" class="btn ghost" data-act="copy">Copy text</button><button type="button" class="btn" data-act="modal-close">Close</button></div>`,
        { copy: async () => { try { await navigator.clipboard.writeText(m.text); toast('Email text copied.'); } catch { toast('Could not copy. Select the text instead.', 'err'); } }, 'modal-close': closeModal }, { wide: true });
    },
    'pl-send': async () => {
      await savePlan(); const m = await api(`bookings/${id}/plan/email`);
      if (!await confirmBox('Email plan to customer', `Send this plan by email to ${m.to}? They will also see it under "My booking".`, 'Send email')) { draw(); return; }
      apply(await api(`bookings/${id}/plan/send`, { method: 'POST', body: { via: 'server' } })); toast(`Plan emailed to ${m.to}.`);
    },
    'pl-mailto': async () => { await savePlan(); const m = await api(`bookings/${id}/plan/email`); draw(); location.href = `mailto:${encodeURIComponent(m.to)}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.text)}`; },
    'pl-manual': async () => {
      await savePlan(); const m = await api(`bookings/${id}/plan/email`);
      if (!await confirmBox('Mark as sent', `Record that you emailed this plan to ${m.to} from your own email app? The customer will then see the plan under "My booking". Nothing is sent by this step.`, 'Mark as sent')) { draw(); return; }
      apply(await api(`bookings/${id}/plan/send`, { method: 'POST', body: { via: 'manual' } })); toast('Recorded as sent.');
    },
    'submit:status': async f => { apply(await api(`bookings/${id}/status`, { method: 'POST', body: { status: f.elements.status.value, note: f.elements.note.value } })); toast('Status updated.'); },
    'submit:note': async f => { apply(await api(`bookings/${id}/notes`, { method: 'POST', body: { body: f.elements.body.value } })); toast('Note added.'); },
    'submit:pay': async f => { const e = f.elements; apply(await api(`bookings/${id}/payments`, { method: 'POST', body: { amount: e.amount.value === '' ? '' : Number(e.amount.value), paid_at: e.paid_at.value, method: e.method.value, reference: e.reference.value, note: e.note.value } })); toast('Payment recorded.'); },
    'pay-del': async el => { if (!await confirmBox('Delete payment', 'Remove this payment record? The booking status is recalculated.')) return; apply(await api(`payments/${el.dataset.id}`, { method: 'DELETE' })); toast('Payment removed.'); },
    'doc-del': async el => { if (!await confirmBox('Delete document', 'Permanently delete this file?')) return; await api(`documents/${el.dataset.id}`, { method: 'DELETE' }); apply(await api(`bookings/${id}`)); toast('Document deleted.'); },
    'change:doc': async el => { if (!el.files[0]) return; apply(await upload(`bookings/${id}/documents`, el.files[0])); toast('File attached.'); },
    'b-delete': async () => { if (!await confirmBox('Delete booking', `Permanently delete ${b.reference} with its quotations, payments, notes and documents? This cannot be undone.`)) return; await api(`bookings/${id}`, { method: 'DELETE' }); toast('Booking deleted.'); go('#/bookings'); },
  };
  draw();
}
