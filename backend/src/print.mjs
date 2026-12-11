// Printable HTML documents: the customer quotation (no internal figures) and the internal booking sheet.
import { esc, round2 } from './util.mjs';
import { STATUS_LABEL, TYPE_LABEL } from './db.mjs';

const money = (n, cur) => `${cur} ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Printed documents show timestamps in the business time zone (BUSINESS_TZ in .env, Sri Lanka by default), plain dates as they are.
const TZ = process.env.BUSINESS_TZ || 'Asia/Colombo';
const fmtDate = s => { if (!s) return ''; const stamp = String(s).length > 10; return new Date(stamp ? s : s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: stamp ? TZ : 'UTC' }); };

const page = (title, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>
*{box-sizing:border-box}body{font:14px/1.5 'Segoe UI',system-ui,sans-serif;color:#24302c;margin:0;background:#f4efe3}
.sheet{max-width:820px;margin:24px auto;background:#fff;padding:40px 44px;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.08)}
header{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #1f6f6b;padding-bottom:16px;margin-bottom:20px}
h1{font-size:22px;margin:0;color:#1f6f6b}h2{font-size:14px;text-transform:uppercase;letter-spacing:.08em;color:#6b6c5f;margin:22px 0 8px}
.muted{color:#6b6c5f}.right{text-align:right}table{width:100%;border-collapse:collapse}th,td{padding:7px 8px;border-bottom:1px solid #e6dfcf;text-align:left;vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#6b6c5f}td.n,th.n{text-align:right;white-space:nowrap}
.tot td{border:0;padding:4px 8px}.grand td{font-weight:700;font-size:16px;border-top:2px solid #24302c;padding-top:8px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 28px}.grid div{padding:3px 0}.grid b{display:inline-block;min-width:120px;color:#6b6c5f;font-weight:500}
.note{background:#f7f3e8;border-radius:8px;padding:12px 14px;white-space:pre-wrap}.bar{max-width:820px;margin:16px auto 0;display:flex;gap:8px;justify-content:flex-end}
button{font:inherit;padding:8px 16px;border-radius:999px;border:0;background:#1f6f6b;color:#fff;cursor:pointer}
@media print{body{background:#fff}.sheet{box-shadow:none;margin:0;padding:0;max-width:none}.bar{display:none}}
</style></head><body><div class="bar"><button id="printBtn" type="button">Print or save as PDF</button></div><div class="sheet">${body}</div><script src="../../../../print.js"></script></body></html>`;

function summaryRows(b) {
  const d = b.details || {}, rows = [['Travel dates', `${fmtDate(b.start_date)} to ${fmtDate(b.end_date)}`], ['Travellers', `${b.adults} ${b.type === 'vehicle' ? 'passenger(s)' : 'adult(s)'}${b.children ? `, ${b.children} child(ren)` : ''}`]];
  if (d.package) rows.push(['Package', `${d.package.title} (${d.package.days} days / ${d.package.nights} nights)`]);
  if (d.accommodation?.label) rows.push(['Accommodation', d.accommodation.label]);
  if (d.accommodation?.mode) rows.push(['Accommodation', { self: 'Arranged by the customer', recommend: 'Recommendations requested', arrange: `Arranged by us${d.accommodation.tier ? ': ' + d.accommodation.tier.name : ''}${d.accommodation.rooms ? `, ${d.accommodation.rooms} room(s)` : ''}` }[d.accommodation.mode]]);
  if (d.transport?.label) rows.push(['Transport', d.transport.label]);
  if (d.extras?.length) rows.push(['Extras', d.extras.map(x => x.label).join(', ')]);
  if (d.unpriced?.length) rows.push(['To be quoted', d.unpriced.join(', ')]);
  if (d.guide) rows.push(['Guide', `${d.guide.guides > 1 ? d.guide.guides + ' guides' : d.guide.guide_name || 'Yes'}${d.guide.type ? ', ' + (d.guide.type === 'group' ? 'group guide' : 'private guide') : ''}${d.guide.language ? ', ' + d.guide.language : ''}${d.guide.included ? ' (included with the package)' : ''}`]);
  if (d.vehicle) rows.push(['Vehicle', `${d.vehicle.name}${d.vehicle.models ? ' (' + d.vehicle.models + ')' : ''}`]);
  if (d.pickup) rows.push(['Pick-up', `${fmtDate(d.pickup.date)} ${d.pickup.time}, ${d.pickup.location}`], ['Drop-off', `${fmtDate(d.dropoff.date)} ${d.dropoff.time}, ${d.dropoff.location}`], ['Billable days', d.days]);
  if (d.pace) rows.push(['Travel pace', d.pace]);
  if (d.start_location) rows.push(['Starts at', d.start_location]);
  if (d.end_location) rows.push(['Ends at', d.end_location]);
  const dests = (b.items || []).filter(i => i.kind === 'destination'), acts = (b.items || []).filter(i => i.kind === 'activity');
  if (dests.length) rows.push(['Destinations', dests.map(i => `${i.label} (${i.nights} night${i.nights === 1 ? '' : 's'})`).join(', ')]);
  if (acts.length) rows.push(['Activities', acts.map(i => i.label).join(', ') + (d.other_activities ? '; ' + d.other_activities : '')]);
  return rows.map(([k, v]) => `<div><b>${esc(k)}</b> ${esc(v)}</div>`).join('');
}
const head = (s, right) => `<header><div><h1>${esc(s.company_name)}</h1><div class="muted">${[s.contact_email, s.contact_phone].filter(Boolean).map(esc).join(' · ')}</div></div><div class="right">${right}</div></header>`;

