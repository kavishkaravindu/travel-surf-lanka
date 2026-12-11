// Option A: fixed travel packages. List, comparison, detail and the booking wizard.
import { $, $$, esc, S, api, app, cached, money, bg, plural, setTitle, loading, fmtDate, fmtDay, addDays, today, uid, debounce, showErrors, clearErrors, fail, field, stepper, option, stepsNav, customerFields, checkCustomer, priceLines, store } from './core.js';

const cmp = new Set(); let cmpOpen = false;
const LEVEL = { easy: 'Easy', moderate: 'Moderate', challenging: 'Challenging' };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const from = p => p.price_from ?? p.price_adult;
const weekday = s => new Date(s + 'T00:00:00').getDay();
/** Why a flexible package cannot start on a date, or '' when it can. The server applies the same rules. */
function dateProblem(p, start) {
  if (!start || p.date_mode === 'fixed') return '';
  if (p.start_weekdays?.length && !p.start_weekdays.includes(weekday(start))) return `This package starts only on ${p.start_weekdays.map(n => DAYS[n]).join(', ')}.`;
  const end = addDays(start, p.days - 1), closed = (p.blackouts || []).find(x => x.from <= end && x.to >= start);
  return closed ? `This package does not run from ${fmtDate(closed.from)} to ${fmtDate(closed.to)}.` : '';
}
const GUIDE_UNIT = { per_day: 'per guide per day', per_booking: 'per guide for the whole trip', per_person_per_day: 'per traveller per day' };
/** One line describing the guide arrangement of a package. */
const guideLine = g => g.mode === 'in_price' ? 'A tour guide is included in the package price' : `${g.mode === 'included' ? 'Tour guide included' : 'Optional tour guide'}: ${g.fee ? `${money(g.fee)} ${GUIDE_UNIT[g.unit]}` : 'fee in your quotation'}`;
const priceMode = o => ({ per_person: 'per person', per_booking: 'per booking', per_day: 'per day', per_person_per_day: 'per person per day' }[o.price_mode] || '');
const departures = p => p.date_mode === 'fixed' ? (p.dates.length ? `${plural(p.dates.length, 'departure')}, next ${fmtDate(p.dates[0].start_date)}` : 'No departures scheduled') : 'Any day you choose';

