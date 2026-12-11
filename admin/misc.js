// Dashboard, customers, documents, quotations, payments, reports, settings and "my account".
import { api, API, esc, can, money, fmtDate, fmtDateTime, fmtSize, statusBadge, qs, toast, fields, readFields, setView, confirmBox, pageHead, table, loading, $, $$, state } from './core.js';
import { bookingCols, presetStatus, GROUPS } from './bookings.js';

export async function dashboard() {
  loading();
  const d = await api('dashboard'), cols = bookingCols();
  const tile = (label, value, href, cls = '', preset = '') => `<a class="tile ${cls}" href="${href}"${preset ? ` data-act="preset" data-s="${preset}"` : ''}><span>${esc(label)}</span><b>${value}</b></a>`;
  setView(`${pageHead('Dashboard', `Signed in as ${esc(state.me.user.name)}`)}
    <div class="tiles">${tile('Need your action', d.needs_action, '#/bookings', d.needs_action ? 'warn' : '', GROUPS[0][0])}${tile('Awaiting customer', d.awaiting_customer, '#/bookings', '', GROUPS[1][0])}${tile('New this week', d.new_this_week, '#/bookings')}
      ${d.received_this_month != null ? tile('Received this month', money(d.received_this_month), '#/payments') + tile('Outstanding balance', money(d.outstanding), '#/payments') : ''}</div>
    <div class="tiles sm">${Object.entries(state.me.types).map(([k, l]) => `<div class="tile"><span>${esc(l)}</span><b>${d.by_type[k] || 0}</b></div>`).join('')}</div>
    <section class="card"><h2>Bookings by status</h2><div class="status-grid">${state.me.statuses.map(([k, l]) => `<div>${statusBadge(k, l)} <b>${d.by_status[k] || 0}</b></div>`).join('')}</div></section>
    <section class="card"><div class="card-head"><h2>Recent bookings</h2><a class="btn sm ghost" href="#/bookings">All bookings</a></div>${table(cols, d.recent, { emptyMsg: 'No bookings yet. New requests from the booking site appear here.' })}</section>
    <div class="cols even">
      <section class="card"><h2>Upcoming arrivals (next 45 days)</h2>${table([cols[0], cols[2], cols[3], cols[6]], d.upcoming, { emptyMsg: 'No confirmed arrivals in the next 45 days.' })}</section>
      <section class="card"><h2>Upcoming package departures</h2>${table([{ h: 'Departure', r: r => fmtDate(r.start_date) }, { h: 'Package', r: r => `<a href="#/packages/${r.package_id}">${esc(r.title)}</a>` }, { h: 'Seats left', n: 1, r: r => `${r.seats_left} of ${r.capacity}` }], d.departures, { emptyMsg: 'No open departures scheduled.' })}</section>
    </div>
    <section class="card"><h2>Latest customer messages</h2>${d.customer_messages.length ? d.customer_messages.map(m => `<div class="note cust"><div class="fine"><a href="#/bookings/${m.booking_id}"><b>${esc(m.reference)}</b></a> · ${fmtDateTime(m.created_at)}</div><div class="pre">${esc(m.body)}</div></div>`).join('') : '<p class="muted">No messages from customers.</p>'}</section>`, { preset: el => { presetStatus(el.dataset.s); location.hash = '#/bookings'; } });
}

export async function customers() {
  let q = '';
  const load = async () => {
    const rows = await api('customers' + qs({ q }));
    $('#custList').innerHTML = `<p class="muted fine">${rows.length} customer${rows.length === 1 ? '' : 's'}</p>` + table([
      { h: 'Customer', r: r => `<a href="#/customers/${r.id}"><b>${esc(r.name)}</b></a><br><span class="muted fine">${esc(r.email)}</span>` }, { h: 'Phone', r: r => esc(r.phone) }, { h: 'Country', r: r => esc(r.country) },
      { h: 'Bookings', n: 1, r: r => r.bookings }, { h: 'Paid', n: 1, r: r => money(r.paid) }, { h: 'Last booking', r: r => fmtDate(r.last_booking_at) },
    ], rows, { emptyMsg: q ? 'No customers match.' : 'No customers yet.' });
  };
  setView(`${pageHead('Customers', 'Customer profiles are created automatically from booking requests.')}
    <form class="toolbar" data-form="search" novalidate><input type="search" name="q" placeholder="Name, email or phone" aria-label="Search"><button type="submit" class="btn sm">Search</button></form><div id="custList"><div class="empty">Loading…</div></div>`,
    { 'submit:search': async f => { q = f.elements.q.value.trim(); await load(); } });
  await load();
}