function itemsTable(q, internal) {
  const rows = q.items.map(it => {
    const amt = round2(it.qty * it.unit_price) * (it.kind === 'discount' ? -1 : 1);
    return `<tr><td>${esc(it.description)}${it.kind === 'discount' ? ' <span class="muted">(discount)</span>' : it.kind === 'charge' ? ' <span class="muted">(additional charge)</span>' : ''}</td><td class="n">${it.qty}</td><td class="n">${money(it.unit_price, q.currency)}</td>${internal ? `<td class="n">${money(it.unit_cost, q.currency)}</td>` : ''}<td class="n">${money(amt, q.currency)}</td></tr>`;
  }).join('');
  const span = internal ? 4 : 3;
  return `<table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Unit price</th>${internal ? '<th class="n">Unit cost</th>' : ''}<th class="n">Amount</th></tr></thead><tbody>${rows}</tbody><tbody class="tot">
    <tr><td colspan="${span}" class="n">Subtotal</td><td class="n">${money(q.subtotal, q.currency)}</td></tr>
    ${q.charges_total ? `<tr><td colspan="${span}" class="n">Additional charges</td><td class="n">${money(q.charges_total, q.currency)}</td></tr>` : ''}
    ${q.discount_total ? `<tr><td colspan="${span}" class="n">Discount</td><td class="n">-${money(q.discount_total, q.currency)}</td></tr>` : ''}
    <tr class="grand"><td colspan="${span}" class="n">Total</td><td class="n">${money(q.total, q.currency)}</td></tr>
    ${internal ? `<tr><td colspan="${span}" class="n muted">Supplier cost</td><td class="n muted">${money(q.cost_total, q.currency)}</td></tr><tr><td colspan="${span}" class="n muted">Gross profit</td><td class="n muted">${money(q.profit, q.currency)}</td></tr>` : ''}</tbody></table>`;
}

/** Customer-facing quotation: selling prices only. */
export function renderQuotation(b, q, s) {
  return page(`Quotation ${b.reference} v${q.version}`, `${head(s, `<b>Quotation</b><br>${esc(b.reference)} · version ${q.version}<br><span class="muted">Issued ${fmtDate(q.sent_at || q.created_at)}${q.valid_until ? `<br>Valid until ${fmtDate(q.valid_until)}` : ''}</span>`)}
    <h2>Prepared for</h2><div>${esc(b.customer.name)}<br><span class="muted">${esc(b.customer.email)}${b.customer.phone ? ' · ' + esc(b.customer.phone) : ''}${b.customer.country ? ' · ' + esc(b.customer.country) : ''}</span></div>
    <h2>${esc(TYPE_LABEL[b.type])}</h2><div class="grid">${summaryRows(b)}</div>
    <h2>Price</h2>${itemsTable(q, false)}
    ${q.customer_note ? `<h2>Notes</h2><div class="note">${esc(q.customer_note)}</div>` : ''}
    ${s.payment_instructions ? `<h2>Payment</h2><div class="note">${esc(s.payment_instructions)}</div>` : ''}
    ${s.terms ? `<p class="muted" style="margin-top:22px">${esc(s.terms)}</p>` : ''}`);
}

/** Internal booking sheet: includes costs, notes and history. Not for customers. */
export function renderBooking(b, s) {
  const q = b.quotations.find(x => x.status === 'accepted') || b.quotations.find(x => x.status === 'sent') || b.quotations[0];
  return page(`Booking ${b.reference}`, `${head(s, `<b>Booking sheet (internal)</b><br>${esc(b.reference)}<br><span class="muted">${esc(STATUS_LABEL[b.status])} · created ${fmtDate(b.created_at)}</span>`)}
    <h2>Customer</h2><div>${esc(b.customer.name)}<br><span class="muted">${esc(b.customer.email)}${b.customer.phone ? ' · ' + esc(b.customer.phone) : ''}${b.customer.country ? ' · ' + esc(b.customer.country) : ''}</span></div>
    <h2>${esc(TYPE_LABEL[b.type])}</h2><div class="grid">${summaryRows(b)}</div>
    ${b.special_requests ? `<h2>Additional requests</h2><div class="note">${esc(b.special_requests)}</div>` : ''}
    ${b.documents.length ? `<h2>Documents</h2><div>${b.documents.map(d => esc(d.original_name)).join('<br>')}</div>` : ''}
    ${q ? `<h2>Quotation v${q.version} (${esc(q.status)})</h2>${itemsTable(q, true)}` : ''}
    <h2>Payments</h2>${b.payments.length ? `<table><thead><tr><th>Date</th><th>Method</th><th>Reference</th><th class="n">Amount</th></tr></thead><tbody>${b.payments.map(p => `<tr><td>${fmtDate(p.paid_at)}</td><td>${esc(p.method)}</td><td>${esc(p.reference)}</td><td class="n">${money(p.amount, b.currency)}</td></tr>`).join('')}<tr class="grand"><td colspan="3" class="n">Paid</td><td class="n">${money(b.paid, b.currency)}</td></tr></tbody></table>` : '<div class="muted">No payments recorded.</div>'}
    <h2>Status history</h2><table><tbody>${b.history.map(h => `<tr><td>${fmtDate(h.created_at)}</td><td>${esc(h.to_label)}</td><td>${esc(h.actor)}</td><td>${esc(h.note)}</td></tr>`).join('')}</tbody></table>
    ${b.notes.length ? `<h2>Notes</h2>${b.notes.map(n => `<div class="note" style="margin-bottom:6px"><b>${esc(n.author)}</b> · ${fmtDate(n.created_at)}<br>${esc(n.body)}</div>`).join('')}` : ''}`);
}
