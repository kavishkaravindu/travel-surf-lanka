// Travel Admin API. Every route needs a signed-in administrator and is checked against the role's permissions.
import express from 'express';
import fs from 'node:fs';
import { find, one, count, insert, update, mutate, remove, aggregate, tx, nextIds, allSettings, setSetting, touchContent, SETTING_DEFAULTS, STATUSES, STATUS_LABEL, TYPE_LABEL, HOLDING } from './db.mjs';
import { requireUser, need, can, ROLES, verifyPassword, hashPassword, createSession, destroySession, currentUser } from './auth.mjs';
import { adminView, readPlan, planEmail, packageViews, setStatus, insertQuotation, quotationTotals, syncPaymentStatus, pickActive, heldSeats, seatsLeft } from './bookings.mjs';
import { adminUpload, adminImage, documentPath, removeDocument } from './uploads.mjs';
import { syncCatalogue } from './seed.mjs';
import { renderQuotation, renderBooking } from './print.mjs';
import { sendMail } from './mail.mjs';
import { readGuide, readUnavailable, assignGuide, assignments, guideReport, guideCalendar, GUIDE_TYPES, PRICE_METHODS } from './guides.mjs';
import { HttpError, bad, str, int, num, date, email, oneOf, strList, round2, nowIso, todayStr, addDays, daysBetween, isDate, limiter, pick, contains } from './util.mjs';

export const router = express.Router();
const idOf = (req, what = 'Entry') => { const n = Number(req.params.id); if (!Number.isInteger(n) || n < 1) throw new HttpError(404, `${what} not found.`); return n; };
const sum = async (name, match, field = '$amount') => round2((await aggregate(name, [{ $match: match }, { $group: { _id: null, n: { $sum: field } } }]))[0]?.n || 0);
const groupBy = async (name, match, key, value = { $sum: 1 }) => new Map((await aggregate(name, [{ $match: match }, { $group: { _id: '$' + key, n: value } }])).map(r => [r._id, r.n]));

// ----- sign in / out -----
const loginOk = limiter({ windowMs: 15 * 60000, max: 10 });
const me = async u => ({ user: u, permissions: ROLES[u.role], statuses: STATUSES, types: TYPE_LABEL, currency: (await allSettings()).currency });
router.post('/login', async (req, res) => {
  if (process.env.DISABLE_RATE_LIMITS !== '1' && !loginOk(req.ip)) throw new HttpError(429, 'Too many sign-in attempts. Please wait 15 minutes.');
  const mail = String(req.body?.email || '').toLowerCase().trim(), pw = String(req.body?.password || '');
  const u = await one('users', { email: mail, active: 1 });
  if (!u || !verifyPassword(pw, u.password_hash)) throw new HttpError(401, 'Email or password is incorrect.');
  await update('users', { id: u.id }, { last_login_at: nowIso() });
  await createSession(res, u.id);
  res.json(await me({ id: u.id, email: u.email, name: u.name, role: u.role }));
});
router.post('/logout', async (req, res) => { await destroySession(req, res); res.json({ ok: true }); });
router.get('/me', async (req, res) => { const u = await currentUser(req); if (!u) throw new HttpError(401, 'Please sign in.'); res.json(await me(u)); });

router.use(requireUser);

// ----- simple catalogue resources (generic create / read / update / delete) -----
// field spec: [type, a, b]  s=text(max,min) i=int(min,max) m=money f=float|null b=bool l=text list d=date|null e=enum(values)
const RES = {
  destinations: { col: 'destinations', sort: { sort: 1, name: 1 }, extra: { source: 'admin' }, fields: { slug: ['s', 80, 1], name: ['s', 120, 1], category: ['s', 40], region: ['s', 80], province: ['s', 80], district: ['s', 80], lat: ['f'], lon: ['f'], summary: ['s', 2000], image_url: ['s', 500], activities: ['l'], typical_duration: ['s', 160], best_time: ['s', 300], active: ['b'], sort: ['i', 0, 100000] } },
  activities: { col: 'activities', sort: { sort: 1, id: 1 }, fields: { code: ['s', 40, 1], name: ['s', 120, 1], description: ['s', 600], keywords: ['l'], unit: ['e', ['per_person', 'per_booking']], price: ['m'], cost: ['m'], active: ['b'], sort: ['i', 0, 100000] } },
  vehicles: { col: 'vehicles', sort: { sort: 1, id: 1 }, fields: { code: ['s', 40, 1], name: ['s', 120, 1], models: ['s', 200], capacity_min: ['i', 1, 60], capacity_max: ['i', 1, 60], description: ['s', 1000], image_url: ['s', 500], active: ['b'], sort: ['i', 0, 100000] } },
  'vehicle-rates': { col: 'vehicle_rates', sort: { vehicle_id: 1, valid_from: 1, id: 1 }, fields: { vehicle_id: ['i', 1, 1e9], label: ['s', 120, 1], daily_rate: ['m'], daily_cost: ['m'], valid_from: ['d'], valid_to: ['d'], active: ['b'] } },
  services: { col: 'services', sort: { category: 1, sort: 1, id: 1 }, fields: { code: ['s', 40, 1], name: ['s', 120, 1], description: ['s', 600], category: ['e', ['accommodation', 'addon']], unit: ['e', ['per_booking', 'per_person', 'per_day', 'per_person_per_day', 'per_room_per_night']], price: ['m'], cost: ['m'], applies_to: ['l'], active: ['b'], sort: ['i', 0, 100000] } },
};
const DEFAULTS = { b: 1, i: 0, m: 0, f: null, d: null, s: '' };
const nice = k => { const s = k.replace(/_/g, ' '); return s[0].toUpperCase() + s.slice(1); };
function readFields(name, spec, body, partial) {
  const out = {};
  for (const [k, [t, a, b]] of Object.entries(spec)) {
    if (!(k in body)) {
      if (partial) continue;
      if (t === 'e') { out[k] = a[0]; continue; }
      if (t === 's' && b) str(body, k, { min: 1, label: nice(k) });
      if (k === 'capacity_max' || k === 'vehicle_id' || k === 'daily_rate') throw bad(`${nice(k)} is required.`, { [k]: 'Required.' });
      out[k] = k === 'label' ? 'Standard rate' : k === 'capacity_min' ? 1 : k === 'applies_to' ? ['package', 'custom', 'vehicle'] : t === 'l' ? [] : DEFAULTS[t];
      continue;
    }
    if (t === 's') out[k] = str(body, k, { max: a, min: b || 0, label: nice(k) });
    else if (t === 'i') out[k] = int(body, k, { min: a, max: b, label: nice(k) });
    else if (t === 'm') out[k] = num(body, k, { min: 0, max: 1e7, label: nice(k) });
    else if (t === 'f') { const v = body[k] === null || body[k] === '' ? null : Number(body[k]); if (v !== null && !(v >= -180 && v <= 180)) throw bad(`${k} must be a coordinate.`, { [k]: 'Invalid coordinate.' }); out[k] = v; }
    else if (t === 'b') out[k] = body[k] === true || body[k] === 1 || body[k] === '1' ? 1 : 0;
    else if (t === 'l') out[k] = strList(body, k);
    else if (t === 'd') out[k] = date(body, k, { optional: true });
    else if (t === 'e') out[k] = oneOf(body, k, a);
  }
  return out;
}
async function checkResource(name, row) {
  if (name === 'vehicles' && row.capacity_min > row.capacity_max) throw bad('Minimum capacity cannot exceed maximum capacity.', { capacity_min: 'Too high.' });
  if (name === 'vehicle-rates') {
    if (row.valid_from && row.valid_to && row.valid_to < row.valid_from) throw bad('"Valid to" cannot be before "valid from".', { valid_to: 'Before valid from.' });
    if (!await one('vehicles', { id: row.vehicle_id }, { fields: ['id'] })) throw bad('That vehicle does not exist.', { vehicle_id: 'Choose a vehicle.' });
  }
}
for (const [name, r] of Object.entries(RES)) {
  router.get(`/${name}`, need('catalogue'), async (req, res) => res.json(await find(r.col, {}, { sort: r.sort })));
  router.post(`/${name}`, need('catalogue', 'write'), async (req, res) => {
    const f = readFields(name, r.fields, req.body || {}, false);
    await checkResource(name, f);
    res.status(201).json(await insert(r.col, { ...f, ...r.extra }));
  });
  router.put(`/${name}/:id`, need('catalogue', 'write'), async (req, res) => {
    const id = idOf(req), cur = await one(r.col, { id });
    if (!cur) throw new HttpError(404, 'Not found.');
    const f = readFields(name, r.fields, req.body || {}, true);
    await checkResource(name, { ...cur, ...f });
    if (Object.keys(f).length) await update(r.col, { id }, f);
    res.json(await one(r.col, { id }));
  });
  router.delete(`/${name}/:id`, need('catalogue', 'write'), async (req, res) => {
    const id = idOf(req), gone = name === 'destinations' ? await one(r.col, { id }, { fields: ['slug', 'source'] }) : null;
    if (!await remove(r.col, { id })) throw new HttpError(404, 'Not found.');
    // A destination that came from the main website's catalogue stays hidden there after it is deleted here.
    if (gone?.source === 'catalogue') { const s = await allSettings(); await setSetting('removed_destinations', [...new Set([...(s.removed_destinations || []), gone.slug])]); }
    // Tidy up what pointed at the removed entry. Existing bookings keep their own copy of names and prices.
    if (name === 'vehicles') { await remove('vehicle_rates', { vehicle_id: id }); await update('bookings', { vehicle_id: id }, { vehicle_id: null }); }
    if (name === 'destinations') await mutate('packages', { 'itinerary.destination_id': id }, { $set: { 'itinerary.$[d].destination_id': null } }, { arrayFilters: [{ 'd.destination_id': id }] });
    res.json({ ok: true });
  });
}
router.post('/destinations-sync', need('catalogue', 'write'), async (req, res) => res.json(await syncCatalogue()));
router.post('/images', need('catalogue', 'write'), async (req, res) => res.status(201).json(await adminImage(req, res)));