const CUST = [{ k: 'name', label: 'Name', req: 1 }, { k: 'email', label: 'Email', type: 'email', req: 1 }, { k: 'phone', label: 'Phone' }, { k: 'country', label: 'Country' }, { k: 'notes', label: 'Internal notes', type: 'textarea', wide: 1, rows: 4 }];
export async function customerDetail(id) {
  loading();
  const c = await api(`customers/${id}`), w = can('bookings', 'write');
  setView(`${pageHead(c.name, `<a href="#/customers">← Customers</a> · customer since ${fmtDate(c.created_at)}`)}
    <section class="card"><h2>Contact details</h2><form data-form="cust" class="grid" novalidate><fieldset class="contents"${w ? '' : ' disabled'}>${fields(CUST, c)}</fieldset>${w ? '<div class="actions end wide"><button type="submit" class="btn">Save</button></div>' : ''}</form></section>
    <section class="card"><h2>Bookings</h2>${table(bookingCols().filter((x, i) => i !== 2), c.bookings, { emptyMsg: 'No bookings.' })}</section>`,
    { 'submit:cust': async f => { await api(`customers/${id}`, { method: 'PUT', body: readFields(f, CUST) }); toast('Customer saved.'); } });
}

export async function documents() {
  let q = '';
  const load = async () => {
    const rows = await api('documents' + qs({ q }));
    $('#docList').innerHTML = `<p class="muted fine">${rows.length} document${rows.length === 1 ? '' : 's'}</p>` + table([
      { h: 'File', r: r => `<a href="${API}documents/${r.id}/download">${esc(r.original_name)}</a><br><span class="muted fine">${esc(r.mime)}</span>` }, { h: 'Size', r: r => fmtSize(r.size) },
      { h: 'Booking', r: r => `<a href="#/bookings/${r.booking_id}"><b>${esc(r.reference)}</b></a>` }, { h: 'Customer', r: r => esc(r.customer_name) }, { h: 'Uploaded by', r: r => esc(r.uploaded_by) }, { h: 'Date', r: r => fmtDate(r.created_at) },
    ], rows, { emptyMsg: q ? 'No documents match.' : 'No documents have been uploaded.' });
  };
  setView(`${pageHead('Documents', 'Files customers attached to their requests and files added by the team. Files are stored privately and only downloadable by signed-in staff.')}
    <form class="toolbar" data-form="search" novalidate><input type="search" name="q" placeholder="File name, reference or customer" aria-label="Search"><button type="submit" class="btn sm">Search</button></form><div id="docList"><div class="empty">Loading…</div></div>`,
    { 'submit:search': async f => { q = f.elements.q.value.trim(); await load(); } });
  await load();
}

