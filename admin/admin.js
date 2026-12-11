// Travel Admin dashboard: sign-in, navigation and hash routing.
import { api, state, $, esc, can, toast, fail, setView, initEvents, setUnauth, closeModal, empty } from './core.js';
import { destinations, vehicles, vehicleRates, pricing, team } from './catalogue.js';
import { packages, packageForm, itineraries } from './packages.js';
import { bookings, bookingDetail } from './bookings.js';
import { calendar } from './calendar.js';
import { guides } from './guides.js';
import { dashboard, customers, customerDetail, documents, quotations, payments, reports, settings, account } from './misc.js';

// [group, hash, label, permission area]
const NAV = [
  ['Operations', '#/dashboard', 'Dashboard', 'bookings'], ['Operations', '#/bookings', 'Bookings', 'bookings'], ['Operations', '#/custom-requests', 'Custom tour requests', 'bookings'], ['Operations', '#/calendar', 'Tour planner calendar', 'bookings'],
  ['Operations', '#/customers', 'Customers', 'bookings'], ['Operations', '#/quotations', 'Quotations', 'bookings'], ['Operations', '#/payments', 'Payments', 'finance'], ['Operations', '#/documents', 'Documents', 'bookings'],
  ['Catalogue', '#/packages', 'Fixed packages', 'catalogue'], ['Catalogue', '#/itineraries', 'Itineraries', 'catalogue'], ['Catalogue', '#/destinations', 'Destinations', 'catalogue'],
  ['Catalogue', '#/vehicles', 'Vehicles', 'catalogue'], ['Catalogue', '#/vehicle-rates', 'Vehicle rates', 'catalogue'], ['Catalogue', '#/guides', 'Travel Guides', 'catalogue'], ['Catalogue', '#/pricing', 'Pricing and services', 'catalogue'],
  ['Business', '#/reports', 'Reports and revenue', 'finance'], ['Business', '#/settings', 'Settings', 'settings'], ['Business', '#/team', 'Team', 'users'],
];
const ROUTES = [
  [/^#\/dashboard$/, 'bookings', dashboard], [/^#\/bookings$/, 'bookings', () => bookings('all')], [/^#\/custom-requests$/, 'bookings', () => bookings('custom')], [/^#\/calendar$/, 'bookings', calendar], [/^#\/guides$/, 'catalogue', guides], [/^#\/bookings\/(\d+)$/, 'bookings', m => bookingDetail(Number(m[1]))],
  [/^#\/customers$/, 'bookings', customers], [/^#\/customers\/(\d+)$/, 'bookings', m => customerDetail(Number(m[1]))], [/^#\/quotations$/, 'bookings', quotations], [/^#\/payments$/, 'finance', payments], [/^#\/documents$/, 'bookings', documents],
  [/^#\/packages$/, 'catalogue', packages], [/^#\/packages\/new$/, 'catalogue', () => packageForm(null)], [/^#\/packages\/(\d+)(?:\/(itinerary))?$/, 'catalogue', m => packageForm(Number(m[1]), m[2])],
  [/^#\/itineraries$/, 'catalogue', itineraries], [/^#\/destinations$/, 'catalogue', destinations], [/^#\/vehicles$/, 'catalogue', vehicles], [/^#\/vehicle-rates$/, 'catalogue', vehicleRates], [/^#\/pricing$/, 'catalogue', pricing],
  [/^#\/reports$/, 'finance', reports], [/^#\/settings$/, 'settings', settings], [/^#\/team$/, 'users', team], [/^#\/account$/, null, account],
];

function drawNav() {
  const cur = location.hash || '#/dashboard', items = NAV.filter(n => can(n[3]));
  const active = h => cur === h || (h !== '#/dashboard' && cur.startsWith(h + '/'));
  $('#nav').innerHTML = [...new Set(items.map(n => n[0]))].map(g => `<div class="nav-g">${esc(g)}</div>` + items.filter(n => n[0] === g).map(n => `<a href="${n[1]}"${active(n[1]) ? ' class="on" aria-current="page"' : ''}>${esc(n[2])}</a>`).join('')).join('');
  $('#who').innerHTML = `<a href="#/account"${cur === '#/account' ? ' class="on"' : ''}><b>${esc(state.me.user.name)}</b><span>${esc(state.me.user.role)} · my account</span></a><button type="button" class="btn sm ghost" data-act="logout">Sign out</button>`;
}

let token = 0;
async function route() {
  if (!state.me) return;
  closeModal(); document.body.classList.remove('nav-open');
  const hash = location.hash || '#/dashboard', mine = ++token;
  drawNav();
  for (const [re, area, fn] of ROUTES) {
    const m = hash.match(re); if (!m) continue;
    if (area && !can(area)) { setView(empty('Your role does not have access to this section.')); return; }
    window.scrollTo(0, 0);
    try { await fn(m); } catch (e) { if (mine === token && state.me) { setView(empty(e.message || 'This page could not be loaded.')); fail(e); } }
    return;
  }
  location.hash = '#/dashboard';
}

function showLogin(msg) {
  state.me = null; closeModal();
  $('#app').hidden = true; $('#login').hidden = false;
  if (msg) $('#loginMsg').textContent = msg;
  $('#login [name=email]').focus();
}
function showApp(me) {
  state.me = me; $('#login').hidden = true; $('#app').hidden = false; $('#loginMsg').textContent = '';
  route();
}

initEvents();
setUnauth(() => { if (state.me) showLogin('Your session has ended. Please sign in again.'); });
window.addEventListener('hashchange', route);
document.addEventListener('click', e => {
  if (e.target.closest('#menuBtn')) document.body.classList.toggle('nav-open');
  else if (e.target.closest('#scrim')) document.body.classList.remove('nav-open');
  else if (e.target.closest('[data-act=logout]')) api('logout', { method: 'POST', body: {} }).catch(() => {}).finally(() => showLogin('You have signed out.'));
});
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector('button'); btn.disabled = true; $('#loginMsg').textContent = '';
  try { const me = await api('login', { method: 'POST', body: { email: f.elements.email.value, password: f.elements.password.value } }); f.elements.password.value = ''; showApp(me); }
  catch (err) { $('#loginMsg').textContent = err.message; }
  finally { btn.disabled = false; }
});

api('me').then(showApp).catch(() => showLogin());