// ----- packages (itinerary, options and departure dates are stored inside the package document) -----
function readPackage(b) {
  const days = int(b, 'days', { min: 1, max: 60, label: 'Days' });
  const p = {
    slug: str(b, 'slug', { min: 1, max: 80, label: 'Slug' }).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    title: str(b, 'title', { min: 1, max: 140, label: 'Title' }), tagline: str(b, 'tagline', { max: 240 }), summary: str(b, 'summary', { max: 2000 }), cover_image: str(b, 'cover_image', { max: 500 }),
    days, nights: int(b, 'nights', { min: 0, max: 60, label: 'Nights', def: days - 1 }),
    destinations: strList(b, 'destinations'), activities: strList(b, 'activities'),
    transport_info: str(b, 'transport_info', { max: 1500 }), accommodation_info: str(b, 'accommodation_info', { max: 1500 }),
    inclusions: strList(b, 'inclusions'), exclusions: strList(b, 'exclusions'),
    price_adult: num(b, 'price_adult', { label: 'Adult price', def: 0 }), price_child: num(b, 'price_child', { label: 'Child price', def: 0 }),
    cost_adult: num(b, 'cost_adult', { label: 'Adult cost', def: 0 }), cost_child: num(b, 'cost_child', { label: 'Child cost', def: 0 }),
    date_mode: oneOf(b, 'date_mode', ['fixed', 'flexible'], { def: 'flexible' }), lead_days: int(b, 'lead_days', { min: 0, max: 365, def: 3 }),
    max_travellers: int(b, 'max_travellers', { min: 1, max: 60, def: 8, label: 'Maximum travellers' }), sort: int(b, 'sort', { min: 0, max: 100000, def: 0 }),
    // presentation
    category: str(b, 'category', { max: 60, label: 'Tour style' }), difficulty: oneOf(b, 'difficulty', ['', 'easy', 'moderate', 'challenging'], { def: '', label: 'Activity level' }),
    badge: str(b, 'badge', { max: 40, label: 'Badge' }), featured: b.featured ? 1 : 0,
    highlights: strList(b, 'highlights', { maxItems: 20 }), gallery: strList(b, 'gallery', { maxItems: 12, max: 500 }),
    start_location: str(b, 'start_location', { max: 120, label: 'Starting point' }), end_location: str(b, 'end_location', { max: 120, label: 'Ending point' }),
    languages: strList(b, 'languages', { maxItems: 12, max: 40 }), what_to_bring: strList(b, 'what_to_bring', { maxItems: 30 }),
    good_to_know: str(b, 'good_to_know', { max: 3000, label: 'Good to know' }), cancellation_policy: str(b, 'cancellation_policy', { max: 3000, label: 'Cancellation policy' }),
    // booking rules and price rules
    min_travellers: int(b, 'min_travellers', { min: 1, max: 60, def: 1, label: 'Minimum travellers' }), child_ages: str(b, 'child_ages', { max: 60, label: 'Child ages' }),
    single_supplement: num(b, 'single_supplement', { def: 0, max: 1e7, label: 'Single supplement' }), single_cost: num(b, 'single_cost', { def: 0, max: 1e7, label: 'Single supplement cost' }),
    deposit_percent: int(b, 'deposit_percent', { min: 0, max: 100, def: 0, label: 'Deposit' }),
    // guide: follow the general setting, or this package's own arrangement; an empty fee or cost means "use the general one"
    guide_mode: oneOf(b, 'guide_mode', ['default', 'none', 'optional', 'included', 'in_price'], { def: 'default', label: 'Guide' }),
    guide_fee: b.guide_fee === null || b.guide_fee === undefined || b.guide_fee === '' ? null : num(b, 'guide_fee', { max: 1e6, label: 'Guide fee' }),
    guide_cost: b.guide_cost === null || b.guide_cost === undefined || b.guide_cost === '' ? null : num(b, 'guide_cost', { max: 1e6, label: 'Guide cost' }),
    start_weekdays: [...new Set((Array.isArray(b.start_weekdays) ? b.start_weekdays : []).map(Number))].filter(n => Number.isInteger(n) && n >= 0 && n <= 6).sort(),
  };
  if (!p.slug) throw bad('Slug is required.', { slug: 'Required.' });
  if (p.min_travellers > p.max_travellers) throw bad('Minimum travellers cannot be more than maximum travellers.', { min_travellers: 'Too high.' });
  const rows = (key, max) => (Array.isArray(b[key]) ? b[key] : []).slice(0, max);
  const period = (r, what) => {
    const from = date(r, 'from', { label: `${what} start` }), to = date(r, 'to', { label: `${what} end` });
    if (to < from) throw bad(`${what}: the end date cannot be before the start date.`, { [what === 'Season' ? 'seasons' : 'blackouts']: 'End before start.' });
    return { from, to };
  };
  p.faqs = rows('faqs', 30).map((r, i) => ({ q: str(r, 'q', { min: 1, max: 240, label: `Question ${i + 1}` }), a: str(r, 'a', { min: 1, max: 2000, label: `Answer ${i + 1}` }) }));
  p.group_discounts = rows('group_discounts', 8).map(r => ({ min_people: int(r, 'min_people', { min: 2, max: 60, label: 'Group size' }), percent: num(r, 'percent', { min: 0.5, max: 90, label: 'Group discount percent' }) })).sort((x, y) => x.min_people - y.min_people);
  if (new Set(p.group_discounts.map(g => g.min_people)).size !== p.group_discounts.length) throw bad('Two group discounts start at the same group size.', { group_discounts: 'Duplicate group size.' });
  p.seasons = rows('seasons', 24).map(r => ({ label: str(r, 'label', { min: 1, max: 80, label: 'Season name' }), ...period(r, 'Season'),
    price_adult: num(r, 'price_adult', { label: 'Season adult price', max: 1e7 }), price_child: num(r, 'price_child', { label: 'Season child price', def: 0, max: 1e7 }),
    cost_adult: num(r, 'cost_adult', { label: 'Season adult cost', def: 0, max: 1e7 }), cost_child: num(r, 'cost_child', { label: 'Season child cost', def: 0, max: 1e7 }) })).sort((x, y) => x.from.localeCompare(y.from));
  p.seasons.forEach((s, i) => { if (i && s.from <= p.seasons[i - 1].to) throw bad(`The seasons "${p.seasons[i - 1].label}" and "${s.label}" overlap. Each date can have only one price.`, { seasons: 'Overlapping seasons.' }); });
  p.blackouts = rows('blackouts', 40).map(r => ({ ...period(r, 'Closed period'), reason: str(r, 'reason', { max: 120, label: 'Reason' }) })).sort((x, y) => x.from.localeCompare(y.from));
  const itinerary = (Array.isArray(b.itinerary) ? b.itinerary : []).slice(0, 80).map((d, i) => ({
    day_no: int(d, 'day_no', { min: 1, max: 80, def: i + 1 }), title: str(d, 'title', { min: 1, max: 160, label: `Day ${i + 1} title` }), description: str(d, 'description', { max: 3000 }),
    destination_id: d.destination_id ? int(d, 'destination_id', { min: 1 }) : null, overnight: str(d, 'overnight', { max: 160 }), meals: str(d, 'meals', { max: 80 }),
    activities: str(d, 'activities', { max: 300 }), transfer: str(d, 'transfer', { max: 120 }), image: str(d, 'image', { max: 500 }) }));
  const options = (Array.isArray(b.options) ? b.options : []).slice(0, 30).map((o, i) => ({
    id: o.id ? Number(o.id) : null, kind: oneOf(o, 'kind', ['accommodation', 'transport', 'extra']), label: str(o, 'label', { min: 1, max: 120, label: 'Option label' }), description: str(o, 'description', { max: 400 }),
    price_mode: oneOf(o, 'price_mode', ['per_person', 'per_booking', 'per_day', 'per_person_per_day'], { def: 'per_person' }), price: num(o, 'price', { def: 0 }), cost: num(o, 'cost', { def: 0 }), is_default: o.kind !== 'extra' && o.is_default ? 1 : 0, sort: i }));
  const dates = (Array.isArray(b.dates) ? b.dates : []).slice(0, 400).map(d => ({ id: d.id ? Number(d.id) : null, start_date: date(d, 'start_date', { label: 'Departure date' }), capacity: int(d, 'capacity', { min: 1, max: 500, label: 'Capacity' }), status: oneOf(d, 'status', ['open', 'closed'], { def: 'open' }) }));
  if (new Set(dates.map(d => d.start_date)).size !== dates.length) throw bad('Two departures share the same date.', { dates: 'Duplicate date.' });
  return { p, itinerary, options, dates };
}
// Options and departures keep their ids when a package is edited (bookings refer to departures by id); new ones get fresh ids.
async function keepIds(counter, rows, current) {
  const known = new Set((current || []).map(r => r.id)), fresh = rows.filter(r => !known.has(r.id));
  if (fresh.length) { const first = await nextIds(counter, fresh.length); fresh.forEach((r, i) => { r.id = first + i; }); }
}
async function savePackage(id, b) {
  const { p, itinerary, options, dates } = readPackage(b), t = nowIso();
  const cur = id ? await pkgOr404(id) : null;
  await keepIds('package_itinerary', itinerary, []);
  await keepIds('package_options', options, cur?.options);
  await keepIds('package_dates', dates, cur?.dates);
  const doc = { ...p, itinerary, options, dates, updated_at: t };
  if (!cur) return (await insert('packages', { ...doc, status: 'draft', created_at: t })).id;
  await update('packages', { id }, doc);
  const gone = cur.dates.map(d => d.id).filter(x => !dates.some(d => d.id === x));
  if (gone.length) await update('bookings', { package_date_id: { $in: gone } }, { package_date_id: null });
  return id;
}
async function pkgOr404(id) { const p = Number.isInteger(id) ? await one('packages', { id }) : null; if (!p) throw new HttpError(404, 'Package not found.'); return p; }
const pkgView = async id => (await packageViews([await pkgOr404(id)], { internal: true }))[0];
router.get('/packages', need('catalogue'), async (req, res) => {
  const [views, n] = await Promise.all([find('packages', {}, { sort: { sort: 1, id: 1 } }).then(p => packageViews(p, { internal: true })), groupBy('bookings', { package_id: { $ne: null } }, 'package_id')]);
  res.json(views.map(v => ({ ...v, bookings: n.get(v.id) || 0 })));
});
router.get('/packages/:id', need('catalogue'), async (req, res) => res.json(await pkgView(idOf(req, 'Package'))));
router.post('/packages', need('catalogue', 'write'), async (req, res) => res.status(201).json(await pkgView(await savePackage(null, req.body || {}))));
router.put('/packages/:id', need('catalogue', 'write'), async (req, res) => res.json(await pkgView(await savePackage(idOf(req, 'Package'), req.body || {}))));
router.post('/packages/:id/status', need('catalogue', 'write'), async (req, res) => {
  const p = await pkgOr404(idOf(req, 'Package')), status = oneOf(req.body, 'status', ['draft', 'published']);
  if (status === 'published') {
    const problems = [];
    if (!(p.price_adult > 0)) problems.push('an adult price');
    if (!p.itinerary?.length) problems.push('at least one itinerary day');
    if (p.date_mode === 'fixed' && !(p.dates || []).some(d => d.status === 'open' && d.start_date >= todayStr())) problems.push('at least one open future departure date');
    if (problems.length) throw bad(`Before publishing, this package needs ${problems.join(', ')}.`);
  }
  await update('packages', { id: p.id }, { status, updated_at: nowIso() });
  res.json(await pkgView(p.id));
});
// A copy to start a similar package from: same content, prices and options, saved as a draft with no departure dates.
router.post('/packages/:id/duplicate', need('catalogue', 'write'), async (req, res) => {
  const { id: _id, status, created_at, updated_at, dates, ...src } = await pkgOr404(idOf(req, 'Package'));
  let slug = `${src.slug}-copy`.slice(0, 76);
  for (let n = 2; await one('packages', { slug }, { fields: ['id'] }); n++) slug = `${src.slug}-copy`.slice(0, 72) + '-' + n;
  const options = (src.options || []).map(o => ({ ...o, id: null }));
  await keepIds('package_options', options, []);
  const t = nowIso(), copy = await insert('packages', { ...src, slug, title: `${src.title} (copy)`.slice(0, 140), featured: 0, options, dates: [], status: 'draft', created_at: t, updated_at: t });
  res.status(201).json(await pkgView(copy.id));
});
router.delete('/packages/:id', need('catalogue', 'write'), async (req, res) => {
  const p = await pkgOr404(idOf(req, 'Package'));
  await remove('packages', { id: p.id });
  await update('bookings', { package_id: p.id }, { package_id: null, package_date_id: null }); // bookings keep the package name in their details
  res.json({ ok: true });
});

