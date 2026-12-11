// Option B: build your own custom tour. Seven-step wizard with a live estimate.
import { $, $$, esc, S, api, app, cached, money, plural, setTitle, loading, fmtDate, fmtDay, addDays, dayDiff, today, uid, size, debounce, toast, showErrors, clearErrors, fail, field, stepper, option, stepsNav, customerFields, checkCustomer, priceLines, vehicleArt, capacity, store } from './core.js';

const STEPS = ['Travel information', 'Destinations', 'Activities', 'Transport', 'Accommodation', 'Documents', 'Review'];
const CATS = { wildlife: 'Wildlife', culture: 'Culture', hiking: 'Hiking', waterfall: 'Waterfalls', beach: 'Beaches', tea: 'Tea country', lakes: 'Lakes', adventure: 'Adventure', islands: 'Islands', gardens: 'Gardens' };
// Travel pace: [title, description, nights per place]. Same three choices as the trip planner on the main website.
const PACE = { relaxed: ['Relaxed', 'Fewer places, longer stays', 3.5], balanced: ['Balanced', 'A mix of moving and resting', 2.5], full: ['See a lot', 'More places, shorter stays', 1.8] };
const ACC = { self:['I will arrange my own accommodation', 'We plan the route and transport around the places you book.'], recommend: ['Please recommend accommodation', 'We suggest places to stay along your route; you book them yourself.'], arrange: ['Please arrange accommodation for me', 'We book your stays and include them in your quotation.'] };
const fresh = () => ({ step: 0, reached: 0, startDate: '', endDate: '', adults: 2, children: 0, pace: 'balanced', startLocation: '', endLocation: '', destinations: [], activities: [], otherActivities: '', vehicleId: null, guide: false, guideLang: '', guideType: '', guideId: null, guideName: '', accommodation: { mode: 'self', tierId: null, rooms: 1 }, docs: [], requests: '', customer: { name: '', email: '', phone: '', country: '' }, key: uid() });
let cw = null;