export async function packageList() {
  setTitle('Travel packages'); loading();
  const pkgs = await cached('packages');
  const draw = () => {
    const chosen = cmp.size ? pkgs.filter(p => cmp.has(p.id)) : pkgs;
    app().innerHTML = `<div class="wrap">
      <div class="page-head"><p class="crumb"><a href="#/">Booking home</a> / Travel packages</p><h1>Sri Lanka travel packages</h1>
        <p>Ready-made itineraries with a private vehicle, accommodation and a day-by-day plan. Pick one, choose your dates and options, and send a booking request.</p></div>
      ${pkgs.length ? `<div class="pkg-grid">${pkgs.map(p => `<article class="pkg">
        <a class="ph" href="#/packages/${esc(p.slug)}" aria-label="${esc(p.title)}"${bg(p.cover_image)}><span class="dur">${p.days} days / ${p.nights} nights</span>${p.badge ? `<span class="flag">${esc(p.badge)}</span>` : ''}</a>
        <div class="bd"><h3><a href="#/packages/${esc(p.slug)}" style="color:inherit;text-decoration:none">${esc(p.title)}</a></h3>
          ${p.category ? `<p class="kicker">${esc(p.category)}${LEVEL[p.difficulty] ? ' · ' + LEVEL[p.difficulty] : ''}</p>` : ''}<p class="fine">${esc(p.tagline)}</p>
          <p class="route">${p.destinations.slice(0, 5).map(esc).join(' · ')}${p.destinations.length > 5 ? ` · +${p.destinations.length - 5} more` : ''}</p>
          <p class="fine muted">${esc(departures(p))} · up to ${plural(p.max_travellers, 'traveller')}</p>
          <div class="ft"><div class="price"><span>From</span><b>${money(from(p))}</b><span>per adult</span></div><a class="btn primary sm" href="#/packages/${esc(p.slug)}">View and book</a></div>
          <label class="cmp-toggle"><input type="checkbox" data-cmp="${p.id}" ${cmp.has(p.id) ? 'checked' : ''}> Add to comparison</label>
        </div></article>`).join('')}</div>
      <div class="cmp-bar no-print ${cmp.size ? 'stick' : ''}"><span>${cmp.size ? `${plural(cmp.size, 'package')} selected` : 'Not sure which one? Compare them side by side.'}</span>
        <span class="row">${cmp.size ? '<button class="link" style="color:#fff" data-cmp-clear type="button">Clear</button>' : ''}<button class="btn light sm" data-cmp-open type="button">${cmpOpen ? 'Hide comparison' : cmp.size > 1 ? 'Compare selected' : 'Compare all packages'}</button></span></div>
      ${cmpOpen ? compareTable(chosen.length > 1 ? chosen : pkgs) : ''}` : '<div class="empty">No packages are published at the moment. You can still <a href="#/custom">build your own tour</a> or <a href="#/vehicle">hire a vehicle</a>.</div>'}
      <div style="height:3rem"></div></div>`;
  };
  draw();
  app().onchange = e => { const id = Number(e.target.dataset?.cmp); if (!id) return; e.target.checked ? cmp.add(id) : cmp.delete(id); const y = scrollY; draw(); scrollTo(0, y); };
  app().onclick = e => {
    if (e.target.closest('[data-cmp-clear]')) { cmp.clear(); const y = scrollY; draw(); scrollTo(0, y); }
    else if (e.target.closest('[data-cmp-open]')) { cmpOpen = !cmpOpen; const y = scrollY; draw(); if (cmpOpen) $('#compare').scrollIntoView({ behavior: 'smooth', block: 'start' }); else scrollTo(0, y); }
  };
}
function compareTable(pkgs) {
  const row = (label, fn) => `<tr><th scope="row">${label}</th>${pkgs.map(p => `<td>${fn(p)}</td>`).join('')}</tr>`;
  const opts = (p, kind) => p.options.filter(o => o.kind === kind).map(o => `${esc(o.label)}${o.price ? ` <span class="muted">(+${money(o.price)} ${priceMode(o)})</span>` : ''}`).join('<br>') || '<span class="muted">As described</span>';
  return `<section id="compare" style="margin-top:1.6rem;scroll-margin-top:90px"><h2 style="margin-bottom:.8rem">Compare packages</h2><div class="scroll-x"><table class="cmp">
    <thead><tr><th></th>${pkgs.map(p => `<th scope="col">${p.cover_image ? `<img src="${esc(p.cover_image)}" alt="" loading="lazy">` : ''}${esc(p.title)}</th>`).join('')}</tr></thead><tbody>
    ${row('Duration', p => `${p.days} days / ${p.nights} nights`)}
    ${row('Price per adult', p => `<b>${p.seasons?.length ? 'From ' : ''}${money(from(p))}</b>`)}
    ${pkgs.some(p => p.category || p.difficulty) ? row('Style', p => [p.category, LEVEL[p.difficulty]].filter(Boolean).map(esc).join(' · ') || '<span class="muted">Not stated</span>') : ''}
    ${row('Price per child', p => p.price_child ? money(p.price_child) : '<span class="muted">On request</span>')}
    ${row('Destinations', p => p.destinations.map(esc).join(', '))}
    ${row('Experiences', p => p.activities.map(esc).join(', ') || '<span class="muted">See itinerary</span>')}
    ${row('Accommodation', p => opts(p, 'accommodation'))}
    ${row('Transport', p => opts(p, 'transport'))}
    ${row('Departures', p => esc(departures(p)))}
    ${row('Group size', p => `${p.min_travellers > 1 ? p.min_travellers + ' to ' + p.max_travellers + ' travellers' : 'Up to ' + plural(p.max_travellers, 'traveller')}${p.group_discounts?.length ? `<br><span class="muted">Group discount from ${p.group_discounts[0].min_people} travellers</span>` : ''}`)}
    ${row('', p => `<a class="btn primary sm" href="#/packages/${esc(p.slug)}/book">Book this package</a><br><a class="link" href="#/packages/${esc(p.slug)}" style="display:inline-block;margin-top:.5rem">Full itinerary</a>`)}
    </tbody></table></div></section>`;
}

const dayList = (p, start) => `<div class="days">${p.itinerary.map((d, i) => `<details class="day" ${i === 0 ? 'open' : ''}><summary><i>Day ${d.day_no}</i><span>${esc(d.title)}${start ? ` <span class="muted fine" style="font-weight:400">· ${fmtDate(addDays(start, d.day_no - 1), { weekday: 'short', day: 'numeric', month: 'short' })}</span>` : ''}</span></summary>
  <div class="dd">${d.image ? `<img class="day-img" src="${esc(d.image)}" alt="" loading="lazy">` : ''}${d.description ? `<p>${esc(d.description)}</p>` : ''}${d.activities ? `<p class="fine muted">Activities: ${esc(d.activities)}</p>` : ''}${d.transfer ? `<p class="fine muted">Travel: ${esc(d.transfer)}</p>` : ''}${d.overnight ? `<p class="fine muted">Overnight: ${esc(d.overnight)}</p>` : ''}${d.meals ? `<p class="fine muted">Meals: ${esc(d.meals)}</p>` : ''}</div></details>`).join('')}</div>`;