// ----- bookings -----
const LIST_FIELDS = ['id', 'reference', 'type', 'status', 'start_date', 'end_date', 'adults', 'children', 'estimate_total', 'currency', 'created_at', 'details', 'customer_id'];
/** Booking rows for lists: adds the customer, the quoted total, payments received and the number of documents. */
async function listRows(bookings) {
  if (!bookings.length) return [];
  const ids = bookings.map(b => b.id);
  const [customers, quotes, paid, docs] = await Promise.all([
    find('customers', { id: { $in: [...new Set(bookings.map(b => b.customer_id))] } }, { fields: ['id', 'name', 'email', 'country'] }),
    find('quotations', { booking_id: { $in: ids }, status: { $in: ['accepted', 'sent'] } }, { fields: ['booking_id', 'status', 'version', 'total'] }),
    groupBy('payments', { booking_id: { $in: ids } }, 'booking_id', { $sum: '$amount' }),
    groupBy('documents', { booking_id: { $in: ids } }, 'booking_id'),
  ]);
  const cm = new Map(customers.map(c => [c.id, c]));
  return bookings.map(b => {
    const c = cm.get(b.customer_id) || {}, d = b.details || {}, q = pickActive(quotes.filter(x => x.booking_id === b.id));
    return { ...pick(b, LIST_FIELDS.filter(k => k !== 'details')), customer_name: c.name || '', customer_email: c.email || '', customer_country: c.country || '',
      quoted_total: q ? q.total : null, paid: round2(paid.get(b.id) || 0), documents: docs.get(b.id) || 0, type_label: TYPE_LABEL[b.type], status_label: STATUS_LABEL[b.status],
      title: b.type === 'package' ? d.package?.title : b.type === 'vehicle' ? d.vehicle?.name : `${d.days || ''}-day custom tour${d.source ? ' · Trip planner inquiry' : ''}` };
  });
}
async function bookingFilter(qs) {
  const m = {}, type = String(qs.type || ''), sts = String(qs.status || '').split(',').filter(s => Object.hasOwn(STATUS_LABEL, s));
  if (Object.hasOwn(TYPE_LABEL, type)) m.type = type;
  if (sts.length) m.status = { $in: sts };
  if (Number.isInteger(Number(qs.customer)) && Number(qs.customer) > 0) m.customer_id = Number(qs.customer);
  if (isDate(qs.from)) m.created_at = { $gte: qs.from };
  if (isDate(qs.to)) m.created_at = { ...m.created_at, $lt: addDays(qs.to, 1) };
  const q = String(qs.q || '').trim().slice(0, 80);
  if (q) {
    const who = await find('customers', { $or: [{ name: contains(q) }, { email: contains(q) }] }, { fields: ['id'], limit: 2000 });
    m.$or = [{ reference: contains(q) }, { customer_id: { $in: who.map(c => c.id) } }];
  }
  return m;
}
router.get('/bookings', need('bookings'), async (req, res) => {
  const m = await bookingFilter(req.query), size = 25, page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const [total, rows] = await Promise.all([count('bookings', m), find('bookings', m, { sort: { id: -1 }, skip: (page - 1) * size, limit: size, fields: LIST_FIELDS }).then(listRows)]);
  res.json({ total, page, pages: Math.max(1, Math.ceil(total / size)), rows });
});
// How many bookings are in each status, for the tabs above the list. The other filters apply; the status filter does not.
router.get('/bookings/counts', need('bookings'), async (req, res) => {
  const { status, ...m } = await bookingFilter(req.query);
  // by=type: how many bookings of each type, for the switch between fixed packages and custom tours (search and dates apply).
  if (req.query.by === 'type') { const { type, ...rest } = m; return res.json(Object.fromEntries(await groupBy('bookings', rest, 'type'))); }
  res.json(Object.fromEntries(await groupBy('bookings', m, 'status')));
});
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
router.get('/bookings/export.csv', need('bookings'), async (req, res) => {
  const rows = await listRows(await find('bookings', await bookingFilter(req.query), { sort: { id: -1 }, limit: 5000, fields: LIST_FIELDS }));
  const head = ['Reference', 'Type', 'Status', 'Booking', 'Customer', 'Email', 'Country', 'Start', 'End', 'Adults', 'Children', 'Estimate', 'Quoted', 'Paid', 'Currency', 'Created'];
  const lines = rows.map(r => [r.reference, r.type_label, r.status_label, r.title, r.customer_name, r.customer_email, r.customer_country, r.start_date, r.end_date, r.adults, r.children, r.estimate_total, r.quoted_total ?? '', r.paid, r.currency, r.created_at].map(csvCell).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="travel-bookings-${todayStr()}.csv"`);
  res.send('\ufeff' + [head.join(','), ...lines].join('\r\n'));
});
router.get('/bookings/:id', need('bookings'), async (req, res) => res.json(await adminView(idOf(req, 'Booking'))));
router.get('/bookings/:id/export.json', need('bookings'), async (req, res) => {
  const b = await adminView(idOf(req, 'Booking'));
  res.setHeader('Content-Disposition', `attachment; filename="${b.reference}.json"`); res.json(b);
});
router.post('/bookings/:id/status', need('bookings', 'write'), async (req, res) => {
  const id = idOf(req, 'Booking');
  await setStatus(id, oneOf(req.body, 'status', STATUSES.map(s => s[0]), { label: 'Status' }), str(req.body, 'note', { max: 500 }), req.user.name);
  res.json(await adminView(id));
});
// Trip plan for the customer: saved on the booking, previewed as an email, then sent.
router.put('/bookings/:id/plan', need('bookings', 'write'), async (req, res) => {
  const id = idOf(req, 'Booking'), b = await adminView(id);
  await update('bookings', { id }, { plan: { ...(b.plan || {}), ...readPlan(req.body || {}), updated_at: nowIso(), updated_by: req.user.name }, updated_at: nowIso() });
  res.json(await adminView(id));
});
router.get('/bookings/:id/plan/email', need('bookings'), async (req, res) => res.json(await planEmail(idOf(req, 'Booking'))));
// via "server": this server emails the plan. via "manual": the administrator sent it from their own email app and records that here.
router.post('/bookings/:id/plan/send', need('bookings', 'write'), async (req, res) => {
  const id = idOf(req, 'Booking'), via = oneOf(req.body, 'via', ['server', 'manual'], { label: 'Send method' }), mail = await planEmail(id), b = await adminView(id);
  if (via === 'server') await sendMail(mail);
  const t = nowIso();
  await update('bookings', { id }, { plan: { ...b.plan, sent_at: t, sent_to: mail.to, sent_by: req.user.name, sent_via: via }, updated_at: t });
  await insert('notes', { booking_id: id, body: via === 'server' ? `Trip plan emailed to ${mail.to}.` : `Trip plan sent to ${mail.to} from our own email app (recorded by hand).`, author: req.user.name, from_customer: 0, created_at: t });
  res.json(await adminView(id));
});
router.post('/bookings/:id/notes', need('bookings', 'write'), async (req, res) => {
  const id = idOf(req, 'Booking'); await adminView(id);
  await insert('notes', { booking_id: id, body: str(req.body, 'body', { min: 1, max: 4000, label: 'Note' }), author: req.user.name, from_customer: 0, created_at: nowIso() });
  res.status(201).json(await adminView(id));
});
// ----- travel guides -----
const guideOr404 = async id => { const g = await one('guides', { id }); if (!g) throw new HttpError(404, 'Guide not found.'); return g; };
const range = (q, days = 400) => { const from = date(q, 'from', { label: 'From' }), to = date(q, 'to', { label: 'To' }); if (to < from || daysBetween(from, to) > days) throw bad(`Choose a date range of up to ${days} days.`); return { from, to }; };
router.get('/guides', need('catalogue'), async (req, res) => {
  const [guides, n] = await Promise.all([find('guides', {}, { sort: { active: -1, name: 1 } }), groupBy('bookings', { guide_id: { $ne: null }, status: { $ne: 'cancelled' }, end_date: { $gte: todayStr() } }, 'guide_id')]);
  res.json({ types: GUIDE_TYPES, methods: PRICE_METHODS, currency: (await allSettings()).currency, guides: guides.map(g => ({ ...g, upcoming: n.get(g.id) || 0 })) });
});
router.post('/guides', need('catalogue', 'write'), async (req, res) => res.status(201).json(await insert('guides', { ...readGuide(req.body || {}), unavailable: [], created_at: nowIso(), updated_at: nowIso() })));
router.put('/guides/:id', need('catalogue', 'write'), async (req, res) => {
  const id = idOf(req, 'Guide'); await guideOr404(id);
  await update('guides', { id }, { ...readGuide(req.body || {}), updated_at: nowIso() });
  res.json(await guideOr404(id));
});
router.delete('/guides/:id', need('catalogue', 'write'), async (req, res) => {
  const id = idOf(req, 'Guide'), g = await guideOr404(id);
  const used = await count('bookings', { $or: [{ guide_id: id }, { 'details.guide.guide_id': id }] });
  if (used) throw new HttpError(409, `${g.name} is linked to ${used} booking${used === 1 ? '' : 's'}, so the guide cannot be deleted. Set the guide to inactive instead.`);
  await remove('guides', { id });
  res.json({ ok: true });
});
router.post('/guides/:id/unavailable', need('catalogue', 'write'), async (req, res) => {
  const id = idOf(req, 'Guide'), g = await guideOr404(id), u = readUnavailable(req.body || {});
  const clash = await one('bookings', { guide_id: id, status: { $ne: 'cancelled' }, start_date: { $lte: u.to }, end_date: { $gte: u.from } }, { fields: ['reference'] });
  if (clash) throw new HttpError(409, `${g.name} is assigned to ${clash.reference} on these dates. Change that assignment first.`);
  const list = [...(g.unavailable || []), { id: Math.max(0, ...(g.unavailable || []).map(x => x.id)) + 1, ...u }].sort((a, b) => a.from.localeCompare(b.from));
  await update('guides', { id }, { unavailable: list, updated_at: nowIso() });
  res.status(201).json(await guideOr404(id));
});
router.delete('/guides/:id/unavailable/:uid', need('catalogue', 'write'), async (req, res) => {
  const id = idOf(req, 'Guide'), g = await guideOr404(id);
  await update('guides', { id }, { unavailable: (g.unavailable || []).filter(x => x.id !== Number(req.params.uid)), updated_at: nowIso() });
  res.json(await guideOr404(id));
});
router.get('/guide-calendar', need('catalogue'), async (req, res) => res.json(await guideCalendar(range(req.query, 62))));
router.get('/guide-assignments', need('bookings'), async (req, res) => res.json(await assignments({ scope: req.query.scope === 'all' ? 'all' : 'open', today: todayStr() })));
router.get('/guide-reports', need('finance'), async (req, res) => res.json({ ...await guideReport(range(req.query, 800)), currency: (await allSettings()).currency }));
router.post('/bookings/:id/guide', need('bookings', 'write'), async (req, res) => {
  const id = idOf(req, 'Booking'), gid = req.body?.guide_id;
  await assignGuide(id, gid === null || gid === '' || gid === undefined ? null : int(req.body, 'guide_id', { min: 1, label: 'Guide' }), req.user.name);
  res.json(await adminView(id));
});

// ----- tour planner calendar -----
// Everything the timeline needs for a date range: the bookings that touch it, the rows (packages, vehicles) and the
// fixed departures with their seats. Read-only; it reuses the same booking rows as the bookings list.
router.get('/calendar', need('bookings'), async (req, res) => {
  const from = date(req.query, 'from', { label: 'From' }), to = date(req.query, 'to', { label: 'To' });
  if (to < from || daysBetween(from, to) > 120) throw bad('Choose a date range of up to 120 days.');
  const raw = await find('bookings', { start_date: { $lte: to }, end_date: { $gte: from } }, { sort: { start_date: 1, id: 1 }, limit: 3000, fields: [...LIST_FIELDS, 'package_id', 'package_date_id', 'vehicle_id', 'items'] });
  const [rows, pkgs, vehicles] = await Promise.all([listRows(raw),
    find('packages', {}, { sort: { sort: 1, id: 1 }, fields: ['id', 'title', 'status', 'days', 'destinations', 'dates'] }),
    find('vehicles', {}, { sort: { sort: 1, id: 1 }, fields: ['id', 'name', 'active'] })]);
  const byId = new Map(raw.map(b => [b.id, b])), pkgById = new Map(pkgs.map(p => [p.id, p]));
  const deps = pkgs.flatMap(p => (p.dates || []).map(d => ({ id: d.id, package_id: p.id, start_date: d.start_date, end_date: addDays(d.start_date, Math.max(1, p.days || 1) - 1), capacity: d.capacity, status: d.status })))
    .filter(d => d.start_date <= to && d.end_date >= from);
  const held = await heldSeats(deps.map(d => d.id));
  res.json({ from, to, today: todayStr(),
    packages: pkgs.map(p => ({ id: p.id, title: p.title, status: p.status, days: p.days || 1 })),
    vehicles: vehicles.map(v => ({ id: v.id, name: v.name, active: v.active })),
    departures: deps.map(d => ({ ...d, held: held.get(d.id) || 0 })),
    bookings: rows.map(r => { const b = byId.get(r.id); return { ...r, package_id: b.package_id ?? null, package_date_id: b.package_date_id ?? null, vehicle_id: b.vehicle_id ?? null,
      destinations: b.type === 'package' ? (pkgById.get(b.package_id)?.destinations || []) : (b.items || []).filter(i => i.kind === 'destination').map(i => i.label) }; }) });
});
// Moves a booking to a new start date and keeps its length. A booking on a fixed departure can only move to another
// departure of the same package, and a confirmed one only if that departure has the seats. Prices are not changed.
router.post('/bookings/:id/reschedule', need('bookings', 'write'), async (req, res) => {
  const id = idOf(req, 'Booking'), start = date(req.body, 'start_date', { label: 'New start date' });
  await tx(async () => {
    const b = await one('bookings', { id });
    if (!b) throw new HttpError(404, 'Booking not found.');
    if (b.status === 'cancelled') throw bad('A cancelled booking cannot be moved. Reopen it first.');
    if (start === b.start_date) return;
    const shift = daysBetween(b.start_date, start), end = addDays(b.end_date, shift), set = { start_date: start, end_date: end, updated_at: nowIso() };
    if (b.package_date_id) {
      const pkg = await one('packages', { 'dates.id': b.package_date_id }, { fields: ['id', 'dates'] });
      const d = (pkg?.dates || []).find(x => x.start_date === start && x.status === 'open');
      if (!d) throw new HttpError(409, `This booking is on a fixed departure, so it can only move to another open departure of the same package. There is no open departure on ${start}.`);
      if (HOLDING.includes(b.status)) {
        await mutate('packages', { 'dates.id': d.id }, { $inc: { 'dates.$.rev': 1 } });
        const left = seatsLeft(d, await heldSeats([d.id], b.id));
        if (b.adults + b.children > left) throw new HttpError(409, `Cannot move: only ${left} of ${d.capacity} places are free on the ${d.start_date} departure.`);
      }
      set.package_date_id = d.id;
    }
    if (b.details?.pickup?.date) set['details.pickup.date'] = addDays(b.details.pickup.date, shift);
    if (b.details?.dropoff?.date) set['details.dropoff.date'] = addDays(b.details.dropoff.date, shift);
    await update('bookings', { id }, set);
    touchContent('bookings'); // places on departures changed
    await insert('notes', { booking_id: id, body: `Dates moved in the tour calendar: ${b.start_date} to ${b.end_date} became ${start} to ${end}. Prices and any quotation were not changed.`, author: req.user.name, from_customer: 0, created_at: nowIso() });
  });
  res.json(await adminView(id));
});
router.delete('/bookings/:id', need('settings', 'write'), async (req, res) => {
  const id = idOf(req, 'Booking'); await adminView(id);
  for (const d of await find('documents', { booking_id: id })) await removeDocument(d);
  await tx(async () => { for (const name of ['quotations', 'payments', 'status_history', 'notes']) await remove(name, { booking_id: id }); await remove('bookings', { id }); });
  touchContent('bookings'); // places on a departure may be free again
  res.json({ ok: true });
});

// payments
router.post('/bookings/:id/payments', need('finance', 'write'), async (req, res) => {
  const id = idOf(req, 'Booking'); await adminView(id);
  const amount = num(req.body, 'amount', { min: -1e7, max: 1e7, label: 'Amount' });
  if (amount === 0) throw bad('Enter an amount. Use a negative amount for a refund.', { amount: 'Cannot be zero.' });
  const paidAt = date(req.body, 'paid_at', { label: 'Payment date' });
  if (paidAt > todayStr()) throw bad('The payment date cannot be in the future.', { paid_at: 'Not in the future.' });
  const payment = { id: await nextIds('payments'), booking_id: id, amount, method: str(req.body, 'method', { max: 60 }), reference: str(req.body, 'reference', { max: 120 }), paid_at: paidAt, note: str(req.body, 'note', { max: 500 }), recorded_by: req.user.name, created_at: nowIso() };
  await tx(async () => { await insert('payments', payment); await syncPaymentStatus(id, req.user.name); });
  res.status(201).json(await adminView(id));
});
router.delete('/payments/:id', need('finance', 'write'), async (req, res) => {
  const p = await one('payments', { id: idOf(req, 'Payment') });
  if (!p) throw new HttpError(404, 'Payment not found.');
  await tx(async () => { await remove('payments', { id: p.id }); await syncPaymentStatus(p.booking_id, req.user.name); });
  res.json(await adminView(p.booking_id));
});
/** Adds the booking reference, type, currency and customer name to rows that carry a booking_id. */
async function withBooking(rows) {
  const bs = await find('bookings', { id: { $in: [...new Set(rows.map(r => r.booking_id))] } }, { fields: ['id', 'reference', 'type', 'currency', 'customer_id'] });
  const cs = new Map((await find('customers', { id: { $in: [...new Set(bs.map(b => b.customer_id))] } }, { fields: ['id', 'name'] })).map(c => [c.id, c.name]));
  const bm = new Map(bs.map(b => [b.id, b]));
  return rows.map(r => { const b = bm.get(r.booking_id) || {}; return { ...r, reference: b.reference || '', type: b.type || '', currency: r.currency || b.currency || '', customer_name: cs.get(b.customer_id) || '' }; });
}
router.get('/payments', need('finance'), async (req, res) => {
  const m = {};
  if (isDate(req.query.from)) m.paid_at = { $gte: req.query.from };
  if (isDate(req.query.to)) m.paid_at = { ...m.paid_at, $lte: req.query.to };
  res.json(await withBooking(await find('payments', m, { sort: { paid_at: -1, id: -1 }, limit: 1000 })));
});

// documents
router.post('/bookings/:id/documents', need('bookings', 'write'), async (req, res) => { const id = idOf(req, 'Booking'); await adminView(id); await adminUpload(req, res, id, req.user); res.status(201).json(await adminView(id)); });
router.get('/documents', need('bookings'), async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80), m = { booking_id: { $ne: null } };
  if (q) m.$or = [{ original_name: contains(q) }, { booking_id: { $in: (await find('bookings', await bookingFilter({ q }), { fields: ['id'], limit: 5000 })).map(b => b.id) } }];
  const docs = await find('documents', m, { sort: { id: -1 }, limit: 1000, fields: ['id', 'original_name', 'mime', 'size', 'uploaded_by', 'created_at', 'booking_id'] });
  res.json((await withBooking(docs)).map(({ type, currency, ...d }) => d));
});
router.get('/documents/:id/download', need('bookings'), async (req, res) => {
  const d = await one('documents', { id: idOf(req, 'File'), booking_id: { $ne: null } }), file = d && documentPath(d);
  if (!d || !fs.existsSync(file)) throw new HttpError(404, 'File not found.');
  res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename="${d.original_name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(d.original_name)}`);
  fs.createReadStream(file).pipe(res);
});
router.delete('/documents/:id', need('bookings', 'write'), async (req, res) => {
  const d = await one('documents', { id: idOf(req, 'File') });
  if (!d) throw new HttpError(404, 'File not found.');
  await removeDocument(d); res.json({ ok: true });
});

