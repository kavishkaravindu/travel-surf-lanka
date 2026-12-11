// Customer booking site: start-up, routing, home page and the confirmation screen.
import { $, $$, esc, S, api, app, cached, money, bg, plural, setTitle, loading, errorPage, fmtDate, store, watchContent } from './core.js';
import { packageList, packageDetail, packageBook } from './packages.js';
import { customTour } from './custom.js';
import { vehicleHire } from './vehicle.js';
import { track } from './track.js';

const routes = [
  [/^\/?$/, home, ''],
  [/^\/packages$/, packageList, 'packages'],
  [/^\/packages\/([a-z0-9-]+)$/, packageDetail, 'packages'],
  [/^\/packages\/([a-z0-9-]+)\/book$/, packageBook, 'packages'],
  [/^\/custom$/, customTour, 'custom'],
  [/^\/vehicle$/, vehicleHire, 'vehicle'],
  [/^\/track$/, track, 'track'],
  [/^\/done$/, done, ''],
];
let routeSeq = 0, routeDone = 0;
async function route() {
  const path = location.hash.replace(/^#/, '') || '/', seq = ++routeSeq;
  const hit = routes.find(r => r[0].test(path));
  if (!hit) { location.hash = '#/'; return; }
  // Inside one of the three ways to book, the other two are hidden so the visitor stays on the path they chose.
  // "My booking" always stays; the logo and the "Booking home" link lead back to all the options.
  const flow = ['packages', 'custom', 'vehicle'].includes(hit[2]);
  $$('#nav a').forEach(a => { a.classList.toggle('on', a.dataset.nav === hit[2]); a.hidden = flow && a.dataset.nav !== hit[2] && a.dataset.nav !== 'track'; });
  $('#nav').classList.remove('open'); $('#menuBtn').setAttribute('aria-expanded', 'false');
  S.hold = null;
  const el = app(); el.onclick = el.onchange = el.onsubmit = el.oninput = el.onkeydown = el.ondrop = el.ondragleave = null;
  try { await hit[1](...path.match(hit[0]).slice(1)); } catch (e) { if (seq === routeSeq) errorPage(e); }
  // Pages load their data before they draw. If the visitor moved on meanwhile and the newer page has already been
  // drawn, this older one has just been drawn over it: draw the current page again.
  if (seq < routeDone) return route();
  routeDone = seq;
  if (seq === routeSeq && !S.keepScroll) { window.scrollTo(0, 0); }
  S.keepScroll = false;
}

async function home() {
  setTitle('Book your Sri Lanka journey');
  loading();
  const [pkgs, vehicles, dests] = await Promise.all([cached('packages'), cached('vehicles'), cached('destinations')]);
  const c = S.config, fromPkg = pkgs.length ? Math.min(...pkgs.map(p => p.price_adult)) : null, fromVeh = vehicles.length ? Math.min(...vehicles.map(v => v.daily_rate)) : null;
  const pic = slug => dests.find(d => d.slug === slug && d.image_url)?.image_url || '';
  const heroImg = pkgs[0]?.cover_image || pic('sigiriya') || dests.find(d => d.image_url)?.image_url || '';
  app().innerHTML = `
  <section class="hero"${bg(heroImg)}><div class="wrap">
    <p class="eyebrow">${esc(c.company_name)} · Travel booking</p>
    <h1>Plan and book your Sri Lanka journey</h1>
    <p class="lead">Choose a ready-made package, build your own route across the island, or simply hire a private vehicle with a driver. Tell us what you need and we reply with a clear quotation.</p>
  </div></section>
  <div class="wrap"><div class="cats">
    <a class="cat" href="#/packages"><div class="ph"${bg(pkgs[1]?.cover_image || pkgs[0]?.cover_image || pic('galle-fort'))}></div><div class="bd">
      <span class="tag">Option A</span><h2>Travel packages</h2><p>${pkgs.length ? plural(pkgs.length, 'ready-made itinerary', 'ready-made itineraries') : 'Ready-made itineraries'} with transport, stays and a day-by-day plan.</p>
      <ul><li>Fixed route and price</li><li>Choose your stay and vehicle</li><li>Compare side by side</li></ul>
      <span class="btn primary">${fromPkg ? `From ${money(fromPkg)} per adult` : 'View packages'}</span></div></a>
    <a class="cat" href="#/custom"><div class="ph"${bg(pic('nine-arch') || pic('ella'))}></div><div class="bd">
      <span class="tag">Option B</span><h2>Build your own tour</h2><p>Pick destinations, activities, a vehicle and how you want to stay. We turn it into a quotation.</p>
      <ul><li>${dests.length ? dests.length + ' destinations to choose from' : 'Choose your destinations'}</li><li>Upload an itinerary you already have</li><li>No obligation until you approve</li></ul>
      <span class="btn primary">Start planning</span></div></a>
    <a class="cat" href="#/vehicle"><div class="ph"${bg(pic('nuwara-eliya') || pic('haputale'))}></div><div class="bd">
      <span class="tag">Option C</span><h2>Hire a vehicle</h2><p>A private air-conditioned vehicle with a driver, priced per day. Go wherever you like.</p>
      <ul><li>${vehicles.length ? plural(vehicles.length, 'vehicle size') : 'Several vehicle sizes'}</li><li>Fuel, tolls and driver included</li><li>Instant price calculator</li></ul>
      <span class="btn primary">${fromVeh ? `From ${money(fromVeh)} per day` : 'Calculate a price'}</span></div></a>
  </div></div>
  <section class="block"><div class="wrap">
    <p class="eyebrow">How booking works</p><h2>A request first, a confirmed trip after you approve</h2>
    <div class="how">
      <div><h3>Send your request</h3><p class="muted">Pick one of the three options and tell us your dates and travellers. You see an estimated price before you send anything.</p></div>
      <div><h3>Receive a quotation</h3><p class="muted">Our team checks availability and sends a final quotation. Use your booking reference to open it here at any time.</p></div>
      <div><h3>Approve and travel</h3><p class="muted">Approve the quotation when you are happy with it.${c.payment_gateway === 'none' ? ' No card details are taken on this site; we send payment instructions with your confirmation.' : ''}</p></div>
    </div>
    <p style="margin-top:1.6rem" class="row"><a class="btn ghost" href="#/track">Already sent a request? Open my booking</a>${c.main_site_url ? `<a class="btn ghost" href="${esc(c.main_site_url)}">Back to the main website</a>` : ''}</p>
  </div></section>`;
}

/** Shown right after a request is submitted. */
function done() {
  const b = S.last;
  if (!b) { location.hash = '#/track'; return; }
  setTitle('Request received');
  app().innerHTML = `<div class="wrap page-head" style="max-width:760px">
    <p class="eyebrow">Request received</p><h1>Thank you, ${esc(b.customer.name.split(' ')[0])}.</h1>
    <p>Your ${esc(b.type_label.toLowerCase())} request has been sent to our team. This is a request, not yet a confirmed booking, and nothing has been charged.</p>
    <div class="card" style="margin-top:1.4rem">
      <p class="muted fine">Your booking reference</p><p class="ref">${esc(b.reference)}</p>
      <p class="fine muted" style="margin-top:.3rem">Keep this reference. Together with <b>${esc(b.customer.email)}</b> it opens your booking and quotation.</p>
      <div class="lines" style="margin-top:1rem">
        <div class="line"><span>Travel dates</span><b>${fmtDate(b.start_date)} to ${fmtDate(b.end_date)}</b></div>
        ${b.details?.guide ? `<div class="line"><span>Travel guide</span><b>${esc([b.details.guide.guide_name || (b.details.guide.guides > 1 ? b.details.guide.guides + ' guides' : 'Yes'), b.details.guide.type && (b.details.guide.type === 'group' ? 'group guide' : 'private guide'), b.details.guide.language].filter(Boolean).join(', '))}</b></div>` : ''}
        <div class="line"><span>Estimated total</span><b>${money(b.estimate_total)}</b></div>
        ${b.documents.length ? `<div class="line"><span>Documents attached</span><b>${b.documents.length}</b></div>` : ''}
      </div>
    </div>
    <div class="how" style="grid-template-columns:1fr">
      <div><h3>What happens next</h3><p class="muted">We review your request and check availability, then prepare your final quotation. You can open it under “My booking” and approve it or ask for changes.</p></div>
    </div>
    <p class="row no-print" style="margin-top:1.4rem"><a class="btn primary" id="openMine" href="#/track">Open my booking</a><button class="btn ghost" id="printDone" type="button">Print this page</button><a class="btn ghost" href="#/">Back to booking home</a></p>
  </div>`;
  $('#printDone').addEventListener('click', () => window.print());
  // Only this button hands the new booking to "My booking"; any other visit to that page starts empty.
  $('#openMine').addEventListener('click', () => store.set('track', { reference: b.reference, email: b.customer.email }));
}

/** Puts the business settings on the page: name, contact line and the display currencies. Runs again when they change. */
function applyConfig() {
  const c = S.config;
  $('#brand').textContent = c.company_name; $('#footName').textContent = `© ${new Date().getFullYear()} ${c.company_name}`;
  $('#footContact').textContent = [c.contact_email, c.contact_phone].filter(Boolean).join(' · ');
  const others = (c.display_currencies || []).filter(x => x.code !== c.currency.code), sel = $('#cur'), saved = store.get('cur');
  sel.classList.toggle('hide', !others.length);
  sel.innerHTML = [{ ...c.currency, rate: 1 }, ...others].map(x => `<option value="${esc(x.code)}">${esc(x.code)}</option>`).join('');
  S.cur = others.find(x => x.code === saved) || null; sel.value = S.cur ? S.cur.code : c.currency.code;
  sel.onchange = () => { S.cur = others.find(x => x.code === sel.value) || null; store.set('cur', sel.value); S.keepScroll = true; route(); };
}

// Something customers see was changed in the admin dashboard: fetch the settings again and redraw the page that is
// open, with the visitor's own choices kept. A visitor who is typing, or whose files are uploading, is not
// interrupted: the page is redrawn as soon as they pause.
let stale = false;
async function refreshPage() {
  const a = document.activeElement, typing = a && app().contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(checkbox|radio|file|button|submit)$/.test(a.type)));
  if (typing || S.hold?.()) { stale = true; return; }
  stale = false;
  try { S.config = await api('config'); } catch { stale = true; return; }
  applyConfig();
  // "My booking" and the confirmation show one booking, not the catalogue: they are left as they are.
  if (/^\/(track|done)$/.test(location.hash.replace(/^#/, ''))) return;
  const y = scrollY; S.keepScroll = true; await route(); scrollTo(0, y);
}

async function start() {
  try { S.config = await api('config'); } catch (e) { S.config = { company_name: 'Travel booking', currency: { code: 'USD', symbol: '$' }, display_currencies: [] }; errorPage(e); return; }
  applyConfig();
  watchContent(refreshPage);
  setInterval(() => { if (stale) refreshPage(); }, 3000);
  $('#menuBtn').addEventListener('click', () => { const open = $('#nav').classList.toggle('open'); $('#menuBtn').setAttribute('aria-expanded', String(open)); });
  window.addEventListener('hashchange', route);
  route();
}
start();
