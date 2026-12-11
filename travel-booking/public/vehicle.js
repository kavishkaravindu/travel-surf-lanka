// Option C: daily vehicle hire with a live price calculator.
import { $, $$, esc, S, api, app, cached, money, plural, setTitle, loading, fmtDay, addDays, dayDiff, today, uid, debounce, showErrors, clearErrors, fail, field, stepper, option, customerFields, checkCustomer, priceLines, vehicleArt, capacity, store } from './core.js';

const fresh = () => ({ vehicleId: null, pickupDate: '', pickupTime: '09:00', pickupLocation: '', dropoffDate: '', dropoffTime: '18:00', dropoffLocation: '', passengers: 2, addons: [], requests: '', customer: { name: '', email: '', phone: '', country: '' }, key: uid() });
let vh = null;

export async function vehicleHire() {
  setTitle('Hire a vehicle with driver'); loading();
  const [vehicles, services] = await Promise.all([cached('vehicles'), cached('services')]);
  vh ||= store.get('vh') || fresh();
  const cfg = S.config, lead = cfg.min_lead_days || 0, maxP = Math.max(1, ...vehicles.map(v => v.capacity_max));
  const extras = services.filter(s => s.category === 'addon' && s.applies_to.includes('vehicle'));
  if (!vehicles.some(v => v.id === vh.vehicleId)) vh.vehicleId = null;
  vh.passengers = Math.min(vh.passengers, maxP);
  let quote = null, busy = false;
  const save = () => store.set('vh', vh);
  const days = () => vh.pickupDate && vh.dropoffDate && vh.dropoffDate >= vh.pickupDate ? dayDiff(vh.pickupDate, vh.dropoffDate) + 1 : 0;
  const ready = () => vh.vehicleId && days() > 0;
  const veh = () => vehicles.find(v => v.id === vh.vehicleId);
  const body = () => ({ type: 'vehicle', vehicleId: vh.vehicleId, pickupDate: vh.pickupDate, dropoffDate: vh.dropoffDate, pickupTime: vh.pickupTime, dropoffTime: vh.dropoffTime, pickupLocation: vh.pickupLocation, dropoffLocation: vh.dropoffLocation, passengers: vh.passengers, addons: vh.addons });

  const vehHtml = () => vehicles.map(v => { const small = vh.passengers > v.capacity_max; return option({ name: 'veh', value: v.id, on: vh.vehicleId === v.id, off: small, cls: 'veh', extra: vehicleArt(v), title: v.name, desc: `${v.models} · ${capacity(v)}${small ? ` · too small for ${plural(vh.passengers, 'passenger')}` : ''}${v.description ? ' · ' + v.description : ''}`, price: `${money(v.daily_rate)}<br><span class="fine muted">per day</span>` }); }).join('');
  function summary() {
    const v = veh(), d = days();
    return `<h3>Price calculator</h3>
      ${v ? `<dl><dt>Vehicle</dt><dd>${esc(v.name)}</dd><dt>Daily rate</dt><dd>${money(v.daily_rate)}</dd><dt>Billable days</dt><dd>${d ? `<b>${d}</b>` : '<span class="muted">Choose dates</span>'}</dd><dt>Passengers</dt><dd>${vh.passengers}</dd></dl>` : '<p class="muted fine" style="margin-bottom:.8rem">Choose a vehicle to start.</p>'}
      ${ready() ? priceLines(quote, { title: 'Total vehicle price', note: `Daily rate × billable days. Each calendar day from pick-up to drop-off counts as one day.` })
        : v ? `<div class="lines"><p class="fine muted">Price guide for ${esc(v.name)}</p>${[3, 5, 7].map(n => `<div class="line"><span>${n} days</span><b>${money(v.daily_rate * n)}</b></div>`).join('')}</div><p class="fine muted" style="margin-top:.6rem">Choose your dates for your exact price.</p>` : ''}`;
  }
  function draw() {
    app().innerHTML = `<div class="wrap"><div class="page-head"><p class="crumb"><a href="#/">Booking home</a> / Hire a vehicle</p><h1>Hire a vehicle with a driver</h1>
      <p>A private, air-conditioned vehicle and driver for your whole journey, priced per day. Choose a vehicle and your dates to see the price straight away.</p></div>
      <div class="wiz"><form class="panel" id="wz" novalidate><div class="alert-slot"></div>
        <h2>1. Passengers and vehicle</h2><p class="muted">Tell us how many are travelling, then pick a vehicle that fits.</p>
        ${stepper('passengers', vh.passengers, 1, maxP, 'Number of passengers')}
        <div class="opts" id="vehs" data-f="vehicleId" style="margin-top:1rem">${vehHtml() || '<div class="empty">No vehicles are available at the moment.</div>'}</div>
        <p class="fine muted" style="margin-top:.6rem">Travelling with more than ${plural(maxP, 'passenger')}? <a href="#/custom">Send a custom request</a> and we will arrange more than one vehicle.</p>

        <h2 style="margin-top:2rem">2. Pick-up and drop-off</h2><p class="muted">You pay for each calendar day from pick-up to drop-off.</p>
        <div class="grid2">${field({ label: 'Pick-up date', name: 'pickupDate', type: 'date', value: vh.pickupDate, attrs: `min="${addDays(today(), lead)}" required` })}${field({ label: 'Pick-up time', name: 'pickupTime', type: 'time', value: vh.pickupTime, attrs: 'required' })}</div>
        <div style="margin-top:1rem">${field({ label: 'Pick-up location', name: 'pickupLocation', value: vh.pickupLocation, attrs: 'maxlength="160" required placeholder="Airport, hotel name or address"' })}</div>
        <div class="row" style="margin:1rem 0 .4rem"><span class="lbl">Quick duration:</span>${[3, 5, 7, 10, 14].map(n => `<button type="button" class="chip ${days() === n ? 'on' : ''}" data-days="${n}">${n} days</button>`).join('')}</div>
        <div class="grid2">${field({ label: 'Drop-off date', name: 'dropoffDate', type: 'date', value: vh.dropoffDate, attrs: `min="${vh.pickupDate || addDays(today(), lead)}" required` })}${field({ label: 'Drop-off time', name: 'dropoffTime', type: 'time', value: vh.dropoffTime, attrs: 'required' })}</div>
        <div style="margin-top:1rem">${field({ label: 'Drop-off location', name: 'dropoffLocation', value: vh.dropoffLocation, attrs: 'maxlength="160" required placeholder="Airport, hotel name or address"' })}</div>
        <p class="info" id="dur" style="margin-top:1rem">${durText()}</p>

        ${extras.length ? `<h2 style="margin-top:2rem">3. Optional extras</h2><div class="opts" data-f="addons" style="margin-top:.8rem">${extras.map(x => option({ name: 'addon', value: x.id, multi: true, on: vh.addons.includes(x.id), title: x.name, desc: x.description, price: x.price ? `+${money(x.price)}` : '<span class="muted">Quoted</span>' })).join('')}</div>` : ''}

        <h2 style="margin-top:2rem">What your daily rate covers</h2>
        <div class="inex" style="margin-top:.8rem"><div><h3 style="margin-bottom:.5rem">Included</h3><ul class="ticks">${cfg.vehicle_inclusions.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>
          <div><h3 style="margin-bottom:.5rem">Not included</h3><ul class="crosses">${cfg.vehicle_exclusions.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div></div>

        <h2 style="margin-top:2rem">Your details</h2><p class="muted">We confirm availability and reply with your quotation.</p>
        ${customerFields(vh.customer)}
        <div style="margin-top:1rem">${field({ label: 'Additional requests', name: 'requests', type: 'textarea', value: vh.requests, optional: true, attrs: 'maxlength="3000" placeholder="Planned route, luggage, child seats, flight number…"' })}</div>
        <p class="info" style="margin-top:1rem">${esc(cfg.terms || '')}</p>
        <div class="nav-row"><button class="btn ghost" type="button" data-reset>Clear form</button><button class="btn primary" type="submit" ${busy ? 'disabled' : ''}>Send vehicle booking request</button></div>
      </form><aside class="card sticky sum" id="sum">${summary()}</aside></div></div>
      <div class="mbar"><span><small>Total vehicle price</small><b>${quote && ready() ? money(quote.total) : '—'}</b></span><a href="#sum" data-sum>View calculator</a></div>`;
  }
  const durText = () => days() ? `<b>${plural(days(), 'billable day')}</b>: ${fmtDay(vh.pickupDate)} to ${fmtDay(vh.dropoffDate)}.` : 'Choose your pick-up and drop-off dates to see the number of billable days.';
  const paint = () => { if (!$('#sum')) return; $('#sum').innerHTML = summary(); $('.mbar b').innerHTML = quote && ready() ? money(quote.total) : '—'; $('#dur').innerHTML = durText(); $$('[data-days]').forEach(c => c.classList.toggle('on', Number(c.dataset.days) === days())); };
  const refresh = debounce(async () => {
    if (!ready()) { quote = null; paint(); return; }
    try { quote = await api('quote', { body: body() }); clearErrors($('#wz')); } catch (e) { quote = null; if ($('#wz')) showErrors($('#wz'), e); }
    paint();
  }, 150);
  function capture() {
    const f = $('#wz'); if (!f) return;
    for (const k of ['pickupLocation', 'dropoffLocation', 'requests', 'pickupTime', 'dropoffTime']) vh[k] = f.elements[k].value;
    for (const k of ['name', 'email', 'phone', 'country']) vh.customer[k] = f.elements[k].value;
    save();
  }
  app().onclick = e => {
    let el;
    if ((el = e.target.closest('[data-step]'))) { capture(); vh.passengers = Math.min(maxP, Math.max(1, vh.passengers + Number(el.dataset.d))); const v = veh(); if (v && vh.passengers > v.capacity_max) vh.vehicleId = null; save(); const y = scrollY; draw(); scrollTo(0, y); refresh(); }
    else if ((el = e.target.closest('[data-days]'))) { const f = $('#wz'); if (!vh.pickupDate) { vh.pickupDate = addDays(today(), Math.max(lead, 1)); f.elements.pickupDate.value = vh.pickupDate; } vh.dropoffDate = addDays(vh.pickupDate, Number(el.dataset.days) - 1); f.elements.dropoffDate.value = vh.dropoffDate; f.elements.dropoffDate.min = vh.pickupDate; save(); paint(); refresh(); }
    else if (e.target.closest('[data-reset]')) { if (confirm('Clear the form?')) { vh = fresh(); quote = null; save(); draw(); scrollTo(0, 0); } }
    else if (e.target.closest('[data-sum]')) { e.preventDefault(); $('#sum').scrollIntoView({ behavior: 'smooth' }); }
  };
  app().onchange = e => {
    const n = e.target.name, v = e.target.value, f = $('#wz');
    if (n === 'veh') { vh.vehicleId = Number(v); $$('#vehs .opt').forEach(o => o.classList.toggle('on', o.querySelector('input').checked)); }
    else if (n === 'pickupDate') { vh.pickupDate = v; f.elements.dropoffDate.min = v || f.elements.dropoffDate.min; if (vh.dropoffDate && v && vh.dropoffDate < v) { vh.dropoffDate = v; f.elements.dropoffDate.value = v; } }
    else if (n === 'dropoffDate') vh.dropoffDate = v;
    else if (n === 'addon') { vh.addons = e.target.checked ? [...new Set([...vh.addons, Number(v)])] : vh.addons.filter(x => x !== Number(v)); e.target.closest('.opt').classList.toggle('on', e.target.checked); }
    else { capture(); return; }
    save(); paint(); refresh();
  };
  app().onsubmit = async e => {
    e.preventDefault(); const form = $('#wz'); capture(); clearErrors(form);
    try {
      if (!vh.vehicleId) throw fail('Please choose a vehicle.', { vehicleId: 'Choose a vehicle.' });
      if (!vh.pickupDate) throw fail('Please choose your pick-up date.', { pickupDate: 'Required.' });
      if (!vh.pickupLocation.trim()) throw fail('Please tell us where to pick you up.', { pickupLocation: 'Required.' });
      if (!vh.dropoffDate) throw fail('Please choose your drop-off date.', { dropoffDate: 'Required.' });
      if (vh.dropoffDate < vh.pickupDate) throw fail('Your drop-off date is before your pick-up date.', { dropoffDate: 'Must be on or after pick-up.' });
      if (!vh.dropoffLocation.trim()) throw fail('Please tell us where the hire ends.', { dropoffLocation: 'Required.' });
      checkCustomer(vh.customer);
      busy = true; const b = form.querySelector('[type=submit]'); b.disabled = true; b.textContent = 'Sending…';
      const out = await api('bookings', { body: { ...body(), expectedTotal: quote?.total, requests: vh.requests, customer: vh.customer, idempotencyKey: vh.key } });
      store.del('vh'); vh = null; S.last = out; location.hash = '#/done';
    } catch (err) { busy = false; const b = form.querySelector('[type=submit]'); if (b) { b.disabled = false; b.textContent = 'Send vehicle booking request'; }
      // The price changed since it was shown: show the new one, and the customer sends again.
      if (err.fields?.expectedTotal) { try { quote = await api('quote', { body: body() }); } catch { quote = null; } paint(); }
      showErrors(form, err); }
  };
  draw(); refresh();
}