// quotations
const KINDS = ['package', 'vehicle', 'accommodation', 'transport', 'activity', 'addon', 'other', 'charge', 'discount'];
function readQuotation(b) {
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 100).map((it, i) => {
    const kind = oneOf(it, 'kind', KINDS, { label: `Line ${i + 1} type` });
    return { kind, description: str(it, 'description', { min: 1, max: 300, label: `Line ${i + 1} description` }), qty: num(it, 'qty', { min: 0.01, max: 100000, label: `Line ${i + 1} quantity`, def: 1 }),
      unit_price: num(it, 'unit_price', { min: 0, max: 1e7, label: `Line ${i + 1} price` }), unit_cost: kind === 'discount' ? 0 : num(it, 'unit_cost', { min: 0, max: 1e7, label: `Line ${i + 1} cost`, def: 0 }) };
  });
  if (!items.length) throw bad('A quotation needs at least one line.');
  const validUntil = date(b, 'valid_until', { optional: true, label: 'Valid until' });
  return { items, customer_note: str(b, 'customer_note', { max: 3000 }), internal_note: str(b, 'internal_note', { max: 3000 }), valid_until: validUntil };
}
async function quoteOr404(req) { const q = await one('quotations', { id: idOf(req, 'Quotation') }); if (!q) throw new HttpError(404, 'Quotation not found.'); return q; }
router.post('/bookings/:id/quotations', need('bookings', 'write'), async (req, res) => {
  const id = idOf(req, 'Booking'); await adminView(id);
  await insertQuotation(id, { ...readQuotation(req.body || {}), created_by: req.user.name });
  res.status(201).json(await adminView(id));
});
router.put('/quotations/:id', need('bookings', 'write'), async (req, res) => {
  const q = await quoteOr404(req), d = readQuotation(req.body || {});
  // The status is part of the filter, so a quotation that was sent a moment ago cannot be changed underneath the customer.
  if (q.status !== 'draft' || !await update('quotations', { id: q.id, status: 'draft' }, { customer_note: d.customer_note, internal_note: d.internal_note, valid_until: d.valid_until, ...quotationTotals(d.items) }))
    throw new HttpError(409, 'Only a draft can be edited. Create a new version to revise a quotation that was already sent.');
  res.json(await adminView(q.booking_id));
});
router.post('/quotations/:id/send', need('bookings', 'write'), async (req, res) => {
  const { id, booking_id } = await quoteOr404(req), days = Number((await allSettings()).quote_valid_days) || 14;
  await tx(async () => {
    const q = await one('quotations', { id }), b = await one('bookings', { id: booking_id });
    if (!q || q.status !== 'draft') throw new HttpError(409, 'This quotation was already sent.');
    await update('quotations', { booking_id, status: 'sent' }, { status: 'superseded' });
    await update('quotations', { id }, { status: 'sent', sent_at: nowIso(), valid_until: q.valid_until || addDays(todayStr(), days) });
    if (!HOLDING.includes(b.status) && b.status !== 'cancelled') await setStatus(b.id, 'quote_sent', `Quotation v${q.version} sent`, req.user.name);
  });
  res.json(await adminView(booking_id));
});
// An administrator records the customer's approval (for example given by phone or email).
router.post('/quotations/:id/accept', need('bookings', 'write'), async (req, res) => {
  const { id, booking_id } = await quoteOr404(req);
  await tx(async () => {
    const q = await one('quotations', { id }), b = await one('bookings', { id: booking_id });
    if (!q || !['sent', 'draft'].includes(q.status)) throw new HttpError(409, 'This quotation cannot be accepted.');
    if (!HOLDING.includes(b.status)) await setStatus(b.id, 'confirmed', `Quotation v${q.version} approved (recorded by ${req.user.name})`, req.user.name);
    await update('quotations', { booking_id, status: { $in: ['sent', 'accepted'] }, id: { $ne: id } }, { status: 'superseded' });
    await update('quotations', { id }, { status: 'accepted', accepted_at: nowIso(), sent_at: q.sent_at || nowIso() });
    await syncPaymentStatus(b.id, req.user.name);
  });
  res.json(await adminView(booking_id));
});
router.delete('/quotations/:id', need('bookings', 'write'), async (req, res) => {
  const q = await quoteOr404(req);
  if (q.status !== 'draft' || !await remove('quotations', { id: q.id, status: 'draft' })) throw new HttpError(409, 'Only drafts can be deleted.');
  res.json(await adminView(q.booking_id));
});
router.get('/quotations', need('bookings'), async (req, res) => {
  const st = ['draft', 'sent', 'accepted', 'superseded'].find(s => s === req.query.status);
  const rows = await find('quotations', st ? { status: st } : {}, { sort: { id: -1 }, limit: 1000, fields: ['id', 'booking_id', 'version', 'status', 'currency', 'total', 'cost_total', 'profit', 'valid_until', 'created_by', 'created_at', 'sent_at', 'accepted_at'] });
  res.json(await withBooking(rows));
});