const Q_STATUS = [['draft', 'Draft', 'off'], ['sent', 'Sent', 'info'], ['accepted', 'Accepted', 'ok'], ['superseded', 'Superseded', 'off']];
export async function quotations() {
  let status = '';
  const load = async () => {
    const rows = await api('quotations' + qs({ status }));
    $('#qList').innerHTML = `<p class="muted fine">${rows.length} quotation${rows.length === 1 ? '' : 's'}</p>` + table([
      { h: 'Booking', r: r => `<a href="#/bookings/${r.booking_id}"><b>${esc(r.reference)}</b></a> <span class="muted">v${r.version}</span><br><span class="muted fine">${esc(state.me.types[r.type] || r.type)}</span>` }, { h: 'Customer', r: r => esc(r.customer_name) },
      { h: 'Status', r: r => { const s = Q_STATUS.find(x => x[0] === r.status); return `<span class="badge ${s?.[2] || 'off'}">${esc(s?.[1] || r.status)}</span>`; } },
      { h: 'Total', n: 1, r: r => `<b>${money(r.total)}</b>` }, { h: 'Cost (internal)', n: 1, r: r => `<span class="muted">${money(r.cost_total)}</span>` }, { h: 'Profit (internal)', n: 1, r: r => `<span class="muted">${money(r.profit)}</span>` },
      { h: 'Valid until', r: r => fmtDate(r.valid_until) }, { h: 'Created', r: r => `${fmtDate(r.created_at)}<br><span class="muted fine">${esc(r.created_by)}</span>` },
      { h: '', n: 1, r: r => `<a class="btn sm ghost" target="_blank" rel="noopener" href="${API}print/quotation/${r.id}">Print</a>` },
    ], rows, { emptyMsg: 'No quotations.' });
  };
  setView(`${pageHead('Quotations', 'Every quotation version across all bookings. Open the booking to edit, send or revise.')}
    <div class="toolbar"><select data-on="st" aria-label="Status"><option value="">All statuses</option>${Q_STATUS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div><div id="qList"><div class="empty">Loading…</div></div>`,
    { 'change:st': async el => { status = el.value; await load(); } });
  await load();
}

export async function payments() {
  const f = { from: '', to: '' };
  const load = async () => {
    const rows = await api('payments' + qs(f)), total = rows.reduce((s, r) => s + r.amount, 0);
    $('#payList').innerHTML = `<div class="tiles sm"><div class="tile"><span>Payments listed</span><b>${rows.length}</b></div><div class="tile"><span>Net received</span><b>${money(total)}</b></div></div>` + table([
      { h: 'Date', r: r => fmtDate(r.paid_at) }, { h: 'Booking', r: r => `<a href="#/bookings/${r.booking_id}"><b>${esc(r.reference)}</b></a>` }, { h: 'Customer', r: r => esc(r.customer_name) },
      { h: 'Method', r: r => esc(r.method) }, { h: 'Reference', r: r => esc(r.reference) }, { h: 'Recorded by', r: r => esc(r.recorded_by) }, { h: 'Amount', n: 1, r: r => `<b>${money(r.amount)}</b>${r.amount < 0 ? ' <span class="muted fine">refund</span>' : ''}` },
    ], rows, { emptyMsg: 'No payments in this period.' });
  };
  setView(`${pageHead('Payments', 'Payments are recorded by the team on each booking. No online payment gateway is configured.')}
    <form class="toolbar" data-form="range" novalidate><label class="inline">From <input type="date" name="from"></label><label class="inline">to <input type="date" name="to"></label><button type="submit" class="btn sm">Apply</button></form><div id="payList"><div class="empty">Loading…</div></div>`,
    { 'submit:range': async form => { f.from = form.elements.from.value; f.to = form.elements.to.value; await load(); } });
  await load();
}