export async function packageDetail(slug) {
  loading();
  const p = await api('packages/' + slug);
  setTitle(p.title);
  app().onclick = app().onchange = null;
  app().innerHTML = `<div class="wrap">
    <div class="page-head"><p class="crumb"><a href="#/">Booking home</a> / <a href="#/packages">Travel packages</a> / ${esc(p.title)}</p>
      <h1>${esc(p.title)}${p.badge ? ` <span class="badge warn" style="vertical-align:middle">${esc(p.badge)}</span>` : ''}</h1><p>${esc(p.tagline)}</p>
      <div class="facts"><span class="fact">${p.days} days / ${p.nights} nights</span>${p.category ? `<span class="fact">${esc(p.category)}</span>` : ''}${LEVEL[p.difficulty] ? `<span class="fact">Activity level: ${LEVEL[p.difficulty]}</span>` : ''}<span class="fact">${plural(p.destinations.length, 'destination')}</span><span class="fact">${p.min_travellers > 1 ? `${p.min_travellers} to ${p.max_travellers} travellers` : `Up to ${plural(p.max_travellers, 'traveller')}`}</span><span class="fact">${esc(departures(p))}</span>
        ${p.start_location || p.end_location ? `<span class="fact">${esc([p.start_location && 'Starts: ' + p.start_location, p.end_location && 'Ends: ' + p.end_location].filter(Boolean).join(' · '))}</span>` : ''}${p.languages.length ? `<span class="fact">Languages: ${p.languages.map(esc).join(', ')}</span>` : ''}</div></div>
    <div class="cover"${bg(p.cover_image)} role="img" aria-label="${esc(p.title)}"></div>
    <div class="two" style="margin:1.6rem 0 4rem">
      <div style="display:grid;gap:1.6rem">
        ${p.summary ? `<p style="font-size:1.05rem">${esc(p.summary)}</p>` : ''}
        ${p.highlights.length ? `<section><h2 style="margin-bottom:.6rem">Highlights</h2><ul class="ticks">${p.highlights.map(h => `<li>${esc(h)}</li>`).join('')}</ul></section>` : ''}
        ${p.gallery.length ? `<section><h2 style="margin-bottom:.6rem">Photos</h2><div class="gallery">${p.gallery.map((g, i) => `<a href="${esc(g)}" target="_blank" rel="noopener"><img src="${esc(g)}" alt="${esc(p.title)} photo ${i + 1}" loading="lazy"></a>`).join('')}</div></section>` : ''}
        <section><h2 style="margin-bottom:.8rem">Day-by-day itinerary</h2>${dayList(p)}</section>
        ${p.activities.length ? `<section><h2 style="margin-bottom:.6rem">Activities and experiences</h2><div class="facts">${p.activities.map(a => `<span class="fact">${esc(a)}</span>`).join('')}</div></section>` : ''}
        <section class="inex">
          <div class="card"><h3>Transport</h3><p class="fine">${esc(p.transport_info) || 'Private vehicle with driver.'}</p></div>
          <div class="card"><h3>Accommodation</h3><p class="fine">${esc(p.accommodation_info) || 'Choose your level when you book.'}</p></div>
          <div class="card"><h3>Included</h3><ul class="ticks">${p.inclusions.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>
          <div class="card"><h3>Not included</h3><ul class="crosses">${p.exclusions.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>
          ${p.what_to_bring.length ? `<div class="card"><h3>What to bring</h3><ul class="ticks">${p.what_to_bring.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>` : ''}
          ${p.good_to_know ? `<div class="card"><h3>Good to know</h3><p class="fine pre">${esc(p.good_to_know)}</p></div>` : ''}
        </section>
        ${p.cancellation_policy ? `<section><h2 style="margin-bottom:.6rem">Cancellation policy</h2><p class="fine pre">${esc(p.cancellation_policy)}</p></section>` : ''}
        ${p.faqs.length ? `<section><h2 style="margin-bottom:.8rem">Questions and answers</h2><div class="days">${p.faqs.map(f => `<details class="day"><summary><span>${esc(f.q)}</span></summary><div class="dd"><p class="pre">${esc(f.a)}</p></div></details>`).join('')}</div></section>` : ''}
      </div>
      <aside class="card sticky">
        <div class="price"><span>From</span><b style="font-size:2rem">${money(from(p))}</b><span>per adult${p.price_child ? ` · child ${money(p.price_child)}${p.child_ages ? ` (${esc(p.child_ages)})` : ''}` : ''}</span></div>
        <p class="fine muted" style="margin:.7rem 0">Final price depends on your dates and the options you choose. You see the full breakdown before you send your request.</p>
        ${p.seasons.length ? `<h3 style="font-size:.95rem">Prices by season</h3><table class="q" style="margin:.4rem 0 1rem"><tbody><tr><td>Standard</td><td class="n">${money(p.price_adult)}</td></tr>${p.seasons.map(x => `<tr><td>${esc(x.label)}<br><span class="fine muted">${fmtDate(x.from, { day: 'numeric', month: 'short' })} to ${fmtDate(x.to)}</span></td><td class="n">${money(x.price_adult)}</td></tr>`).join('')}</tbody></table>` : ''}
        ${p.group_discounts.length || p.single_supplement || p.deposit_percent ? `<ul class="ticks fine" style="margin:0 0 1rem">${p.group_discounts.map(g => `<li>${g.percent}% off for ${g.min_people} or more travellers</li>`).join('')}${p.single_supplement ? `<li>Travelling alone: ${money(p.single_supplement)} single supplement</li>` : ''}${p.deposit_percent ? `<li>${p.deposit_percent}% deposit confirms your booking once we send your quotation</li>` : ''}</ul>` : ''}
        ${p.guide ? `<p class="fine" style="margin:0 0 1rem"><b>Guide.</b> ${guideLine(p.guide)}${p.guide.languages.length ? ` · ${p.guide.languages.map(esc).join(', ')}` : ''}</p>` : ''}
        ${p.date_mode === 'fixed' ? `<h3 style="font-size:.95rem">Next departures</h3><ul class="ticks" style="margin:.4rem 0 1rem">${p.dates.slice(0, 4).map(d => `<li>${fmtDate(d.start_date)} <span class="muted">· ${d.seats_left ? plural(d.seats_left, 'place') + ' left' : 'full'}</span></li>`).join('') || '<li>No departures scheduled</li>'}</ul>` : `<p class="fine" style="margin-bottom:1rem">Starts ${p.start_weekdays.length ? 'on ' + p.start_weekdays.map(n => DAYS[n]).join(', ') : 'on any day'}, with at least ${plural(p.lead_days, 'day')} notice.</p>`}
        <a class="btn primary" style="width:100%" href="#/packages/${esc(p.slug)}/book">Book this package</a>
        <a class="link" href="#/packages" style="display:block;text-align:center;margin-top:.8rem">Compare with other packages</a>
      </aside>
    </div></div>`;
}

// ----- booking wizard -----
const STEPS = ['Dates and travellers', 'Accommodation', 'Transport', 'Itinerary', 'Price and details'];
let pb = null;

export async function packageBook(slug) {
  loading();
  const [p, services] = await Promise.all([api('packages/' + slug), cached('services')]);
  setTitle('Book ' + p.title);
  if (!pb || pb.slug !== slug) {
    const def = k => (p.options.find(o => o.kind === k && o.is_default) || p.options.find(o => o.kind === k))?.id || null;
    pb = store.get('pb:' + slug) || { slug, step: 0, reached: 0, dateId: null, startDate: '', adults: Math.min(p.max_travellers, Math.max(2, p.min_travellers)), children: 0, acc: def('accommodation'), tr: def('transport'), extras: [], addons: [], customer: { name: '', email: '', phone: '', country: '' }, requests: '', key: uid() };
    if (pb.dateId && !p.dates.some(d => d.id === pb.dateId)) pb.dateId = null;
  }
  // Options may have changed since this visitor's saved choices were made.
  pb.extras = (pb.extras || []).filter(id => p.options.some(o => o.kind === 'extra' && o.id === id));
  if (pb.adults + pb.children < p.min_travellers) pb.adults = Math.min(p.max_travellers, p.min_travellers - pb.children);
  const own = p.options.filter(o => o.kind === 'extra');
  // Guide: kept only while the package still offers one; the language must be one the package lists.
  const G = p.guide;
  if (!G || G.mode !== 'optional') pb.guide = false;
  if (!G || !G.languages.includes(pb.guideLang)) pb.guideLang = G?.languages[0] || '';
  const guided = () => !!G && (G.mode !== 'optional' || pb.guide);
  // Guides from the directory: offered when the package lets the customer choose one. The list depends on the
  // dates, the language and the guide type, so it is asked from the server each time one of those changes.
  const choosing = () => !!G && G.choose && G.mode === 'optional' && !!pb.guide;
  if (!G || !G.choose) { pb.guideId = null; pb.guideType = ''; }
  else if (!G.types.includes(pb.guideType)) pb.guideType = G.types[0] || 'private';
  let avail = null, availFor = '', finding = false;
  // Ticked, but no guide chosen yet where one must be chosen: priced as "no guide" until the customer picks one.
  const mustPick = () => choosing() && !G.general && !pb.guideId;
  const availKey = () => [pb.dateId, pb.startDate, pb.adults, pb.children, pb.guideType, pb.guideLang].join('|');
  const picked = () => (avail || []).find(g => g.id === pb.guideId) || null;
  const TYPE_NAME = { private: 'Private guide', group: 'Group guide' }, TYPE_DESC = { private: 'A guide for your party only', group: 'A guide shared with other travellers on the tour' };
  async function findGuides() {
    if (!choosing() || finding || (avail && availFor === availKey())) return;
    const key = availKey(); finding = true;
    try { avail = (await api('guides/available', { body: { packageId: p.id, dateId: pb.dateId, startDate: pb.startDate, adults: pb.adults, children: pb.children, guideType: pb.guideType, guideLanguage: pb.guideLang } })).guides; availFor = key; }
    catch { avail = []; availFor = key; }
    finding = false;
    if (pb.guideId && !picked()) { pb.guideId = null; save(); }
    if (availFor !== availKey()) return findGuides();
    if ($('#wz') && pb.step === 2) { const y = scrollY; draw(); scrollTo(0, y); refresh(); }
  }
  const guideCard = g => option({ name: 'guideId', value: g.id, on: pb.guideId === g.id, title: g.name, desc: [g.experience, g.languages.join(', '), g.description].filter(Boolean).join(' · '),
    extra: /^(https?:)?\//.test(g.photo_url) ? `<img class="gphoto" src="${esc(g.photo_url)}" alt="" loading="lazy">` : '<i class="gphoto none" aria-hidden="true"></i>',
    price: g.price.total ? `+${money(g.price.total)}<br><span class="fine muted">${g.price.rate ? `${money(g.price.rate)} ${esc(g.price.unit)}` : 'for this trip'}${g.price.extras.length ? ' + charges' : ''}</span>` : '<span class="muted">Quoted</span>' });
  const guidePicker = () => !choosing() ? '' : `${G.types.length > 1 ? `<h4 class="gh">Guide type</h4><div class="opts two" data-f="guideType">${G.types.map(t => option({ name: 'guideType', value: t, on: pb.guideType === t, title: TYPE_NAME[t], desc: TYPE_DESC[t] })).join('')}</div>` : ''}
    <h4 class="gh">Choose your guide</h4><div class="opts" data-f="guideId">${G.general ? option({ name: 'guideId', value: 0, on: !pb.guideId, title: 'No preference', desc: 'Our team assigns a guide for you', price: G.fee ? `+${money(G.fee)}<br><span class="fine muted">${GUIDE_UNIT[G.unit]}</span>` : '<span class="muted">Quoted</span>' }) : ''}
      ${avail && availFor === availKey() ? (avail.map(guideCard).join('') || `<p class="info">No ${esc((TYPE_NAME[pb.guideType] || 'guide').toLowerCase())} is free${pb.guideLang ? ` in ${esc(pb.guideLang)}` : ''} on your dates. ${G.general ? 'Choose "No preference" and we will arrange one, or try' : 'Try'} another language${G.types.length > 1 ? ' or guide type' : ''}, or continue without a guide.</p>`) : '<p class="muted fine">Finding guides who are free on your dates…</p>'}</div>`;
  const extras = services.filter(s => s.category === 'addon' && s.applies_to.includes('package'));
  const acc = p.options.filter(o => o.kind === 'accommodation'), trs = p.options.filter(o => o.kind === 'transport');
  let quote = null, busy = false;
  const people = () => pb.adults + pb.children;
  const start = () => p.date_mode === 'fixed' ? p.dates.find(d => d.id === pb.dateId)?.start_date || '' : pb.startDate;
  const body = () => ({ type: 'package', packageId: p.id, dateId: pb.dateId, startDate: pb.startDate, adults: pb.adults, children: pb.children, accommodationOptionId: pb.acc, transportOptionId: pb.tr, extraOptionIds: pb.extras, addons: pb.addons, guide: !!pb.guide && !mustPick(), guideLanguage: guided() ? pb.guideLang : '', guideType: choosing() ? pb.guideType : '', guideId: choosing() ? pb.guideId || null : null });
  const ready = () => !!start() && !dateProblem(p, start());
  const save = () => store.set('pb:' + slug, pb);
  const optPrice = (o, free = 'Included') => o.price ? `+${money(o.price)}<br><span class="fine muted">${priceMode(o)}</span>` : `<span class="muted">${free}</span>`;

  function panel() {
    const s = pb.step;
    if (s === 0) return `<h2>When are you travelling?</h2><p class="muted">${p.date_mode === 'fixed' ? 'This package runs on set departure dates. Choose the day you arrive.' : `Choose the day you arrive. We need at least ${plural(p.lead_days, 'day')} notice.`}</p>
      <div data-f="${p.date_mode === 'fixed' ? 'dateId' : 'startDate'}">${p.date_mode === 'fixed' ? (p.dates.length ? `<div class="dates">${p.dates.map(d => option({ name: 'dateId', value: d.id, on: pb.dateId === d.id, off: d.seats_left < 1, title: fmtDate(d.start_date, { day: 'numeric', month: 'short', year: 'numeric' }), desc: d.seats_left < 1 ? 'Fully booked' : `${fmtDate(d.start_date, { weekday: 'long' })} · ${plural(d.seats_left, 'place')} left` })).join('')}</div>` : '<div class="empty">No departures are scheduled right now. Please <a href="#/custom">send a custom request</a> instead.</div>')
        : `<label class="field" style="max-width:260px"><span>Arrival date</span><input type="date" name="startDate" value="${esc(pb.startDate)}" min="${addDays(today(), p.lead_days)}" required></label>`}</div>
      ${p.date_mode !== 'fixed' && (p.start_weekdays.length || p.blackouts.length) ? `<p class="fine muted" style="margin-top:.5rem">${p.start_weekdays.length ? `Starts on ${p.start_weekdays.map(n => DAYS[n]).join(', ')}. ` : ''}${p.blackouts.length ? `Not available: ${p.blackouts.map(x => `${fmtDate(x.from, { day: 'numeric', month: 'short' })} to ${fmtDate(x.to)}`).join('; ')}.` : ''}</p>` : ''}
      ${dateProblem(p, start()) ? `<p class="alert" role="alert" style="margin-top:1rem">${esc(dateProblem(p, start()))} Please choose another date.</p>` : start() ? `<p class="info" style="margin-top:1rem">Your trip: <b>${fmtDay(start())}</b> to <b>${fmtDay(addDays(start(), p.days - 1))}</b> (${p.days} days / ${p.nights} nights).${p.seasons.some(x => x.from <= start() && x.to >= start()) ? ` ${esc(p.seasons.find(x => x.from <= start() && x.to >= start()).label)} prices apply.` : ''}</p>` : ''}
      <h3 style="margin:1.5rem 0 .7rem">Who is travelling?</h3>
      <div class="row" style="gap:1.6rem;align-items:flex-start">${stepper('adults', pb.adults, Math.max(1, p.min_travellers - pb.children), p.max_travellers - pb.children, 'Adults')}${stepper('children', pb.children, Math.max(0, p.min_travellers - pb.adults), p.max_travellers - pb.adults, p.child_ages ? `Children (${p.child_ages})` : 'Children')}</div>
      <p class="fine muted" style="margin-top:.6rem">${p.min_travellers > 1 ? `${p.min_travellers} to ${p.max_travellers} travellers` : `Up to ${plural(p.max_travellers, 'traveller')}`} per booking.${p.group_discounts.length ? ` ${p.group_discounts.map(g => `${g.percent}% off for ${g.min_people} or more`).join(', ')}.` : ''}${S.config.child_policy ? ' ' + esc(S.config.child_policy) : ''}</p>`;
    if (s === 1) return `<h2>Where would you like to stay?</h2><p class="muted">${esc(p.accommodation_info) || 'Choose your accommodation level.'}</p>
      <div class="opts" data-f="accommodationOptionId">${acc.map(o => option({ name: 'acc', value: o.id, on: pb.acc === o.id, title: o.label, desc: o.description, price: optPrice(o) })).join('') || '<p class="info">Accommodation is as described in the package.</p>'}</div>`;
    if (s === 2) return `<h2>How would you like to travel?</h2><p class="muted">${esc(p.transport_info) || 'Choose your vehicle.'}</p>
      <div class="opts" data-f="transportOptionId">${trs.map(o => option({ name: 'tr', value: o.id, on: pb.tr === o.id, title: o.label, desc: o.description, price: optPrice(o) })).join('') || '<p class="info">Transport is as described in the package.</p>'}</div>
      ${G ? `<h3 style="margin:1.5rem 0 .7rem">Tour guide</h3>${G.description ? `<p class="muted fine" style="margin-bottom:.7rem">${esc(G.description)}</p>` : ''}
        <div class="opts" data-f="guide">${G.mode === 'optional' ? option({ name: 'guide', value: 1, multi: true, on: pb.guide, title: G.choose ? 'Add a travel guide' : 'Add a tour guide', desc: G.choose ? 'Optional. Choose the language, the type of guide and the guide you prefer' : G.max_group ? `One guide for every ${G.max_group} travellers` : 'One guide for your group', price: G.choose && !G.general ? '<span class="muted">Priced per guide</span>' : G.fee ? `${G.choose ? 'from ' : ''}+${money(G.fee)}<br><span class="fine muted">${GUIDE_UNIT[G.unit]}</span>` : '<span class="muted">Quoted</span>' })
          : `<p class="info">${esc(guideLine(G))}.</p>`}</div>
        ${guided() && G.languages.length > 1 ? `<label class="field" style="max-width:260px;margin-top:.8rem" data-f="guideLanguage"><span>Guide language</span><select name="guideLang">${G.languages.map(l => `<option${l === pb.guideLang ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}${guidePicker()}` : ''}
      ${own.length ? `<h3 style="margin:1.5rem 0 .7rem">Extras for this tour</h3><div class="opts" data-f="extraOptionIds">${own.map(o => option({ name: 'extra', value: o.id, multi: true, on: pb.extras.includes(o.id), title: o.label, desc: o.description, price: optPrice(o, 'Quoted') })).join('')}</div>` : ''}
      ${extras.length ? `<h3 style="margin:1.5rem 0 .7rem">${own.length ? 'More optional extras' : 'Optional extras'}</h3><div class="opts" data-f="addons">${extras.map(x => option({ name: 'addon', value: x.id, multi: true, on: pb.addons.includes(x.id), title: x.name, desc: x.description, price: x.price ? `+${money(x.price)}` : '<span class="muted">Quoted</span>' })).join('')}</div>` : ''}`;
    if (s === 3) return `<h2>Review your itinerary</h2><p class="muted">${fmtDay(start())} to ${fmtDay(addDays(start(), p.days - 1))}. Open each day to check the plan.</p>${dayList(p, start())}
      <div class="inex" style="margin-top:1.2rem"><div><h3 style="margin-bottom:.4rem">Included</h3><ul class="ticks">${p.inclusions.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div><div><h3 style="margin-bottom:.4rem">Not included</h3><ul class="crosses">${p.exclusions.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div></div>`;
    return `<h2>Price and your details</h2><p class="muted">Check the breakdown, then tell us where to send your confirmation.</p>
      <div class="card" style="box-shadow:none;margin-bottom:1.3rem">${quote ? `<table class="q"><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Unit</th><th class="n">Amount</th></tr></thead><tbody>
        ${quote.items.map(it => `<tr><td>${esc(it.description)}</td><td class="n">${it.qty}</td><td class="n">${money(it.unit_price)}</td><td class="n">${money(it.amount)}</td></tr>`).join('')}
        ${quote.unpriced.length ? `<tr><td colspan="3">${quote.unpriced.map(esc).join(', ')}</td><td class="n muted">Quoted</td></tr>` : ''}
        <tr><td colspan="3" class="n"><b>Total</b></td><td class="n"><b>${money(quote.total)}</b></td></tr></tbody></table>` : '<p class="muted">Calculating your price…</p>'}</div>
      ${customerFields(pb.customer)}
      <div style="margin-top:1rem">${field({ label: 'Additional requests', name: 'requests', type: 'textarea', value: pb.requests, optional: true, attrs: 'maxlength="3000" placeholder="Dietary needs, room preferences, flight times…"' })}</div>
      ${p.cancellation_policy ? `<details class="day" style="margin-top:1rem"><summary><span>Cancellation policy</span></summary><div class="dd"><p class="pre">${esc(p.cancellation_policy)}</p></div></details>` : ''}
      ${p.deposit_percent && quote ? `<p class="fine muted" style="margin-top:.8rem">A ${p.deposit_percent}% deposit (about ${money(quote.total * p.deposit_percent / 100)}) confirms the booking after you approve our quotation. Nothing is charged now.</p>` : ''}
      <p class="info" style="margin-top:1rem">${esc(S.config.terms || '')}${S.config.payment_gateway === 'none' ? ' Online payment is not taken on this site.' : ''}</p>`;
  }
  function summary() {
    const a = acc.find(o => o.id === pb.acc), t = trs.find(o => o.id === pb.tr);
    return `<h3>${esc(p.title)}</h3><dl><dt>Dates</dt><dd>${start() ? `${fmtDate(start())} to ${fmtDate(addDays(start(), p.days - 1))}` : '<span class="muted">Choose a date</span>'}</dd>
      <dt>Travellers</dt><dd>${plural(pb.adults, 'adult')}${pb.children ? ', ' + plural(pb.children, 'child', 'children') : ''}</dd>
      ${a ? `<dt>Stay</dt><dd>${esc(a.label)}</dd>` : ''}${t ? `<dt>Vehicle</dt><dd>${esc(t.label)}</dd>` : ''}${guided() ? `<dt>Guide</dt><dd>${G.mode === 'optional' ? (mustPick() ? '<span class="muted">Choose a guide</span>' : esc(picked()?.name || 'Added')) : 'Included'}${choosing() && G.types.length > 1 ? ', ' + TYPE_NAME[pb.guideType].toLowerCase() : ''}${pb.guideLang ? ', ' + esc(pb.guideLang) : ''}</dd>` : ''}${pb.extras.length ? `<dt>Extras</dt><dd>${own.filter(o => pb.extras.includes(o.id)).map(o => esc(o.label)).join(', ')}</dd>` : ''}</dl>
      ${ready() ? priceLines(quote, { title: 'Total', note: 'Subject to availability and confirmed in your quotation.' }) : `<p class="muted fine">${start() ? 'Choose an available date to see the price.' : 'Choose your arrival date to see the price.'}</p>`}`;
  }
  function draw(focus) {
    app().innerHTML = `<div class="wrap"><div class="page-head"><p class="crumb"><a href="#/packages">Travel packages</a> / <a href="#/packages/${esc(slug)}">${esc(p.title)}</a> / Book</p><h1 style="font-size:clamp(1.6rem,3.4vw,2.3rem)">Book ${esc(p.title)}</h1></div>
      ${stepsNav(STEPS, pb.step, pb.reached)}
      <div class="wiz"><form class="panel" id="wz" novalidate><div class="alert-slot"></div>${panel()}
        <div class="nav-row">${pb.step ? '<button class="btn ghost" type="button" data-back>Back</button>' : `<a class="btn ghost" href="#/packages/${esc(slug)}">Cancel</a>`}
          <button class="btn primary" type="submit" ${busy ? 'disabled' : ''}>${pb.step === STEPS.length - 1 ? (busy ? 'Sending…' : 'Send booking request') : 'Continue'}</button></div></form>
        <aside class="card sticky sum" id="sum">${summary()}</aside></div></div>
      <div class="mbar"><span><small>Total</small><b>${quote && ready() ? money(quote.total) : '—'}</b></span><a href="#sum" data-sum>View summary</a></div>`;
    if (focus) { $('#app').focus({ preventScroll: true }); scrollTo({ top: 0, behavior: 'smooth' }); }
    if (pb.step === 2) findGuides();
  }
  const refresh = debounce(async () => {
    if (!ready()) { quote = null; return; }
    try { quote = await api('quote', { body: body() }); clearErrors(app()); } catch (e) { quote = null; if ($('#wz')) showErrors($('#wz'), e); }
    if (!$('#wz')) return;
    $('#sum').innerHTML = summary(); const mb = $('.mbar b'); if (mb) mb.innerHTML = quote ? money(quote.total) : '—';
    if (pb.step === STEPS.length - 1) { const y = scrollY, c = readCustomer(); Object.assign(pb.customer, c); draw(); scrollTo(0, y); }
  }, 180);
  const readCustomer = () => { const f = $('#wz'); return f?.elements.name ? { name: f.elements.name.value, email: f.elements.email.value, phone: f.elements.phone.value, country: f.elements.country.value } : pb.customer; };

  function validate() {
    if (pb.step === 0 && !start()) throw fail(p.date_mode === 'fixed' ? 'Please choose a departure date.' : 'Please choose your arrival date.', { [p.date_mode === 'fixed' ? 'dateId' : 'startDate']: 'Required.' });
    if (pb.step === 0 && dateProblem(p, start())) throw fail(dateProblem(p, start()), { startDate: 'Not available.' });
    if (pb.step === 0 && pb.adults + pb.children < p.min_travellers) throw fail(`This package needs at least ${p.min_travellers} travellers.`, { adults: 'More travellers needed.' });
    if (pb.step === 2 && choosing() && !G.general && !pb.guideId) throw fail('Please choose one of the guides, or untick "Add a travel guide" to continue without one.', { guideId: 'Choose a guide.' });
    if (pb.step === 0 && p.date_mode !== 'fixed' && pb.startDate < addDays(today(), p.lead_days)) throw fail(`The earliest arrival date is ${fmtDate(addDays(today(), p.lead_days))}.`, { startDate: 'Too soon.' });
  }
  app().onclick = e => {
    const st = e.target.closest('[data-step]'), go = e.target.closest('[data-goto]');
    if (st) { const k = st.dataset.step, other = k === 'adults' ? pb.children : pb.adults; pb[k] = Math.max(k === 'adults' ? 1 : 0, p.min_travellers - other, Math.min(p.max_travellers - other, pb[k] + Number(st.dataset.d))); save(); const y = scrollY; draw(); scrollTo(0, y); refresh(); }
    else if (go && !go.disabled) { pb.step = Number(go.dataset.goto); save(); draw(true); }
    else if (e.target.closest('[data-back]')) { if (pb.step === 4) { Object.assign(pb.customer, readCustomer()); pb.requests = $('#wz').elements.requests.value; } pb.step--; save(); draw(true); }
    else if (e.target.closest('[data-sum]')) { e.preventDefault(); $('#sum').scrollIntoView({ behavior: 'smooth' }); }
  };
  app().onchange = e => {
    const n = e.target.name, v = e.target.value;
    if (n === 'dateId') pb.dateId = Number(v); else if (n === 'startDate') pb.startDate = v; else if (n === 'acc') pb.acc = Number(v); else if (n === 'tr') pb.tr = Number(v);
    else if (n === 'guide') pb.guide = e.target.checked;
    else if (n === 'guideLang') pb.guideLang = v;
    else if (n === 'guideType') { pb.guideType = v; pb.guideId = null; }
    else if (n === 'guideId') pb.guideId = Number(v) || null;
    else if (n === 'extra') pb.extras = e.target.checked ? [...new Set([...pb.extras, Number(v)])] : pb.extras.filter(x => x !== Number(v));
    else if (n === 'addon') pb.addons = e.target.checked ? [...new Set([...pb.addons, Number(v)])] : pb.addons.filter(x => x !== Number(v));
    else { if (n in pb.customer) pb.customer[n] = v; if (n === 'requests') pb.requests = v; save(); return; }
    save(); const y = scrollY; draw(); scrollTo(0, y); refresh();
  };
  app().onsubmit = async e => {
    e.preventDefault(); const form = $('#wz');
    try {
      clearErrors(form); validate();
      if (pb.step < STEPS.length - 1) {
        if (pb.step === 0) quote = await api('quote', { body: body() }); // server confirms the date still has room
        pb.step++; pb.reached = Math.max(pb.reached, pb.step); save(); draw(true); return;
      }
      Object.assign(pb.customer, readCustomer()); pb.requests = form.elements.requests.value; save(); checkCustomer(pb.customer);
      busy = true; form.querySelector('[type=submit]').disabled = true; form.querySelector('[type=submit]').textContent = 'Sending…';
      const out = await api('bookings', { body: { ...body(), expectedTotal: quote?.total, customer: pb.customer, requests: pb.requests, idempotencyKey: pb.key } });
      store.del('pb:' + slug); pb = null; S.last = out; location.hash = '#/done';
    } catch (err) { busy = false; const b = form.querySelector('[type=submit]'); if (b) { b.disabled = false; if (pb?.step === STEPS.length - 1) b.textContent = 'Send booking request'; }
      // The price changed since it was shown: show the new one, and the customer sends again.
      if (err.fields?.expectedTotal) { try { quote = await api('quote', { body: body() }); } catch { quote = null; } const y = scrollY; draw(); scrollTo(0, y); return showErrors($('#wz'), err); }
      showErrors(form, err); }
  };
  draw(); refresh();
}