// printable documents (HTML pages with a print stylesheet)
router.get('/print/quotation/:id', need('bookings'), async (req, res) => { const q = await quoteOr404(req); res.type('html').send(renderQuotation(await adminView(q.booking_id), q, await allSettings())); });
router.get('/print/booking/:id', need('bookings'), async (req, res) => res.type('html').send(renderBooking(await adminView(idOf(req, 'Booking')), await allSettings())));

// ----- customers -----
router.get('/customers', need('bookings'), async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  const cs = await find('customers', q ? { $or: [{ name: contains(q) }, { email: contains(q) }, { phone: contains(q) }] } : {}, { sort: { id: -1 }, limit: 1000 });
  const bs = await find('bookings', { customer_id: { $in: cs.map(c => c.id) } }, { fields: ['id', 'customer_id', 'created_at'] });
  const paid = await groupBy('payments', { booking_id: { $in: bs.map(b => b.id) } }, 'booking_id', { $sum: '$amount' });
  res.json(cs.map(c => { const mine = bs.filter(b => b.customer_id === c.id);
    return { ...c, bookings: mine.length, paid: round2(mine.reduce((n, b) => n + (paid.get(b.id) || 0), 0)), last_booking_at: mine.map(b => b.created_at).sort().pop() || null }; }));
});
router.get('/customers/:id', need('bookings'), async (req, res) => {
  const c = await one('customers', { id: idOf(req, 'Customer') });
  if (!c) throw new HttpError(404, 'Customer not found.');
  res.json({ ...c, bookings: await listRows(await find('bookings', { customer_id: c.id }, { sort: { id: -1 }, fields: LIST_FIELDS })) });
});
router.put('/customers/:id', need('bookings', 'write'), async (req, res) => {
  const id = idOf(req, 'Customer'), b = req.body || {};
  const set = { name: str(b, 'name', { min: 1, max: 120, label: 'Name' }), email: email(b, 'email'), phone: str(b, 'phone', { max: 40 }), country: str(b, 'country', { max: 80 }), notes: str(b, 'notes', { max: 3000 }) };
  if (!await update('customers', { id }, set)) throw new HttpError(404, 'Customer not found.');
  res.json(await one('customers', { id }));
});