export async function reports() {
  const f = { from: '', to: '' };
  const bars = (rows, key, label, fmt) => { const max = Math.max(1, ...rows.map(r => Math.abs(r[key]))); return rows.length ? `<div class="bars">${rows.map(r => `<div class="bar-row"><span class="bar-l">${esc(label(r))}</span><span class="bar-t"><span class="bar" style="width:${Math.max(0, 100 * r[key] / max).toFixed(1)}%"></span></span><span class="bar-v">${fmt(r[key])}</span></div>`).join('')}</div>` : '<p class="muted">No data in this period.</p>'; };
  const load = async () => {
    const r = await api('reports' + qs(f)), t = r.totals, m = v => money(v, r.currency.symbol);
    const monthName = s => new Date(s + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    $('#repBody').innerHTML = `<p class="muted fine">${fmtDate(r.from)} to ${fmtDate(r.to)} · requests counted by creation date, payments by payment date · amounts in ${esc(r.currency.code)}</p>
      <div class="tiles"><div class="tile"><span>Requests</span><b>${t.requests}</b></div><div class="tile"><span>Confirmed</span><b>${t.confirmed}</b></div><div class="tile"><span>Conversion</span><b>${t.conversion}%</b></div>
        <div class="tile"><span>Confirmed value</span><b>${m(t.value)}</b></div><div class="tile"><span>Supplier cost</span><b>${m(t.cost)}</b></div><div class="tile"><span>Gross profit</span><b>${m(t.profit)}</b></div><div class="tile"><span>Payments received</span><b>${m(t.received)}</b></div></div>
      <section class="card"><h2>By booking type</h2>${table([{ h: 'Type', r: x => `<b>${esc(x.label)}</b>` }, { h: 'Requests', n: 1, r: x => x.requests }, { h: 'Confirmed', n: 1, r: x => x.confirmed }, { h: 'Value', n: 1, r: x => m(x.value) }, { h: 'Cost', n: 1, r: x => m(x.cost) }, { h: 'Profit', n: 1, r: x => m(x.profit) }], r.by_type)}</section>
      <div class="cols even"><section class="card"><h2>Confirmed value by month</h2>${bars(r.by_month, 'value', x => monthName(x.month), m)}</section>
        <section class="card"><h2>Payments received by month</h2>${bars(r.by_month, 'received', x => monthName(x.month), m)}</section></div>
      <section class="card"><h2>Monthly detail</h2>${table([{ h: 'Month', r: x => monthName(x.month) }, { h: 'Requests', n: 1, r: x => x.requests }, { h: 'Confirmed', n: 1, r: x => x.confirmed }, { h: 'Value', n: 1, r: x => m(x.value) }, { h: 'Profit', n: 1, r: x => m(x.profit) }, { h: 'Received', n: 1, r: x => m(x.received) }], r.by_month, { emptyMsg: 'No activity in this period.' })}</section>
      <div class="cols even"><section class="card"><h2>Requests by status</h2>${bars(r.by_status.filter(x => x.n), 'n', x => x.label, v => v)}</section>
        <section class="card"><h2>Top packages</h2>${table([{ h: 'Package', r: x => esc(x.name) }, { h: 'Confirmed', n: 1, r: x => x.bookings }, { h: 'Value', n: 1, r: x => m(x.value) }], r.top_packages, { emptyMsg: 'No confirmed package bookings.' })}
          <h2 style="margin-top:18px">Vehicle days (confirmed)</h2>${table([{ h: 'Vehicle', r: x => esc(x.name) }, { h: 'Bookings', n: 1, r: x => x.bookings }, { h: 'Days', n: 1, r: x => x.days }], r.vehicles, { emptyMsg: 'No confirmed vehicle days.' })}</section></div>`;
  };
  setView(`${pageHead('Reports and revenue', 'Confirmed value and profit use each booking\'s accepted (or latest sent) quotation. Profit is only as accurate as the supplier costs entered.')}
    <form class="toolbar" data-form="range" novalidate><label class="inline">From <input type="date" name="from"></label><label class="inline">to <input type="date" name="to"></label><button type="submit" class="btn sm">Apply</button><span class="muted fine">Default: last 12 months</span></form><div id="repBody"><div class="empty">Loading…</div></div>`,
    { 'submit:range': async form => { f.from = form.elements.from.value; f.to = form.elements.to.value; await load(); } });
  await load();
}

const SET_A = [
  { k: 'company_name', label: 'Company name', req: 1 }, { k: 'contact_email', label: 'Contact email', type: 'email' }, { k: 'contact_phone', label: 'Contact phone' }, { k: 'whatsapp', label: 'WhatsApp number', help: 'Digits with country code' },
  { k: 'main_site_url', label: 'Main website address', ph: 'https://…', help: 'Used for the "back to website" link' }, { k: 'reference_prefix', label: 'Booking reference prefix', help: '2 to 6 letters or digits' },
];
const SET_B = [
  { k: 'min_lead_days', label: 'Minimum notice for custom tours and vehicles (days)', type: 'number', min: 0, max: 365 }, { k: 'quote_valid_days', label: 'Quotation validity (days)', type: 'number', min: 1, max: 365 },
  { k: 'inquiry_reply_hours', label: 'Reply time promised for Trip planner inquiries (hours)', type: 'number', min: 1, max: 168, help: 'Shown to the customer: "we will email your plan within … hours"' },
  { k: 'max_travellers_custom', label: 'Maximum travellers on a custom tour', type: 'number', min: 1, max: 60 }, { k: 'upload_max_mb', label: 'Maximum upload size (MB)', type: 'number', min: 1, max: 25 }, { k: 'upload_max_files', label: 'Maximum files per request', type: 'number', min: 1, max: 20 },
];
const SET_C = [
  { k: 'child_policy', label: 'Child policy (shown to customers)', type: 'textarea', wide: 1, rows: 2 }, { k: 'payment_instructions', label: 'Payment instructions (shown on quotations)', type: 'textarea', wide: 1, rows: 4 }, { k: 'terms', label: 'Booking terms note', type: 'textarea', wide: 1, rows: 3 },
  { k: 'vehicle_inclusions', label: 'Vehicle booking inclusions', type: 'lines', rows: 11 }, { k: 'vehicle_exclusions', label: 'Vehicle booking exclusions', type: 'lines', rows: 11 },
];
const GUIDE = [
  { k: 'g_enabled', label: 'Offer a tour guide service on packages', type: 'check', wide: 1 },
  { k: 'g_default_mode', label: 'On all packages (unless a package has its own choice)', type: 'select', wide: 1, options: [['optional', 'Optional: the customer can add a guide when booking'], ['included', 'Always included: the guiding fee is added to every booking'], ['none', 'Not offered, except on packages that switch it on']] },
  { k: 'g_fee', label: 'Guiding fee (selling)', type: 'money' }, { k: 'g_cost', label: 'Guide cost (internal)', type: 'money' },
  { k: 'g_unit', label: 'Fee is charged', type: 'select', options: [['per_day', 'Per guide per day'], ['per_booking', 'Per guide for the whole trip'], ['per_person_per_day', 'Per traveller per day']] },
  { k: 'g_max_group', label: 'Travellers per guide', type: 'number', min: 0, max: 60, help: 'A larger group gets a second guide. 0 = one guide for any group' },
  { k: 'g_languages', label: 'Guide languages', type: 'lines', rows: 4, help: 'One per line. The customer picks one; the first is the default' },
  { k: 'g_description', label: 'Text shown to customers', type: 'textarea', rows: 4, ph: 'e.g. A licensed national guide travels with you for the whole tour.' },
];
const guideValues = g => Object.fromEntries(Object.entries(g || {}).map(([k, v]) => ['g_' + k, v]));
export async function settings() {
  loading();
  const s = await api('settings'), w = can('settings', 'write');
  let cur = s.display_currencies.map(c => ({ ...c }));
  const curRows = () => cur.length ? `<div class="table-wrap"><table class="edit"><thead><tr><th>Code</th><th>Symbol</th><th>Rate (per 1 ${esc(s.currency.code)})</th><th></th></tr></thead><tbody>${cur.map((c, i) => `<tr class="cur-row"><td><input data-k="code" value="${esc(c.code)}" maxlength="3" placeholder="EUR" aria-label="Currency code"></td><td><input data-k="symbol" value="${esc(c.symbol)}" maxlength="5" placeholder="€" aria-label="Symbol"></td><td><input data-k="rate" type="number" step="any" min="0" value="${esc(c.rate)}" aria-label="Rate" class="num"></td><td><button type="button" class="icon" data-act="cur-del" data-i="${i}" aria-label="Remove currency">&times;</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No extra currencies. Customers see prices in the base currency only.</p>';
  const collectCur = () => { cur = $$('.cur-row').map(r => ({ code: r.querySelector('[data-k=code]').value.trim(), symbol: r.querySelector('[data-k=symbol]').value.trim(), rate: r.querySelector('[data-k=rate]').value === '' ? '' : Number(r.querySelector('[data-k=rate]').value) })); };
  setView(`${pageHead('Travel booking settings', 'Business information and rules used across the booking site, quotations and pricing.')}
    <form data-form="settings" novalidate><fieldset${w ? '' : ' disabled'}>
      <section class="card"><h2>Company and contact</h2><div class="grid">${fields(SET_A, s)}</div></section>
      <section class="card"><h2>Currency</h2><div class="grid g4">${fields([{ k: 'cur_code', label: 'Base currency code', req: 1 }, { k: 'cur_symbol', label: 'Symbol', req: 1 }], { cur_code: s.currency.code, cur_symbol: s.currency.symbol })}</div>
        <p class="muted fine">All prices, quotations and payments are stored in the base currency. Display currencies let customers see an approximate conversion using the rate you enter here.</p>
        <div class="card-head"><h3>Display currencies</h3><button type="button" class="btn sm ghost" data-act="cur-add">Add currency</button></div><div id="curRows">${curRows()}</div></section>
      <section class="card"><h2>Booking rules and uploads</h2><div class="grid">${fields(SET_B, s)}</div></section>
      <section class="card" id="guideSet"><div class="card-head"><h2>Guide service</h2>${w ? '<button type="button" class="btn sm ghost" data-act="guide-all">Apply to all packages</button>' : ''}</div>
        <p class="muted fine">One guiding fee for every fixed package. A package can still be given its own choice or its own fee in the package editor; "Apply to all packages" removes those and makes every package follow what is saved here. The cost is internal and never shown to customers.</p>
        <div class="grid">${fields(GUIDE, guideValues(s.guide))}</div></section>
      <section class="card"><h2>Payments</h2><div class="callout">No online payment gateway is configured. Customers send booking requests, you send a quotation, and a booking is confirmed when the quotation is approved. Payments are recorded manually on each booking; nothing is ever shown as paid unless a team member records it.</div></section>
      <section class="card"><h2>Customer-facing text</h2><div class="grid">${fields(SET_C, s)}</div></section>
      ${w ? '<div class="actions end"><button type="submit" class="btn">Save settings</button></div>' : ''}
    </fieldset></form>`, {
    'cur-add': () => { collectCur(); cur.push({ code: '', symbol: '', rate: '' }); $('#curRows').innerHTML = curRows(); },
    'cur-del': el => { collectCur(); cur.splice(Number(el.dataset.i), 1); $('#curRows').innerHTML = curRows(); },
    'guide-all': async () => {
      if (!await confirmBox('Apply to all packages', 'Make every package follow the saved guide setting? Each package\'s own guide choice and own guide fee are removed. Save the settings first if you changed them.', 'Apply to all')) return;
      const r = await api('settings/guide/apply-all', { method: 'POST' }); toast(`${r.packages} package${r.packages === 1 ? '' : 's'} now follow the guide setting.`);
    },
    'submit:settings': async f => {
      collectCur();
      const g = readFields(f, GUIDE);
      const body = { ...readFields(f, [...SET_A, ...SET_B, ...SET_C]), guide: { enabled: g.g_enabled, default_mode: g.g_default_mode, fee: g.g_fee ?? 0, cost: g.g_cost ?? 0, unit: g.g_unit, max_group: g.g_max_group ?? 0, languages: g.g_languages, description: g.g_description }, currency: { code: f.elements.cur_code.value.trim(), symbol: f.elements.cur_symbol.value.trim() }, display_currencies: cur };
      const saved = await api('settings', { method: 'PUT', body });
      state.me.currency = saved.currency; toast('Settings saved.');
    },
  });
}

export function account() {
  const u = state.me.user;
  setView(`${pageHead('My account', `${esc(u.name)} · ${esc(u.email)} · role: ${esc(u.role)}`)}
    <section class="card narrow"><h2>Change my password</h2><form data-form="pw" class="grid one" novalidate>
      ${fields([{ k: 'current', label: 'Current password', type: 'password', req: 1 }, { k: 'password', label: 'New password', type: 'password', req: 1, help: 'At least 10 characters' }, { k: 'confirm', label: 'Repeat new password', type: 'password', req: 1 }])}
      <div class="actions end"><button type="submit" class="btn">Change password</button></div></form></section>`, {
    'submit:pw': async f => {
      const e = f.elements;
      if (e.password.value !== e.confirm.value) { toast('The two new passwords do not match.', 'err'); return; }
      await api('me/password', { method: 'POST', body: { current: e.current.value, password: e.password.value } });
      f.reset(); toast('Password changed.');
    },
  });
}