export async function customTour() {
  setTitle('Build your own tour'); loading();
  // The last request asks whether travel guides are offered: the languages and guide types of the guide directory.
  const [dests, acts, vehicles, services, offer] = await Promise.all([cached('destinations'), cached('activities'), cached('vehicles'), cached('services'), api('guides/available', { body: { tour: 'custom' } }).catch(() => null)]);
  cw ||= store.get('cw') || fresh();
  const G = { languages: offer?.languages || [], types: offer?.types || [] };
  const TYPE_NAME = { private: 'Private guide', group: 'Group guide' }, TYPE_DESC = { private: 'A guide for your party only', group: 'A guide shared with other travellers' };
  if (!G.types.length) { cw.guide = false; cw.guideId = null; }
  if (!G.languages.includes(cw.guideLang)) cw.guideLang = G.languages[0] || '';
  if (!G.types.includes(cw.guideType)) cw.guideType = G.types[0] || '';
  const guiding = () => G.types.length > 0 && !!cw.guide;
  let avail = null, availFor = '', finding = false;
  const availKey = () => [cw.startDate, cw.endDate, cw.adults, cw.children, cw.guideType, cw.guideLang].join('|');
  // Guides who are free on the trip dates, asked from the server each time the dates, language or type change.
  async function findGuides() {
    if (!guiding() || finding || (avail && availFor === availKey())) return;
    const key = availKey(); finding = true;
    try { avail = (await api('guides/available', { body: { tour: 'custom', startDate: cw.startDate, endDate: cw.endDate, adults: cw.adults, children: cw.children, guideType: cw.guideType, guideLanguage: cw.guideLang } })).guides; }
    catch { avail = []; }
    availFor = key; finding = false;
    if (cw.guideId && !avail.some(g => g.id === cw.guideId)) { cw.guideId = null; cw.guideName = ''; save(); }
    if (availFor !== availKey()) return findGuides();
    if ($('#wz') && cw.step === 3) { redraw(); refresh(); }
  }
  const guideCard = g => option({ name: 'guideId', value: g.id, on: cw.guideId === g.id, title: g.name, desc: [g.experience, g.languages.join(', '), g.description].filter(Boolean).join(' · '),
    extra: /^(https?:)?\//.test(g.photo_url) ? `<img class="gphoto" src="${esc(g.photo_url)}" alt="" loading="lazy">` : '<i class="gphoto none" aria-hidden="true"></i>',
    price: g.price.total ? `+${money(g.price.total)}<br><span class="fine muted">${g.price.rate ? `${money(g.price.rate)} ${esc(g.price.unit)}` : 'for this trip'}${g.price.extras.length ? ' + charges' : ''}</span>` : '<span class="muted">Quoted</span>' });
  const guideHtml = () => !G.types.length ? '' : `<h3 style="margin:1.6rem 0 .2rem">Travel guide</h3><p class="muted" style="margin-bottom:.8rem">Optional. Your driver is included with the vehicle; a travel guide is a separate person who accompanies your tour.</p>
    <div class="opts" data-f="guide">${option({ name: 'guide', value: 1, multi: true, on: !!cw.guide, title: 'Add a travel guide', desc: 'Choose the language, the type of guide and the guide you prefer', price: '<span class="muted">Priced per guide</span>' })}</div>
    ${!guiding() ? '' : `${G.languages.length > 1 ? `<label class="field" style="max-width:260px;margin-top:.8rem" data-f="guideLanguage"><span>Guide language</span><select name="guideLang">${G.languages.map(l => `<option${l === cw.guideLang ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}
    ${G.types.length > 1 ? `<h4 class="gh">Guide type</h4><div class="opts two" data-f="guideType">${G.types.map(t => option({ name: 'guideType', value: t, on: cw.guideType === t, title: TYPE_NAME[t], desc: TYPE_DESC[t] })).join('')}</div>` : ''}
    <h4 class="gh">Choose your guide</h4><div class="opts" data-f="guideId">${option({ name: 'guideId', value: 0, on: !cw.guideId, title: 'No preference', desc: 'Our team suggests a guide for your route', price: '<span class="muted">Quoted</span>' })}
      ${avail && availFor === availKey() ? (avail.map(guideCard).join('') || `<p class="info">No ${esc((TYPE_NAME[cw.guideType] || 'guide').toLowerCase())} is free${cw.guideLang ? ` in ${esc(cw.guideLang)}` : ''} on your dates. Keep “No preference” and we will arrange one, or try another language${G.types.length > 1 ? ' or guide type' : ''}.</p>`) : '<p class="muted fine">Finding guides who are free on your dates…</p>'}</div>`}`;
  const guideText = () => `${esc(cw.guideId ? cw.guideName || 'Chosen guide' : 'No preference')}${cw.guideType ? ', ' + TYPE_NAME[cw.guideType].toLowerCase() : ''}${cw.guideLang ? ', ' + esc(cw.guideLang) : ''}`;
  // A chosen guide is free on particular dates only, so new dates clear the choice and the customer picks again.
  const datesMoved = () => { if (!cw.guideId) return; cw.guideId = null; cw.guideName = ''; toast('Your travel dates changed, so please choose your guide again in the Transport step.'); };
  const cfg = S.config, lead = cfg.min_lead_days || 0, maxT = cfg.max_travellers_custom || 30;
  const tiers = services.filter(s => s.category === 'accommodation' && s.applies_to.includes('custom'));
  const byId = new Map(dests.map(d => [d.id, d]));
  cw.destinations = cw.destinations.filter(d => byId.has(d.id)); cw.activities = cw.activities.filter(id => acts.some(a => a.id === id));
  if (cw.vehicleId && !vehicles.some(v => v.id === cw.vehicleId)) cw.vehicleId = null;
  let quote = null, busy = false, search = '', cat = '', ups = [], sugg = null;
  // An activity can only be chosen if one of the selected destinations offers it: one of the activity's keywords
  // (set in the admin panel) must appear in a destination's name, type or things to do. With no destinations chosen
  // every activity is open, because the route is then left to us. The server applies the same rule on submission.
  const fits = a => {
    const words = (a.keywords || []).map(k => String(k).toLowerCase().trim()).filter(Boolean);
    if (!words.length || !cw.destinations.length) return true;
    return cw.destinations.some(x => { const d = byId.get(x.id), text = [d.name, d.category, ...d.activities].join(' ').toLowerCase(); return words.some(w => text.includes(w)); });
  };
  // Drops chosen activities that no longer fit after the route changed, and tells the customer which ones.
  const prune = quiet => {
    // A vehicle that cannot seat the whole group is deselected (the server refuses it too).
    const veh = vehicles.find(x => x.id === cw.vehicleId);
    if (veh && cw.adults + cw.children > veh.capacity_max) {
      cw.vehicleId = null;
      if (!quiet) toast(`${veh.name} removed: it carries up to ${veh.capacity_max} passengers and you are ${cw.adults + cw.children} travellers. Please choose a larger vehicle.`);
    }
    const gone = cw.activities.map(id => acts.find(a => a.id === id)).filter(a => !fits(a));
    if (!gone.length) return;
    cw.activities = cw.activities.filter(id => !gone.some(a => a.id === id));
    if (!quiet) toast(`${gone.map(a => a.name).join(', ')} removed: not available at the destinations you chose.`);
  };
  prune(true);
  if (!PACE[cw.pace]) cw.pace = 'balanced';
  const save = () => { prune(); store.set('cw', cw); };
  const people = () => cw.adults + cw.children;
  const days = () => cw.startDate && cw.endDate && cw.endDate >= cw.startDate ? dayDiff(cw.startDate, cw.endDate) + 1 : 0;
  const ready = () => days() > 0;
  // How many places suit the trip length at the chosen pace. A suggestion only: the customer may add more or fewer.
  const suggested = () => Math.max(1, Math.round(Math.max(1, days() - 1) / PACE[cw.pace][2]));
  const paceNote = () => ready() ? `This sets how many places we suggest for ${plural(Math.max(1, days() - 1), 'night')}: about <b>${plural(suggested(), 'place')}</b>.` : 'This sets how many places we suggest for your trip.';
  const paceTip = () => { if (!ready()) return ''; const n = cw.destinations.length, s = suggested(), nights = plural(Math.max(1, days() - 1), 'night');
    return `<b>${PACE[cw.pace][0]} pace:</b> for ${nights} we suggest about ${plural(s, 'place')}. ${!n ? '' : n > s ? `You have chosen ${n}, which means more time on the road and shorter stays. That is fine if you prefer it; otherwise remove a stop or change your pace in step 1.` : n < s ? `You have chosen ${n}, so there is room for ${s - n} more if you like.` : `You have chosen ${n}, a good fit.`}`; };
  const otherAct = acts.find(a => a.code === 'other');
  const body = () => ({ type: 'custom', startDate: cw.startDate, endDate: cw.endDate, adults: cw.adults, children: cw.children, vehicleId: cw.vehicleId, activities: cw.activities,
    guide: guiding(), guideLanguage: guiding() ? cw.guideLang : '', guideType: guiding() ? cw.guideType : '', guideId: guiding() ? cw.guideId || null : null,
    accommodation: { mode: cw.accommodation.mode, tierId: cw.accommodation.mode === 'arrange' ? cw.accommodation.tierId : null, rooms: cw.accommodation.mode === 'arrange' ? cw.accommodation.rooms : null } });

  // ----- step 2: destination library and route -----
  function libHtml() {
    const q = search.trim().toLowerCase(), chosen = new Set(cw.destinations.map(d => d.id));
    const hits = dests.filter(d => (!cat || d.category === cat) && (!q || [d.name, d.region, d.district, CATS[d.category] || d.category, ...d.activities].join(' ').toLowerCase().includes(q)));
    return hits.length ? hits.slice(0, 60).map(d => `<button type="button" class="dest ${chosen.has(d.id) ? 'on' : ''}" data-add="${d.id}" aria-pressed="${chosen.has(d.id)}" title="${esc(d.summary)}">
      ${d.image_url ? `<img src="${esc(d.image_url.replace(/(-\d+)\.webp$/, '$1-s.webp'))}" alt="" loading="lazy">` : '<span class="noimg"></span>'}<span><b>${esc(d.name)}</b><small>${esc([CATS[d.category] || d.category, d.region].filter(Boolean).join(' · '))}</small></span><span class="add" aria-hidden="true">${chosen.has(d.id) ? '✓' : '+'}</span></button>`).join('') + (hits.length > 60 ? `<p class="fine muted" style="grid-column:1/-1">Showing 60 of ${hits.length}. Search to narrow the list.</p>` : '')
      : '<p class="muted" style="grid-column:1/-1;padding:1rem">No destinations match. Try another search, or describe the place in “Additional requests” at the end.</p>';
  }
  function routeHtml() {
    const nights = cw.destinations.reduce((s, d) => s + d.nights, 0), trip = Math.max(0, days() - 1);
    return (cw.destinations.length ? `<div class="route">${cw.destinations.map((d, i) => { const x = byId.get(d.id); return `<div class="stop"><span class="n">${i + 1}</span><span><b>${esc(x.name)}</b><br><small class="muted">${esc(x.region)}${x.typical_duration ? ' · suggested: ' + esc(x.typical_duration) : ''}</small></span>
        <span class="ctl"><button type="button" class="icon" data-mv="${i}" data-d="-1" aria-label="Move ${esc(x.name)} earlier" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" class="icon" data-mv="${i}" data-d="1" aria-label="Move ${esc(x.name)} later" ${i === cw.destinations.length - 1 ? 'disabled' : ''}>↓</button><button type="button" class="icon" data-rm="${i}" aria-label="Remove ${esc(x.name)}">✕</button></span>
        <span class="x"><span class="stepper" role="group" aria-label="Nights in ${esc(x.name)}"><button type="button" data-n="${i}" data-d="-1" aria-label="Fewer nights" ${d.nights <= 0 ? 'disabled' : ''}>−</button><output>${d.nights}</output><button type="button" data-n="${i}" data-d="1" aria-label="More nights" ${d.nights >= 30 ? 'disabled' : ''}>+</button></span><span class="fine muted">${d.nights === 0 ? 'day visit' : d.nights === 1 ? 'night' : 'nights'}</span>
          <input type="text" data-note="${i}" value="${esc(d.notes)}" maxlength="400" placeholder="Notes for this stop (optional)" aria-label="Notes for ${esc(x.name)}"></span></div>`; }).join('')}</div>`
      : '<div class="empty">Your route is empty. Add destinations from the library above, in the order you would like to visit them.</div>')
      + (cw.destinations.length && trip ? `<p class="fine ${nights > trip ? 'err' : 'muted'}" style="margin-top:.6rem">${plural(nights, 'night')} planned of ${trip} in your trip.${nights > trip ? ' That is more than your dates allow; adjust the nights or your dates.' : ''}</p>` : '');
  }

  // ----- step 6: uploads -----
  const canAnalyse = d => /\.(pdf|docx|txt)$/i.test(d.name);
  function filesHtml() {
    return `<div class="files">${cw.docs.map(d => `<div class="file"><span><span class="nm">${esc(d.name)}</span><br><span class="fine muted">${size(d.size)} · uploaded</span></span>
        <span class="row">${canAnalyse(d) ? `<button type="button" class="btn ghost sm" data-analyse="${d.id}">Analyse itinerary</button>` : ''}<button type="button" class="btn sm danger" data-del="${d.id}">Remove</button></span></div>`).join('')}
      ${ups.map((u, i) => `<div class="file ${u.error ? 'bad' : ''}"><span><span class="nm">${esc(u.name)}</span><br><span class="fine ${u.error ? 'err' : 'muted'}">${u.error ? esc(u.error) : `${size(u.size)} · uploading ${u.pct}%`}</span></span>
        <span>${u.error ? `<button type="button" class="btn sm ghost" data-dismiss="${i}">Dismiss</button>` : ''}</span>${u.error ? '' : `<span class="bar"><i style="width:${u.pct}%"></i></span>`}</div>`).join('')}</div>`;
  }
  function suggHtml() {
    if (!sugg) return '';
    if (sugg.loading) return '<div class="sugg"><p class="muted">Reading your itinerary…</p></div>';
    if (sugg.error) return `<div class="sugg"><p>${esc(sugg.error)}</p></div>`;
    const d = sugg.data, have = new Set(cw.destinations.map(x => x.id)), newD = d.destinations.filter(x => !have.has(x.id)), newA = d.activities.filter(a => !cw.activities.includes(a.id));
    const dates = d.arrival && d.departure && d.arrival >= addDays(today(), lead);
    if (!d.destinations.length && !d.activities.length && !d.dates.length) return `<div class="sugg"><p><b>${esc(d.file)}</b>: we did not recognise any destinations, activities or dates from our catalogue in this document. It will still be sent to our team with your request.</p></div>`;
    return `<div class="sugg" id="sugg"><p><b>Suggestions from ${esc(d.file)}</b></p><p class="fine muted">We matched the text of your document against our destination list. Nothing has been changed: tick what you want and add it to your plan.</p>
      ${d.destinations.length ? `<h4>Destinations found (${d.destinations.length})</h4>${newD.map(x => `<label><input type="checkbox" data-sd="${x.id}" checked> <span>${esc(x.name)} <span class="muted fine">· ${esc(x.region)}${x.mentions > 1 ? ` · mentioned ${x.mentions} times` : ''}</span></span></label>`).join('')}${d.destinations.length > newD.length ? `<p class="fine muted">${plural(d.destinations.length - newD.length, 'destination')} already in your plan.</p>` : ''}` : ''}
      ${newA.length ? `<h4>Activities mentioned</h4>${newA.map(a => `<label><input type="checkbox" data-sa="${a.id}" checked> <span>${esc(a.name)} <span class="muted fine">· matched “${a.matched.map(esc).join('”, “')}”</span></span></label>`).join('')}` : ''}
      ${dates ? `<h4>Travel dates</h4><label><input type="checkbox" data-sdate checked> <span>Use ${fmtDate(d.arrival)} to ${fmtDate(d.departure)} as my travel dates</span></label>` : d.dates.length ? `<p class="fine muted" style="margin-top:.6rem">Dates found: ${d.dates.slice(0, 6).map(x => fmtDate(x)).join(', ')}. They were not suggested because they are in the past or incomplete.</p>` : ''}
      <p class="row" style="margin-top:.9rem"><button type="button" class="btn primary sm" data-apply>Add selected to my plan</button><button type="button" class="btn ghost sm" data-nosugg>Dismiss</button></p></div>`;
  }
  function upload(file) {
    const up = cfg.upload, ext = file.name.split('.').pop().toLowerCase(), u = { name: file.name, size: file.size, pct: 0, error: '' };
    ups.push(u);
    if (!up.extensions.includes(ext)) u.error = `This file type is not accepted. Accepted: ${up.extensions.map(e => e.toUpperCase()).join(', ')}.`;
    else if (file.size > up.max_mb * 1048576) u.error = `This file is larger than ${up.max_mb} MB.`;
    else if (file.size === 0) u.error = 'This file is empty.';
    else if (cw.docs.length + ups.filter(x => !x.error).length > up.max_files) u.error = `You can attach up to ${up.max_files} files.`;
    if (u.error) return paintFiles();
    const xhr = new XMLHttpRequest(), fd = new FormData(); fd.append('file', file);
    xhr.open('POST', 'api/uploads'); xhr.setRequestHeader('X-Draft-Token', cw.key);
    xhr.upload.onprogress = e => { if (e.lengthComputable) { u.pct = Math.round(e.loaded / e.total * 100); paintFiles(); } };
    xhr.onerror = () => { u.error = 'Upload failed. Please check your connection and try again.'; paintFiles(); };
    xhr.onload = () => {
      let r = null; try { r = JSON.parse(xhr.responseText); } catch { /* not json */ }
      if (xhr.status === 201 && r) { ups = ups.filter(x => x !== u); cw.docs.push({ id: r.id, name: r.name, size: r.size }); save(); } else u.error = r?.error || 'Upload failed. Please try again.';
      paintFiles();
    };
    xhr.send(fd); paintFiles();
  }
  const paintFiles = () => { const el = $('#files'); if (el) el.innerHTML = filesHtml(); };
  const paintSugg = () => { const el = $('#suggBox'); if (el) el.innerHTML = suggHtml(); };

  // ----- panels -----
  function panel() {
    const s = cw.step;
    if (s === 0) return `<h2>Tell us about your trip</h2><p class="muted">Only the dates and number of travellers are needed. Everything else can be filled in later or left to us.</p>
      <div class="grid2">${field({ label: 'Arrival date', name: 'startDate', type: 'date', value: cw.startDate, attrs: `min="${addDays(today(), lead)}" required` })}${field({ label: 'Departure date', name: 'endDate', type: 'date', value: cw.endDate, attrs: `min="${cw.startDate || addDays(today(), lead)}" required` })}</div>
      <p class="info" id="dur" style="margin-top:1rem">${durText()}</p>
      <div class="row" style="gap:1.6rem;align-items:flex-start;margin-top:1.2rem">${stepper('adults', cw.adults, 1, maxT - cw.children, 'Adults')}${stepper('children', cw.children, 0, maxT - cw.adults, 'Children')}</div>
      <h3 style="margin:1.6rem 0 .2rem">How do you like to travel?</h3><p class="muted" id="paceNote" style="margin-bottom:.8rem">${paceNote()}</p>
      <div class="opts cols" data-f="pace">${Object.entries(PACE).map(([k, [t, d]]) => option({ name: 'pace', value: k, on: cw.pace === k, title: t, desc: d })).join('')}</div>
      ${cfg.child_policy ? `<p class="fine muted" style="margin-top:.5rem">${esc(cfg.child_policy)}</p>` : ''}
      <div class="grid2" style="margin-top:1.2rem">${field({ label: 'Starting location', name: 'startLocation', value: cw.startLocation, optional: true, attrs: 'maxlength="160" placeholder="For example: Colombo airport"' })}${field({ label: 'Ending location', name: 'endLocation', value: cw.endLocation, optional: true, attrs: 'maxlength="160" placeholder="For example: Colombo airport"' })}</div>`;
    if (s === 1) return `<h2>Where would you like to go?</h2><p class="muted">Search the library and add places to your route. Reorder them, set how long to stay and add notes. You can skip this step and let us suggest a route.</p>
      <div class="lib-tools"><input class="inp grow" id="q" type="search" placeholder="Search by place, region or activity" value="${esc(search)}" aria-label="Search destinations" style="min-width:220px"></div>
      <div class="chips" style="margin-bottom:.8rem" role="group" aria-label="Filter by type"><button type="button" class="chip ${cat ? '' : 'on'}" data-cat="">All</button>${[...new Set(dests.map(d => d.category))].filter(Boolean).map(c => `<button type="button" class="chip ${cat === c ? 'on' : ''}" data-cat="${esc(c)}">${esc(CATS[c] || c)}</button>`).join('')}</div>
      <div class="lib" id="lib">${libHtml()}</div>
      <p class="info ${ready() ? '' : 'hide'}" id="paceTip" style="margin-top:1.2rem">${paceTip()}</p>
      <h3 style="margin:1.4rem 0 .2rem">Your route <span class="muted fine" id="rc" style="font-weight:400">${cw.destinations.length ? `· ${plural(cw.destinations.length, 'stop')}` : ''}</span></h3><div id="route" data-f="destinations">${routeHtml()}</div>`;
    if (s === 2) return `<h2>What would you like to do?</h2><p class="muted">Choose as many as you like. We build these into your plan and price them in your quotation.</p>
      ${acts.some(a => !fits(a)) ? '<p class="info" style="margin-bottom:1rem">Some activities are switched off because none of the destinations on your route offer them. To choose one, go back and add a destination where it is available.</p>' : ''}
      <div class="opts cols" data-f="activities">${acts.map(a => option({ name: 'act', value: a.id, multi: true, on: cw.activities.includes(a.id), off: !fits(a), title: a.name, desc: fits(a) ? a.description : 'Not available at your destinations', price: a.price ? `${money(a.price)}<br><span class="fine muted">${a.unit === 'per_person' ? 'per person' : 'per booking'}</span>` : '' })).join('')}</div>
      <div style="margin-top:1rem" class="${otherAct && cw.activities.includes(otherAct.id) ? '' : 'hide'}" id="otherBox">${field({ label: 'Describe the other activities you have in mind', name: 'otherActivities', value: cw.otherActivities, optional: true, attrs: 'maxlength="600" placeholder="For example: cooking class, cycling, ayurveda"' })}</div>`;
    if (s === 3) return `<h2>Choose your vehicle</h2><p class="muted">Every vehicle comes with a driver for the whole trip, priced per day.</p>
      <div class="opts" data-f="vehicleId">${vehicles.map(v => option({ name: 'veh', value: v.id, on: cw.vehicleId === v.id, off: people() > v.capacity_max, cls: 'veh', extra: vehicleArt(v), title: `${v.name}`, desc: `${v.models} · ${capacity(v)}${people() > v.capacity_max ? ` · too small for ${people()} travellers` : ''}`, price: `${money(v.daily_rate)}<br><span class="fine muted">per day</span>` })).join('')}
        ${option({ name: 'veh', value: '', on: !cw.vehicleId, title: 'Not sure yet', desc: vehicles.every(v => people() > v.capacity_max) ? `Your group of ${people()} is larger than one vehicle carries. We will plan the right vehicles for you in the quotation.` : 'We recommend a vehicle for your group and route in the quotation.' })}</div>
      <details style="margin-top:1rem"><summary class="link">What is included with the vehicle?</summary><div class="inex" style="margin-top:.7rem"><ul class="ticks">${cfg.vehicle_inclusions.map(i => `<li>${esc(i)}</li>`).join('')}</ul><ul class="crosses">${cfg.vehicle_exclusions.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div></details>${guideHtml()}`;
    if (s === 4) { const a = cw.accommodation; return `<h2>Where will you stay?</h2><p class="muted">Accommodation is priced separately from transport.</p>
      <div class="opts" data-f="mode">${Object.entries(ACC).map(([k, [t, d]]) => option({ name: 'mode', value: k, on: a.mode === k, title: t, desc: d })).join('')}</div>
      ${a.mode === 'arrange' ? `<h3 style="margin:1.4rem 0 .7rem">What level of accommodation?</h3><div class="opts" data-f="tierId">${tiers.map(t => option({ name: 'tier', value: t.id, on: a.tierId === t.id, title: t.name, desc: t.description, price: t.price ? `${money(t.price)}<br><span class="fine muted">per room per night</span>` : '<span class="muted">Quoted</span>' })).join('')}</div>
        <div style="margin-top:1rem">${stepper('rooms', a.rooms, 1, 30, 'Rooms needed')}</div>` : ''}`; }
    if (s === 5) { const up = cfg.upload; return `<h2>Share documents with us</h2><p class="muted">Optional. Attach an itinerary you already have, flight details or reference pictures so we can plan around them.</p>
      <div class="drop" id="drop" tabindex="0" role="button" aria-label="Upload documents"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <p><b>Drag and drop files here</b> or <span class="link">choose files</span></p><p class="fine muted">${up.extensions.map(e => e.toUpperCase()).join(', ')} · up to ${up.max_mb} MB each · ${up.max_files} files maximum</p>
        <input type="file" id="pick" class="hide" multiple accept="${up.extensions.map(e => '.' + e).join(',')}"></div>
      <div id="files">${filesHtml()}</div><div id="suggBox">${suggHtml()}</div>
      <p class="fine muted" style="margin-top:1rem">Files are stored securely and only seen by our travel team. “Analyse itinerary” reads a PDF, DOCX or TXT file and suggests matching destinations and dates for you to review.</p>`; }
    const stops = cw.destinations.map(d => `<li>${esc(byId.get(d.id).name)} <span class="muted">· ${d.nights ? plural(d.nights, 'night') : 'day visit'}${d.notes ? ' · ' + esc(d.notes) : ''}</span></li>`).join('');
    const v = vehicles.find(x => x.id === cw.vehicleId), a = cw.accommodation, tier = tiers.find(t => t.id === a.tierId);
    const sec = (i, title, html) => `<section><header><h4>${title}</h4><button type="button" class="link" data-goto="${i}">Edit</button></header>${html}</section>`;
    return `<h2>Review and send your request</h2><p class="muted">Check your plan. Anything left blank is fine: our team will suggest options in your quotation.</p>
      <div class="rev">
        ${sec(0, 'Travel dates and travellers', `<p>${fmtDay(cw.startDate)} to ${fmtDay(cw.endDate)} · ${plural(days(), 'day')} / ${plural(days() - 1, 'night')}</p><p>${plural(cw.adults, 'adult')}${cw.children ? ', ' + plural(cw.children, 'child', 'children') : ''}${cw.startLocation ? ` · starting at ${esc(cw.startLocation)}` : ''}${cw.endLocation ? ` · ending at ${esc(cw.endLocation)}` : ''}</p><p>Travel pace: ${PACE[cw.pace][0]} <span class="muted">· ${PACE[cw.pace][1].toLowerCase()}</span></p>`)}
        ${sec(1, 'Destinations', stops ? `<ol>${stops}</ol>` : '<p class="muted">None selected. We will suggest a route.</p>')}
        ${sec(2, 'Activities', cw.activities.length ? `<p>${cw.activities.map(id => esc(acts.find(x => x.id === id).name)).join(', ')}${cw.otherActivities ? `<br><span class="muted">${esc(cw.otherActivities)}</span>` : ''}</p>` : '<p class="muted">None selected.</p>')}
        ${sec(3, 'Vehicle', v ? `<p>${esc(v.name)} <span class="muted">· ${esc(v.models)} · ${money(v.daily_rate)} per day</span></p>${quote?.meta?.vehicle_warning ? `<p class="fine err">${esc(quote.meta.vehicle_warning)}</p>` : ''}` : '<p class="muted">Not chosen. We will recommend one.</p>')}
        ${G.types.length ? sec(3, 'Travel guide', guiding() ? `<p>${guideText()}</p>` : '<p class="muted">No guide added.</p>') : ''}
        ${sec(4, 'Accommodation', `<p>${esc(ACC[a.mode][0])}${a.mode === 'arrange' ? ` <span class="muted">· ${tier ? esc(tier.name) : 'level not chosen'} · ${plural(a.rooms, 'room')}</span>` : ''}</p>`)}
        ${sec(5, 'Uploaded documents', cw.docs.length ? `<ul>${cw.docs.map(d => `<li>${esc(d.name)} <span class="muted">· ${size(d.size)}</span></li>`).join('')}</ul>` : '<p class="muted">None.</p>')}
      </div>
      <h3 style="margin:1.5rem 0 .7rem">Estimated cost</h3><div class="card" style="box-shadow:none" id="est">${priceLines(quote, { title: 'Estimated total', note: 'An estimate only. Our team reviews every custom request and sends a final quotation.' })}</div>
      <h3 style="margin:1.5rem 0 .7rem">Your details</h3>${customerFields(cw.customer)}
      <div style="margin-top:1rem">${field({ label: 'Additional requests', name: 'requests', type: 'textarea', value: cw.requests, optional: true, attrs: 'maxlength="3000" placeholder="Anything else we should know: pace, interests, budget, special occasions…"' })}</div>
      <p class="info" style="margin-top:1rem">${esc(cfg.terms || '')}</p>`;
  }
  const durText = () => days() ? `Travel duration: <b>${plural(days(), 'day')} / ${plural(days() - 1, 'night')}</b> · ${fmtDay(cw.startDate)} to ${fmtDay(cw.endDate)}` : 'Choose your arrival and departure dates to see your travel duration.';
  function summary() {
    const v = vehicles.find(x => x.id === cw.vehicleId);
    return `<h3>Your custom tour</h3><dl><dt>Dates</dt><dd>${ready() ? `${fmtDate(cw.startDate)} to ${fmtDate(cw.endDate)}` : '<span class="muted">Not set</span>'}</dd>
      ${ready() ? `<dt>Duration</dt><dd>${plural(days(), 'day')}</dd>` : ''}<dt>Travellers</dt><dd>${plural(cw.adults, 'adult')}${cw.children ? ', ' + plural(cw.children, 'child', 'children') : ''}</dd><dt>Pace</dt><dd>${PACE[cw.pace][0]}</dd>
      <dt>Destinations</dt><dd>${cw.destinations.length || '<span class="muted">None yet</span>'}</dd><dt>Activities</dt><dd>${cw.activities.length || '<span class="muted">None yet</span>'}</dd>
      <dt>Vehicle</dt><dd>${v ? esc(v.name) : '<span class="muted">Not chosen</span>'}</dd>${guiding() ? `<dt>Guide</dt><dd>${guideText()}</dd>` : ''}<dt>Stay</dt><dd>${{ self: 'Own arrangement', recommend: 'Recommendations', arrange: 'Arranged by us' }[cw.accommodation.mode]}</dd>
      ${cw.docs.length ? `<dt>Documents</dt><dd>${cw.docs.length}</dd>` : ''}</dl>
      ${ready() ? priceLines(quote, { title: 'Estimate', note: 'Final price is confirmed in your quotation.' }) : '<p class="muted fine">Add your dates to see an estimate.</p>'}`;
  }
  function draw(focus) {
    app().innerHTML = `<div class="wrap"><div class="page-head"><p class="crumb"><a href="#/">Booking home</a> / Build your own tour</p><h1 style="font-size:clamp(1.6rem,3.4vw,2.3rem)">Build your own Sri Lanka tour</h1></div>
      ${stepsNav(STEPS, cw.step, cw.reached)}
      <div class="wiz"><form class="panel" id="wz" novalidate><div class="alert-slot"></div>${panel()}
        <div class="nav-row">${cw.step ? '<button class="btn ghost" type="button" data-back>Back</button>' : '<button class="btn ghost" type="button" data-reset>Start again</button>'}
          <button class="btn primary" type="submit" ${busy ? 'disabled' : ''}>${cw.step === STEPS.length - 1 ? 'Send my request' : cw.step === 0 ? 'Continue' : 'Continue'}</button></div></form>
        <aside class="card sticky sum" id="sum">${summary()}</aside></div></div>
      <div class="mbar"><span><small>Estimate</small><b>${quote && ready() ? money(quote.total) : '—'}</b></span><a href="#sum" data-sum>View summary</a></div>`;
    if (focus) { $('#app').focus({ preventScroll: true }); scrollTo({ top: 0, behavior: 'smooth' }); }
    if (cw.step === 3) findGuides();
  }
  const paintSum = () => { if (!$('#sum')) return; $('#sum').innerHTML = summary(); const mb = $('.mbar b'); if (mb) mb.innerHTML = quote && ready() ? money(quote.total) : '—'; const est = $('#est'); if (est) est.innerHTML = priceLines(quote, { title: 'Estimated total', note: 'An estimate only. Our team reviews every custom request and sends a final quotation.' }); };
  const refresh = debounce(async () => {
    if (!ready()) { quote = null; paintSum(); return; }
    try { quote = await api('quote', { body: body() }); } catch (e) { quote = null; if ($('#wz') && cw.step === 0) showErrors($('#wz'), e); }
    paintSum();
  }, 200);
  const redraw = () => { const y = scrollY; draw(); scrollTo(0, y); };
  const paintRoute = () => { $('#route').innerHTML = routeHtml(); $('#lib').innerHTML = libHtml(); $('#rc').textContent = cw.destinations.length ? `· ${plural(cw.destinations.length, 'stop')}` : ''; if ($('#paceTip')) $('#paceTip').innerHTML = paceTip(); paintSum(); save(); };
  function capture() { // read free-text inputs of the current step into state
    const f = $('#wz'); if (!f) return;
    for (const k of ['startLocation', 'endLocation', 'otherActivities', 'requests']) if (f.elements[k]) cw[k] = f.elements[k].value;
    for (const k of ['name', 'email', 'phone', 'country']) if (f.elements[k]) cw.customer[k] = f.elements[k].value;
    save();
  }
  function validate() {
    if (cw.step === 0) {
      if (!cw.startDate) throw fail('Please choose your arrival date.', { startDate: 'Required.' });
      if (!cw.endDate) throw fail('Please choose your departure date.', { endDate: 'Required.' });
      if (cw.endDate < cw.startDate) throw fail('Your departure date is before your arrival date.', { endDate: 'Must be on or after arrival.' });
    }
    if (cw.step === 5 && ups.some(u => !u.error)) throw fail('Please wait for your uploads to finish.');
  }

  app().oninput = e => {
    if (e.target.id === 'q') { search = e.target.value; $('#lib').innerHTML = libHtml(); }
    else if (e.target.dataset.note !== undefined) { cw.destinations[Number(e.target.dataset.note)].notes = e.target.value; save(); }
  };
  app().onclick = async e => {
    const t = e.target, hit = sel => t.closest(sel);
    let el;
    if ((el = hit('[data-step]'))) { const k = el.dataset.step, d = Number(el.dataset.d); capture(); if (k === 'rooms') cw.accommodation.rooms = Math.max(1, cw.accommodation.rooms + d); else cw[k] = Math.max(k === 'adults' ? 1 : 0, cw[k] + d); save(); redraw(); refresh(); }
    else if ((el = hit('[data-goto]')) && !el.disabled) { capture(); cw.step = Number(el.dataset.goto); save(); draw(true); }
    else if (hit('[data-back]')) { capture(); cw.step--; save(); draw(true); }
    else if (hit('[data-reset]')) { if (confirm('Clear everything and start again?')) { cw.docs.forEach(d => api('uploads/' + d.id, { method: 'DELETE', headers: { 'X-Draft-Token': cw.key } }).catch(() => {})); cw = fresh(); quote = null; save(); draw(true); } }
    else if (hit('[data-sum]')) { e.preventDefault(); $('#sum').scrollIntoView({ behavior: 'smooth' }); }
    else if ((el = hit('[data-cat]'))) { cat = el.dataset.cat; $$('.chip').forEach(c => c.classList.toggle('on', c === el)); $('#lib').innerHTML = libHtml(); }
    else if ((el = hit('[data-add]'))) { const id = Number(el.dataset.add), i = cw.destinations.findIndex(d => d.id === id); if (i >= 0) cw.destinations.splice(i, 1); else if (cw.destinations.length >= 40) return toast('You can add up to 40 destinations.'); else cw.destinations.push({ id, nights: 1, notes: '' }); paintRoute(); }
    else if ((el = hit('[data-rm]'))) { cw.destinations.splice(Number(el.dataset.rm), 1); paintRoute(); }
    else if ((el = hit('[data-mv]'))) { const i = Number(el.dataset.mv), j = i + Number(el.dataset.d); [cw.destinations[i], cw.destinations[j]] = [cw.destinations[j], cw.destinations[i]]; paintRoute(); $(`[data-mv="${j}"][data-d="${el.dataset.d}"]:not(:disabled)`)?.focus(); }
    else if ((el = hit('[data-n]'))) { const d = cw.destinations[Number(el.dataset.n)]; d.nights = Math.min(30, Math.max(0, d.nights + Number(el.dataset.d))); paintRoute(); }
    else if (hit('#drop') && !hit('#pick')) $('#pick').click();
    else if ((el = hit('[data-del]'))) { const id = Number(el.dataset.del); el.disabled = true; try { await api('uploads/' + id, { method: 'DELETE', headers: { 'X-Draft-Token': cw.key } }); } catch (err) { if (err.status !== 404) { el.disabled = false; return toast(err.message); } } cw.docs = cw.docs.filter(d => d.id !== id); if (sugg?.docId === id) sugg = null; save(); paintFiles(); paintSugg(); paintSum(); }
    else if ((el = hit('[data-dismiss]'))) { ups.splice(Number(el.dataset.dismiss), 1); paintFiles(); }
    else if ((el = hit('[data-analyse]'))) { const id = Number(el.dataset.analyse); sugg = { docId: id, loading: true }; paintSugg(); try { sugg = { docId: id, data: await api(`uploads/${id}/analyze`, { method: 'POST', headers: { 'X-Draft-Token': cw.key } }) }; } catch (err) { sugg = { docId: id, error: err.message }; } paintSugg(); $('#suggBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    else if (hit('[data-nosugg]')) { sugg = null; paintSugg(); }
    else if (hit('[data-apply]')) {
      const ds = $$('[data-sd]:checked').map(c => Number(c.dataset.sd)), as = $$('[data-sa]:checked').map(c => Number(c.dataset.sa)), useDates = $('[data-sdate]')?.checked;
      ds.forEach(id => { if (cw.destinations.length < 40 && !cw.destinations.some(d => d.id === id)) cw.destinations.push({ id, nights: 1, notes: '' }); });
      cw.activities = [...new Set([...cw.activities, ...as])];
      if (useDates) { cw.startDate = sugg.data.arrival; cw.endDate = sugg.data.departure; datesMoved(); }
      const parts = [ds.length && plural(ds.length, 'destination'), as.length && plural(as.length, 'activity', 'activities'), useDates && 'travel dates'].filter(Boolean);
      sugg = null; save(); paintSugg(); refresh(); paintSum();
      toast(parts.length ? `Added to your plan: ${parts.join(', ')}. Review them in the earlier steps.` : 'Nothing was selected.');
    }
  };
  app().onkeydown = e => { if (e.target.id === 'drop' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); $('#pick').click(); } };
  app().onchange = e => {
    const n = e.target.name, v = e.target.value;
    if (e.target.id === 'pick') { [...e.target.files].forEach(upload); e.target.value = ''; return; }
    if (n === 'guide' || n === 'guideLang' || n === 'guideType' || n === 'guideId') {
      if (n === 'guide') cw.guide = e.target.checked; else if (n === 'guideLang') cw.guideLang = v; else if (n === 'guideType') cw.guideType = v;
      if (n === 'guideId') { cw.guideId = Number(v) || null; cw.guideName = avail?.find(g => g.id === cw.guideId)?.name || ''; } else if (n !== 'guide') { cw.guideId = null; cw.guideName = ''; }
      save(); redraw(); refresh(); return;
    }
    if (n === 'startDate' || n === 'endDate') { cw[n] = v; datesMoved(); if (n === 'startDate') { const en = $('[name=endDate]'); en.min = v || en.min; if (cw.endDate && v && cw.endDate < v) { cw.endDate = ''; en.value = ''; } } clearErrors($('#wz')); $('#dur').innerHTML = durText(); $('#paceNote').innerHTML = paceNote(); save(); refresh(); paintSum(); return; }
    if (n === 'act') { const id = Number(v); if (e.target.checked && !fits(acts.find(a => a.id === id))) { e.target.checked = false; return toast('That activity is not available at the destinations you chose.'); } cw.activities = e.target.checked ? [...new Set([...cw.activities, id])] : cw.activities.filter(x => x !== id); e.target.closest('.opt').classList.toggle('on', e.target.checked); if (otherAct) $('#otherBox').classList.toggle('hide', !cw.activities.includes(otherAct.id)); save(); refresh(); paintSum(); return; }
    if (n === 'veh') { const pick = vehicles.find(x => x.id === Number(v)); if (pick && people() > pick.capacity_max) { e.target.checked = false; return toast(`${pick.name} carries up to ${pick.capacity_max} passengers. Please choose a larger vehicle.`); } cw.vehicleId = v ? Number(v) : null; save(); redraw(); refresh(); return; }
    if (n === 'pace') { if (PACE[v]) cw.pace = v; $$('[data-f=pace] .opt').forEach(o => o.classList.toggle('on', o.querySelector('input').checked)); $('#paceNote').innerHTML = paceNote(); save(); paintSum(); return; }
    if (n === 'mode') { cw.accommodation.mode = v; if (v === 'arrange' && cw.accommodation.rooms < 1) cw.accommodation.rooms = Math.max(1, Math.ceil(people() / 2)); save(); redraw(); refresh(); return; }
    if (n === 'tier') { cw.accommodation.tierId = Number(v); save(); redraw(); refresh(); return; }
    capture();
  };
  for (const ev of ['dragenter', 'dragover']) app().addEventListener(ev, onDrag);
  app().ondragleave = e => { if (e.target.id === 'drop') e.target.classList.remove('over'); };
  app().ondrop = e => { const d = e.target.closest?.('#drop'); if (!d) return; e.preventDefault(); d.classList.remove('over'); [...e.dataTransfer.files].forEach(upload); };
  app().onsubmit = async e => {
    e.preventDefault(); const form = $('#wz');
    try {
      clearErrors(form); capture(); validate();
      if (cw.step < STEPS.length - 1) {
        if (cw.step === 0) { quote = await api('quote', { body: body() }); if (cw.accommodation.rooms < 1 || !cw.reached) cw.accommodation.rooms = Math.max(1, Math.ceil(people() / 2)); }
        cw.step++; cw.reached = Math.max(cw.reached, cw.step); save(); draw(true); return;
      }
      checkCustomer(cw.customer);
      busy = true; const b = form.querySelector('[type=submit]'); b.disabled = true; b.textContent = 'Sending…';
      const out = await api('bookings', { body: { ...body(), expectedTotal: quote?.total, pace: cw.pace, startLocation: cw.startLocation, endLocation: cw.endLocation, otherActivities: cw.otherActivities, destinations: cw.destinations, requests: cw.requests, customer: cw.customer, idempotencyKey: cw.key } });
      store.del('cw'); cw = null; S.last = out; location.hash = '#/done';
    } catch (err) { busy = false; const b = form.querySelector('[type=submit]'); if (b) { b.disabled = false; if (cw?.step === STEPS.length - 1) b.textContent = 'Send my request'; }
      // The estimate changed since it was shown: show the new one, and the customer sends again.
      if (err.fields?.expectedTotal) { try { quote = await api('quote', { body: body() }); } catch { quote = null; } paintSum(); }
      showErrors(form, err); }
  };
  S.hold = () => ups.some(u => !u.error); // files still uploading: the page is not redrawn under them
  draw(); refresh();
}
function onDrag(e) { const d = e.target.closest?.('#drop'); if (d) { e.preventDefault(); d.classList.add('over'); } }