// ----- dashboard and reports -----
router.get('/dashboard', need('bookings'), async (req, res) => {
  const today = todayStr(), month = today.slice(0, 7), fin = can(req.user, 'finance');
  const [status, type, week, received, owing, recent, upcoming, pkgs, messages] = await Promise.all([
    groupBy('bookings', {}, 'status'), groupBy('bookings', {}, 'type'),
    count('bookings', { created_at: { $gte: addDays(today, -7) } }),
    fin ? sum('payments', { paid_at: { $gte: month + '-01', $lte: month + '-31' } }) : null,
    fin ? find('bookings', { status: { $in: ['confirmed', 'payment_pending', 'partially_paid'] } }, { fields: LIST_FIELDS }).then(listRows) : null,
    find('bookings', {}, { sort: { id: -1 }, limit: 8, fields: LIST_FIELDS }).then(listRows),
    find('bookings', { status: { $in: HOLDING }, start_date: { $gte: today, $lte: addDays(today, 45) } }, { sort: { start_date: 1 }, limit: 10, fields: LIST_FIELDS }).then(listRows),
    find('packages', { dates: { $elemMatch: { status: 'open', start_date: { $gte: today } } } }, { fields: ['id', 'title', 'dates'] }),
    find('notes', { from_customer: 1 }, { sort: { id: -1 }, limit: 5, fields: ['id', 'body', 'created_at', 'booking_id'] }).then(withBooking),
  ]);
  const departures = pkgs.flatMap(p => p.dates.filter(d => d.status === 'open' && d.start_date >= today).map(d => ({ id: d.id, package_id: p.id, start_date: d.start_date, capacity: d.capacity, status: d.status, title: p.title })))
    .sort((a, b) => a.start_date.localeCompare(b.start_date)).slice(0, 8);
  const held = await heldSeats(departures.map(d => d.id));
  const byStatus = Object.fromEntries(STATUSES.map(([k]) => [k, status.get(k) || 0]));
  res.json({
    by_status: byStatus,
    by_type: Object.fromEntries(Object.keys(TYPE_LABEL).map(t => [t, type.get(t) || 0])),
    new_this_week: week,
    needs_action: byStatus.new + byStatus.under_review + byStatus.quote_preparing,
    awaiting_customer: byStatus.quote_sent + byStatus.awaiting_approval,
    received_this_month: received,
    outstanding: owing ? round2(owing.reduce((n, b) => n + (b.quoted_total === null ? 0 : Math.max(0, b.quoted_total - b.paid)), 0)) : null,
    recent, upcoming,
    departures: departures.map(d => ({ ...d, seats_left: seatsLeft(d, held) })),
    customer_messages: messages.map(n => pick(n, ['id', 'body', 'created_at', 'booking_id', 'reference'])),
  });
});
router.get('/reports', need('finance'), async (req, res) => {
  const to = isDate(req.query.to) ? req.query.to : todayStr(), from = isDate(req.query.from) ? req.query.from : addDays(to, -364), toEx = addDays(to, 1);
  const [bookings, payments, settings] = await Promise.all([
    find('bookings', { created_at: { $gte: from, $lt: toEx } }, { fields: ['id', 'type', 'status', 'details', 'created_at'] }),
    find('payments', { paid_at: { $gte: from, $lte: to } }, { fields: ['amount', 'paid_at'] }),
    allSettings(),
  ]);
  const quotes = await find('quotations', { booking_id: { $in: bookings.filter(b => HOLDING.includes(b.status)).map(b => b.id) }, status: { $in: ['accepted', 'sent'] } }, { fields: ['booking_id', 'status', 'version', 'total', 'cost_total'] });
  const types = Object.fromEntries(Object.keys(TYPE_LABEL).map(t => [t, { label: TYPE_LABEL[t], requests: 0, confirmed: 0, value: 0, cost: 0, profit: 0 }]));
  const months = {}, pk = {}, vh = {}, statusCount = Object.fromEntries(STATUSES.map(([k, l]) => [k, { label: l, n: 0 }]));
  const month = m => months[m] ||= { month: m, requests: 0, confirmed: 0, value: 0, profit: 0, received: 0 };
  for (const b of bookings) {
    const t = types[b.type], m = month(b.created_at.slice(0, 7)), d = b.details || {};
    t.requests++; m.requests++; statusCount[b.status].n++;
    if (!HOLDING.includes(b.status)) continue;
    const q = pickActive(quotes.filter(x => x.booking_id === b.id)), value = q?.total || 0, cost = q?.cost_total || 0;
    t.confirmed++; t.value += value; t.cost += cost; t.profit += value - cost; m.confirmed++; m.value += value; m.profit += value - cost;
    if (b.type === 'package') { const k = d.package?.title || 'Package'; (pk[k] ||= { name: k, bookings: 0, value: 0 }).bookings++; pk[k].value += value; }
    if (d.vehicle?.name) { const k = d.vehicle.name; (vh[k] ||= { name: k, bookings: 0, days: 0 }).bookings++; vh[k].days += d.days || 0; }
  }
  for (const p of payments) month(p.paid_at.slice(0, 7)).received += p.amount;
  const r2 = o => { for (const k of ['value', 'cost', 'profit', 'received']) if (k in o) o[k] = round2(o[k]); return o; };
  const tl = Object.values(types).map(r2), total = k => round2(tl.reduce((s, t) => s + t[k], 0)), confirmed = tl.reduce((s, t) => s + t.confirmed, 0);
  res.json({
    from, to, currency: settings.currency,
    totals: { requests: bookings.length, confirmed, value: total('value'), cost: total('cost'), profit: total('profit'),
      received: round2(payments.reduce((s, p) => s + p.amount, 0)), conversion: bookings.length ? round2(100 * confirmed / bookings.length) : 0 },
    by_type: tl, by_status: Object.values(statusCount), by_month: Object.values(months).sort((a, b) => a.month.localeCompare(b.month)).map(r2),
    top_packages: Object.values(pk).sort((a, b) => b.value - a.value).map(r2), vehicles: Object.values(vh).sort((a, b) => b.days - a.days),
  });
});

