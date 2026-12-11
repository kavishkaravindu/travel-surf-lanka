// "My booking": customers open a request with reference + email, read the quotation and approve it or ask for changes.
import { $, esc, S, api, app, money, baseMoney, plural, setTitle, fmtDate, size, showErrors, clearErrors, fail, field, store, toast } from './core.js';

const TONE = { new: '', under_review: 'warn', quote_preparing: 'warn', quote_sent: 'warn', awaiting_approval: 'warn', confirmed: 'ok', payment_pending: 'warn', partially_paid: 'ok', fully_paid: 'ok', cancelled: 'bad' };
const NEXT = {
  new: 'We have received your request and will review it shortly.', under_review: 'Our team is reviewing your request.', quote_preparing: 'We are preparing your quotation.',
  quote_sent: 'Your quotation is ready below. Approve it or ask for changes.', awaiting_approval: 'Your quotation is ready below and waiting for your approval.',
  confirmed: 'Your booking is confirmed.', payment_pending: 'Your booking is confirmed and payment is due.', partially_paid: 'Your booking is confirmed. Part of the payment has been received.',
  fully_paid: 'Your booking is confirmed and fully paid. Have a wonderful trip.', cancelled: 'This booking has been cancelled. Contact us if this is unexpected.',
};

export async function track() {
  setTitle('My booking');
  // The page starts empty every time. The one exception: arriving straight from the confirmation screen, which
  // hands over the new booking once. Nothing is remembered after that, so leaving or reloading resets the page.
  let cred = store.get('track') || { reference: '', email: '' }; store.del('track');
  let b = S.last && S.last.reference === cred.reference ? S.last : null, changing = false;

  function details() {
    const d = b.details || {}, rows = [['Travel dates', `${fmtDate(b.start_date)} to ${fmtDate(b.end_date)}`], [b.type === 'vehicle' ? 'Passengers' : 'Travellers', b.type === 'vehicle' ? b.adults : `${plural(b.adults, 'adult')}${b.children ? ', ' + plural(b.children, 'child', 'children') : ''}`]];
    if (d.package) rows.push(['Package', `${d.package.title} (${d.package.days} days / ${d.package.nights} nights)`]);
    if (d.accommodation?.label) rows.push(['Accommodation', d.accommodation.label]);
    if (d.accommodation?.mode) rows.push(['Accommodation', { self: 'Arranged by you', recommend: 'Recommendations requested', arrange: `Arranged by us${d.accommodation.tier ? ': ' + d.accommodation.tier.name : ''}${d.accommodation.rooms ? ', ' + plural(d.accommodation.rooms, 'room') : ''}` }[d.accommodation.mode]]);
    if (d.transport?.label) rows.push(['Transport', d.transport.label]);
    if (d.extras?.length) rows.push(['Extras', d.extras.map(x => x.label).join(', ')]);
    if (d.guide) rows.push(['Guide', `${d.guide.guides > 1 ? d.guide.guides + ' guides' : d.guide.guide_name || 'Yes'}${d.guide.type ? ', ' + (d.guide.type === 'group' ? 'group guide' : 'private guide') : ''}${d.guide.language ? ', ' + d.guide.language : ''}${d.guide.included ? ' (included with the package)' : ''}`]);
    if (d.unpriced?.length) rows.push(['To be quoted', d.unpriced.join(', ')]);
    if (d.vehicle) rows.push(['Vehicle', `${d.vehicle.name}${d.vehicle.models ? ' (' + d.vehicle.models + ')' : ''}`]);
    if (d.pickup) rows.push(['Pick-up', `${fmtDate(d.pickup.date)}, ${d.pickup.time}, ${d.pickup.location}`], ['Drop-off', `${fmtDate(d.dropoff.date)}, ${d.dropoff.time}, ${d.dropoff.location}`], ['Billable days', d.days]);
    if (d.pace) rows.push(['Travel pace', d.pace]);
    if (d.source) rows.push(['Sent from', d.source]);
    if (d.start_location) rows.push(['Starts at', d.start_location]);
    if (d.end_location) rows.push(['Ends at', d.end_location]);
    const dests = b.items.filter(i => i.kind === 'destination'), acts = b.items.filter(i => i.kind === 'activity');
    if (dests.length) rows.push(['Destinations', dests.map(i => `${i.label} (${i.nights ? plural(i.nights, 'night') : 'day visit'})`).join(', ')]);
    if (acts.length || d.other_activities) rows.push(['Activities', [...acts.map(i => i.label), d.other_activities].filter(Boolean).join(', ')]);
    if (b.documents.length) rows.push(['Documents', b.documents.map(x => `${x.original_name} (${size(x.size)})`).join(', ')]);
    if (b.requests) rows.push(['Your requests', b.requests]);
    return `<dl class="sum" style="display:grid;grid-template-columns:minmax(110px,auto) 1fr;gap:.45rem 1.2rem;font-size:.94rem">${rows.map(([k, v]) => `<dt class="muted">${esc(k)}</dt><dd style="overflow-wrap:anywhere">${esc(v)}</dd>`).join('')}</dl>`;
  }
  function quoteTable(q) {
    // Quotations are issued in the booking currency, so they are always shown in it (no approximate conversion).
    return `<div class="scroll-x"><table class="q"><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Amount</th></tr></thead><tbody>
      ${q.items.map(it => `<tr><td>${esc(it.description)}${it.kind === 'discount' ? ' <span class="muted">(discount)</span>' : it.kind === 'charge' ? ' <span class="muted">(additional charge)</span>' : ''}</td><td class="n">${it.qty}</td><td class="n">${baseMoney(it.unit_price)}</td><td class="n">${it.amount < 0 ? '−' + baseMoney(-it.amount) : baseMoney(it.amount)}</td></tr>`).join('')}
      <tr><td colspan="3" class="n">Subtotal</td><td class="n">${baseMoney(q.subtotal)}</td></tr>
      ${q.charges_total ? `<tr><td colspan="3" class="n">Additional charges</td><td class="n">${baseMoney(q.charges_total)}</td></tr>` : ''}
      ${q.discount_total ? `<tr><td colspan="3" class="n">Discount</td><td class="n">−${baseMoney(q.discount_total)}</td></tr>` : ''}
      <tr><td colspan="3" class="n"><b>Total (${esc(q.currency)})</b></td><td class="n"><b style="font-size:1.15rem">${baseMoney(q.total)}</b></td></tr></tbody></table></div>`;
  }
  function draw() {
    if (!b) {
      app().innerHTML = `<div class="wrap page-head" style="max-width:640px"><p class="crumb"><a href="#/">Booking home</a> / My booking</p><h1>Open my booking</h1>
        <p>Enter the booking reference from your confirmation screen and the email address you used.</p>
        <form class="panel" id="lk" style="margin-top:1.4rem" novalidate><div class="alert-slot"></div>
          ${field({ label: 'Booking reference', name: 'reference', value: cred.reference, attrs: 'maxlength="40" required placeholder="For example TSL-P-7K3M9Q" autocapitalize="characters" autocomplete="off"' })}
          <div style="margin-top:1rem">${field({ label: 'Email address', name: 'email', type: 'email', value: cred.email, attrs: 'maxlength="160" required autocomplete="email"' })}</div>
          <div class="nav-row"><a class="btn ghost" href="#/">Back</a><button class="btn primary" type="submit">Open booking</button></div></form></div>`;
      return;
    }
    const q = b.quotation, open = q && q.status === 'sent' && !q.expired && b.status !== 'cancelled', c = S.config;
    app().innerHTML = `<div class="wrap" style="max-width:900px"><div class="page-head"><p class="crumb"><a href="#/">Booking home</a> / My booking</p>
        <div class="row between"><div><p class="muted fine">${esc(b.type_label)} · requested ${fmtDate(b.created_at)}</p><p class="ref">${esc(b.reference)}</p></div><span class="badge ${TONE[b.status] || ''}" style="font-size:.9rem">${esc(b.status_label)}</span></div>
        <p style="margin-top:.6rem">${esc(NEXT[b.status] || '')}</p></div>
      <div style="display:grid;gap:1.2rem;padding-bottom:4rem">
        ${q ? `<section class="card" id="quote"><div class="row between" style="margin-bottom:.6rem"><h2 style="font-size:1.3rem">Your quotation <span class="muted fine" style="font-weight:400">· version ${q.version}</span></h2>
            <span class="badge ${q.status === 'accepted' ? 'ok' : q.expired ? 'bad' : 'warn'}">${q.status === 'accepted' ? `Approved ${fmtDate(q.accepted_at)}` : q.expired ? 'Expired' : q.valid_until ? `Valid until ${fmtDate(q.valid_until)}` : 'Awaiting your approval'}</span></div>
          ${quoteTable(q)}
          ${q.note ? `<p class="info" style="margin-top:.9rem;white-space:pre-wrap">${esc(q.note)}</p>` : ''}
          ${b.paid ? `<div class="lines" style="margin-top:.9rem"><div class="line"><span>Payments received</span><b>${baseMoney(b.paid)}</b></div><div class="line"><span>Balance</span><b>${baseMoney(b.balance)}</b></div></div>` : ''}
          ${q.status === 'accepted' && c.payment_instructions && b.balance > 0 ? `<h3 style="margin:1rem 0 .4rem">How to pay</h3><p style="white-space:pre-wrap" class="fine">${esc(c.payment_instructions)}</p>` : ''}
          ${q.expired ? '<p class="alert" style="margin-top:.9rem">This quotation has expired. Please ask us for an updated one using the form below.</p>' : ''}
          <div class="alert-slot" style="margin-top:.9rem"></div>
          ${open || q.expired ? (changing || q.expired ? `<form id="chg" style="margin-top:.6rem">${field({ label: 'What would you like us to change?', name: 'message', type: 'textarea', attrs: 'maxlength="2000" required' })}<div class="row no-print" style="margin-top:.8rem"><button class="btn primary" type="submit">Send to our team</button>${q.expired ? '' : '<button class="btn ghost" type="button" data-cancel>Cancel</button>'}</div></form>`
            : `<div class="row no-print" style="margin-top:.4rem"><button class="btn primary" type="button" data-accept>Approve this quotation</button><button class="btn ghost" type="button" data-change>Ask for changes</button><button class="btn ghost" type="button" data-print>Print</button></div>
               <p class="fine muted" style="margin-top:.6rem">Approving confirms your booking at this price.${c.payment_gateway === 'none' ? ' No payment is taken on this site.' : ''}</p>`)
            : '<div class="row no-print" style="margin-top:.4rem"><button class="btn ghost" type="button" data-print>Print</button></div>'}
        </section>` : `<section class="card"><h2 style="font-size:1.3rem;margin-bottom:.4rem">Your quotation</h2><p class="muted">${b.details?.source && !Number(b.estimate_total) ? 'Your quotation is not ready yet. We will prepare the price together with your trip plan, after checking availability.' : `Your final quotation is not ready yet. The estimate you saw when you sent the request was <b>${money(b.estimate_total)}</b>. We will prepare the final price after checking availability.`}</p>
          ${b.estimate?.items.length ? `<h3 style="font-size:1rem;margin:1rem 0 .4rem">Estimate breakdown</h3>${quoteTable(b.estimate)}` : ''}
          ${b.details?.unpriced?.length ? `<p class="fine muted" style="margin-top:.6rem">Not in the estimate yet, priced in your quotation: ${esc(b.details.unpriced.join(', '))}.</p>` : ''}</section>`}
        ${b.assigned_guide ? `<section class="card" id="yourGuide"><h2 style="font-size:1.3rem;margin-bottom:.6rem">Your guide</h2><div class="row" style="gap:.9rem;align-items:center">${b.assigned_guide.photo_url ? `<img class="gphoto" src="${esc(b.assigned_guide.photo_url)}" alt="">` : ''}<div><b>${esc(b.assigned_guide.name)}</b><p class="muted fine" style="margin:.15rem 0 0">${[b.assigned_guide.experience, (b.assigned_guide.languages || []).join(', ')].filter(Boolean).map(esc).join(' · ')}</p></div></div></section>` : ''}
        ${b.plan ? `<section class="card" id="tripPlan"><div class="row between" style="margin-bottom:.6rem"><h2 style="font-size:1.3rem">Your trip plan</h2><span class="badge ok">Sent ${fmtDate(b.plan.sent_at)}</span></div>
          ${b.plan.intro ? `<p style="white-space:pre-wrap;margin-bottom:.9rem">${esc(b.plan.intro)}</p>` : ''}
          <div class="days">${b.plan.days.map((d, i) => `<details class="day" ${i === 0 ? 'open' : ''}><summary>${d.label ? `<i>${esc(d.label)}</i>` : ''}<span>${esc(d.title)}</span></summary>${d.text ? `<div class="dd"><p style="white-space:pre-wrap">${esc(d.text)}</p></div>` : ''}</details>`).join('')}</div>
          ${b.plan.closing ? `<p style="white-space:pre-wrap;margin-top:.9rem">${esc(b.plan.closing)}</p>` : ''}</section>` : b.details?.source ? `<section class="card"><h2 style="font-size:1.3rem;margin-bottom:.4rem">Your trip plan</h2><p class="muted">We are preparing your plan and will email it to you${S.config.inquiry_reply_hours ? ` within ${S.config.inquiry_reply_hours} hours of your inquiry` : ''}. It will also appear here.</p></section>` : ''}
        <section class="card"><h2 style="font-size:1.3rem;margin-bottom:.8rem">Your request</h2>${details()}</section>
        <section class="card"><h2 style="font-size:1.3rem;margin-bottom:.8rem">Progress</h2><ol class="tl">${b.timeline.map(t => `<li><b>${esc(t.label)}</b> <span class="muted">· ${fmtDate(t.at)}</span></li>`).join('')}</ol></section>
        <p class="row no-print"><button class="btn ghost" type="button" data-other>Open a different booking</button>${c.contact_email ? `<a class="btn ghost" href="mailto:${esc(c.contact_email)}?subject=${encodeURIComponent('Booking ' + b.reference)}">Email us about this booking</a>` : ''}</p>
      </div></div>`;
  }
  async function respond(action, message) {
    try { b = await api('bookings/respond', { body: { ...cred, quotationId: b.quotation.id, action, message } }); changing = false; draw(); toast(action === 'accept' ? 'Thank you. Your booking is confirmed.' : 'Your message has been sent to our team.'); scrollTo(0, 0); }
    catch (e) { showErrors($('#quote'), e); }
  }
  app().onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    if (f.id === 'lk') {
      try {
        clearErrors(f); cred = { reference: f.elements.reference.value.trim().toUpperCase(), email: f.elements.email.value.trim() };
        if (!cred.reference) throw fail('Please enter your booking reference.', { reference: 'Required.' });
        if (!cred.email) throw fail('Please enter your email address.', { email: 'Required.' });
        const btn = f.querySelector('[type=submit]'); btn.disabled = true;
        b = await api('bookings/lookup', { body: cred }); draw(); scrollTo(0, 0);
      } catch (err) { f.querySelector('[type=submit]').disabled = false; showErrors(f, err); }
    } else if (f.id === 'chg') { const m = f.elements.message.value.trim(); if (!m) return showErrors($('#quote'), fail('Please tell us what you would like to change.', { message: 'Required.' })); respond('changes', m); }
  };
  app().onclick = e => {
    const hit = s => e.target.closest(s);
    if (hit('[data-accept]')) { if (confirm(`Approve this quotation for ${S.config.currency.code} ${b.quotation.total.toFixed(2)} and confirm your booking?`)) respond('accept'); }
    else if (hit('[data-change]')) { changing = true; draw(); $('#chg textarea').focus(); }
    else if (hit('[data-cancel]')) { changing = false; draw(); }
    else if (hit('[data-print]')) window.print();
    else if (hit('[data-other]')) { b = null; S.last = null; cred = { reference: '', email: '' }; store.del('track'); draw(); }
  };
  draw();
  // Coming back to this page later: reload the latest state if we already know the reference.
  // The answer is ignored if the visitor has meanwhile opened a different booking or answered the quotation.
  if (cred.reference && cred.email) { const asked = cred, shown = b; try { const latest = await api('bookings/lookup', { body: asked }); if (location.hash === '#/track' && !changing && cred === asked && b === shown) { b = latest; draw(); } } catch { /* keep what is shown */ } }
}