// ----- settings -----
function readSettings(b) {
  const out = {}, has = k => k in b;
  for (const [k, max] of [['company_name', 120], ['contact_email', 160], ['contact_phone', 40], ['whatsapp', 40], ['main_site_url', 300], ['reference_prefix', 6], ['child_policy', 400], ['payment_instructions', 2000], ['terms', 2000]]) if (has(k)) out[k] = str(b, k, { max });
  if (out.company_name === '') throw bad('Company name is required.', { company_name: 'Required.' });
  if (out.contact_email) email(out, 'contact_email', { label: 'Contact email' });
  if (out.main_site_url && !/^https?:\/\//.test(out.main_site_url)) throw bad('The main website address must start with http:// or https://', { main_site_url: 'Must start with https://' });
  if (has('reference_prefix') && !/^[A-Za-z0-9]{2,6}$/.test(out.reference_prefix)) throw bad('The reference prefix must be 2 to 6 letters or digits.', { reference_prefix: '2 to 6 letters or digits.' });
  for (const [k, min, max] of [['min_lead_days', 0, 365], ['inquiry_reply_hours', 1, 168], ['quote_valid_days', 1, 365], ['max_travellers_custom', 1, 60], ['upload_max_mb', 1, 25], ['upload_max_files', 1, 20]]) if (has(k)) out[k] = int(b, k, { min, max, label: k.replace(/_/g, ' ') });
  const cur = (c, withRate) => { const o = { code: str(c, 'code', { min: 3, max: 3, label: 'Currency code' }).toUpperCase(), symbol: str(c, 'symbol', { min: 1, max: 5, label: 'Currency symbol' }) }; if (!/^[A-Z]{3}$/.test(o.code)) throw bad('Currency codes are three letters, for example USD.'); if (withRate) o.rate = num(c, 'rate', { min: 0.000001, max: 1e6, label: 'Exchange rate' }); return o; };
  if (has('currency')) out.currency = cur(b.currency || {});
  if (has('display_currencies')) out.display_currencies = (Array.isArray(b.display_currencies) ? b.display_currencies : []).slice(0, 12).map(c => cur(c, true));
  for (const k of ['vehicle_inclusions', 'vehicle_exclusions']) if (has(k)) out[k] = strList(b, k);
  if (has('payment_gateway')) out.payment_gateway = oneOf(b, 'payment_gateway', ['none']);
  if (has('guide')) {
    const g = b.guide || {};
    out.guide = { enabled: g.enabled ? 1 : 0, default_mode: oneOf(g, 'default_mode', ['none', 'optional', 'included'], { def: 'optional', label: 'Guide on packages' }),
      fee: num(g, 'fee', { def: 0, max: 1e6, label: 'Guide fee' }), cost: num(g, 'cost', { def: 0, max: 1e6, label: 'Guide cost' }),
      unit: oneOf(g, 'unit', ['per_day', 'per_booking', 'per_person_per_day'], { def: 'per_day', label: 'Guide fee charged' }),
      max_group: int(g, 'max_group', { min: 0, max: 60, def: 0, label: 'Travellers per guide' }), languages: strList(g, 'languages', { maxItems: 12, max: 40 }), description: str(g, 'description', { max: 600, label: 'Guide description' }) };
    if (out.guide.enabled && out.guide.default_mode === 'included' && !(out.guide.fee > 0)) throw bad('Set a guide fee before adding the guide fee to every package.', { g_fee: 'Required.' });
  }
  return out;
}
router.get('/settings', need('settings'), async (req, res) => res.json(await allSettings()));
router.put('/settings', need('settings', 'write'), async (req, res) => {
  const s = readSettings(req.body || {});
  await tx(async () => { for (const [k, v] of Object.entries(s)) if (Object.hasOwn(SETTING_DEFAULTS, k)) await setSetting(k, v); });
  res.json(await allSettings());
});

// Makes every package follow the general guide setting again, dropping each package's own guide choice and fee.
router.post('/settings/guide/apply-all', need('settings', 'write'), async (req, res) => {
  await update('packages', {}, { guide_mode: 'default', guide_fee: null, guide_cost: null, updated_at: nowIso() });
  res.json({ ok: true, packages: await count('packages', {}) });
});

// ----- team -----
const USER_FIELDS = ['id', 'email', 'name', 'role', 'active', 'created_at', 'last_login_at'];
const owners = () => count('users', { role: 'owner', active: 1 });
const password = b => { const p = String(b.password || ''); if (p.length < 10 || p.length > 200) throw bad('Passwords need at least 10 characters.', { password: 'At least 10 characters.' }); return hashPassword(p); };
const userOr404 = async id => { const u = await one('users', { id }); if (!u) throw new HttpError(404, 'User not found.'); return u; };
router.get('/users', need('users'), async (req, res) => res.json(await find('users', {}, { sort: { id: 1 }, fields: USER_FIELDS })));
router.post('/users', need('users', 'write'), async (req, res) => {
  const b = req.body || {};
  const u = await insert('users', { email: email(b, 'email'), name: str(b, 'name', { min: 1, max: 120, label: 'Name' }), role: oneOf(b, 'role', Object.keys(ROLES), { label: 'Role' }), password_hash: password(b), active: 1, created_at: nowIso(), last_login_at: null });
  res.status(201).json(pick(u, USER_FIELDS));
});
router.put('/users/:id', need('users', 'write'), async (req, res) => {
  const id = idOf(req, 'User'), b = req.body || {}, u = await userOr404(id);
  const role = 'role' in b ? oneOf(b, 'role', Object.keys(ROLES), { label: 'Role' }) : u.role, active = 'active' in b ? (b.active ? 1 : 0) : u.active;
  if (u.role === 'owner' && u.active && (role !== 'owner' || !active) && await owners() <= 1) throw new HttpError(409, 'There must be at least one active owner.');
  const set = { email: 'email' in b ? email(b, 'email') : u.email, name: 'name' in b ? str(b, 'name', { min: 1, max: 120, label: 'Name' }) : u.name, role, active };
  if (b.password) set.password_hash = password(b);
  await update('users', { id }, set);
  // A new password signs that person out everywhere (unless you changed your own); a deactivated account is signed out at once.
  if ((b.password && id !== req.user.id) || !active) await remove('sessions', { user_id: id });
  res.json(await one('users', { id }, { fields: USER_FIELDS }));
});
router.delete('/users/:id', need('users', 'write'), async (req, res) => {
  const id = idOf(req, 'User'), u = await userOr404(id);
  if (id === req.user.id) throw new HttpError(409, 'You cannot delete your own account.');
  if (u.role === 'owner' && u.active && await owners() <= 1) throw new HttpError(409, 'There must be at least one active owner.');
  await remove('users', { id }); await remove('sessions', { user_id: id });
  res.json({ ok: true });
});
// Any signed-in user may change their own password.
router.post('/me/password', async (req, res) => {
  const u = await userOr404(req.user.id);
  if (!verifyPassword(String(req.body?.current || ''), u.password_hash)) throw bad('Your current password is incorrect.', { current: 'Incorrect.' });
  await update('users', { id: u.id }, { password_hash: password(req.body || {}) });
  res.json({ ok: true });
});
