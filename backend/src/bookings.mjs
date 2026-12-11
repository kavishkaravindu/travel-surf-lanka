// Booking domain logic shared by the public and admin APIs.
import crypto from 'node:crypto';
import { find, one, list, insert, update, mutate, aggregate, tx, nextIds, isDuplicate, allSettings, touchContent, HOLDING, STATUS_LABEL, STATUSES, TYPE_LABEL } from './db.mjs';
import { pricePackage, priceCustom, priceVehicle, totals, publicItems, billableDays, currentRate, seasonFor, guideFor, guideOffer } from './pricing.mjs';
import { activeGuides, autoAssign } from './guides.mjs';
import { HttpError, bad, str, int, date, email, time, oneOf, idList, round2, nowIso, todayStr, addDays, isDate, activityFits } from './util.mjs';
import { mailReady, sendMail } from './mail.mjs';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PACE_LABEL = { relaxed: 'Relaxed: fewer places, longer stays', balanced: 'Balanced: a mix of moving and resting', full: 'See a lot: more places, shorter stays' };
const REF_ALPHABET ='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newReference(prefixSetting, type) {
  const prefix = String(prefixSetting || 'TSL').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'TSL';
  return `${prefix}-${{ package: 'P', custom: 'C', vehicle: 'V' }[type]}-${Array.from(crypto.randomBytes(6), b => REF_ALPHABET[b % 32]).join('')}`;
}

/** Seats held on fixed departures, as a Map of departure id -> travellers. Only confirmed/paid bookings hold seats. */
export async function heldSeats(dateIds, excludeBookingId = 0) {
  const out = new Map();
  if (!dateIds.length) return out;
  const rows = await aggregate('bookings', [
    { $match: { package_date_id: { $in: dateIds }, status: { $in: HOLDING }, id: { $ne: excludeBookingId } } },
    { $group: { _id: '$package_date_id', n: { $sum: { $add: ['$adults', '$children'] } } } },
  ]);
  for (const r of rows) out.set(r._id, r.n);
  return out;
}
export const seatsLeft = (dateRow, held) => Math.max(0, dateRow.capacity - (held.get(dateRow.id) || 0));

function packageView(pkg, held, internal, settings, directory = []) {
  const today = todayStr(), g = guideOffer(pkg, settings, directory);
  const out = {
    id: pkg.id, slug: pkg.slug, title: pkg.title, tagline: pkg.tagline, summary: pkg.summary, cover_image: pkg.cover_image, days: pkg.days, nights: pkg.nights,
    destinations: pkg.destinations || [], activities: pkg.activities || [], transport_info: pkg.transport_info, accommodation_info: pkg.accommodation_info,
    inclusions: pkg.inclusions || [], exclusions: pkg.exclusions || [], price_adult: pkg.price_adult, price_child: pkg.price_child,
    date_mode: pkg.date_mode, lead_days: pkg.lead_days, max_travellers: pkg.max_travellers, min_travellers: pkg.min_travellers || 1,
    category: pkg.category || '', difficulty: pkg.difficulty || '', badge: pkg.badge || '', featured: pkg.featured ? 1 : 0, highlights: pkg.highlights || [], gallery: pkg.gallery || [],
    start_location: pkg.start_location || '', end_location: pkg.end_location || '', languages: pkg.languages || [], what_to_bring: pkg.what_to_bring || [],
    good_to_know: pkg.good_to_know || '', cancellation_policy: pkg.cancellation_policy || '', faqs: pkg.faqs || [],
    child_ages: pkg.child_ages || '', single_supplement: pkg.single_supplement || 0, deposit_percent: pkg.deposit_percent || 0, start_weekdays: pkg.start_weekdays || [],
    group_discounts: pkg.group_discounts || [],
    // The guide arrangement customers get for this package (selling fee only), or null when no guide is offered.
    // choose: the customer may pick a guide from the directory. general: a guide without a named person can be added too.
    guide: g && { mode: g.mode, fee: g.fee, unit: g.unit, max_group: g.max_group, languages: g.languages, description: g.description, choose: !!g.choose, general: !g.directoryOnly, types: g.types || [] },
    // Customers see current and coming seasons with selling prices only; closed periods without the internal reason.
    seasons: (pkg.seasons || []).filter(s => internal || s.to >= today).map(s => ({ label: s.label, from: s.from, to: s.to, price_adult: s.price_adult, price_child: s.price_child, ...(internal ? { cost_adult: s.cost_adult, cost_child: s.cost_child } : {}) })),
    blackouts: (pkg.blackouts || []).filter(x => internal || x.to >= today).map(x => ({ from: x.from, to: x.to, ...(internal ? { reason: x.reason } : {}) })),
    // The lowest adult price a customer can still get, for "from" labels.
    price_from: Math.min(pkg.price_adult, ...(pkg.seasons || []).filter(s => s.to >= today && s.price_adult > 0).map(s => s.price_adult)),
    itinerary: [...(pkg.itinerary || [])].sort((a, b) => a.day_no - b.day_no || a.id - b.id).map(d => ({ id: d.id, day_no: d.day_no, title: d.title, description: d.description, destination_id: d.destination_id, overnight: d.overnight, meals: d.meals, activities: d.activities || '', transfer: d.transfer || '', image: d.image || '' })),
    options: [...(pkg.options || [])].sort((a, b) => a.kind.localeCompare(b.kind) || a.sort - b.sort || a.id - b.id)
      .map(o => ({ id: o.id, kind: o.kind, label: o.label, description: o.description, price_mode: o.price_mode, price: o.price, is_default: o.is_default, ...(internal ? { package_id: pkg.id, cost: o.cost, sort: o.sort } : {}) })),
    dates: (pkg.dates || []).filter(d => internal || (d.status === 'open' && d.start_date >= today)).sort((a, b) => a.start_date.localeCompare(b.start_date))
      .map(d => ({ id: d.id, start_date: d.start_date, capacity: d.capacity, seats_left: seatsLeft(d, held), ...(internal ? { status: d.status } : {}) })),
  };
  if (internal) Object.assign(out, { status: pkg.status, sort: pkg.sort, cost_adult: pkg.cost_adult, cost_child: pkg.cost_child, single_cost: pkg.single_cost || 0, updated_at: pkg.updated_at,
    guide_mode: pkg.guide_mode || 'default', guide_fee: pkg.guide_fee ?? null, guide_cost: pkg.guide_cost ?? null, guide_general: settings.guide });
  return out;
}
/** Package documents as the API returns them. The customer view leaves out costs, closed and past departures. */
export async function packageViews(pkgs, { internal = false } = {}) {
  const [held, settings, directory] = await Promise.all([heldSeats(pkgs.flatMap(p => (p.dates || []).map(d => d.id))), allSettings(), activeGuides()]);
  return pkgs.map(p => packageView(p, held, internal, settings, directory));
}

function travellers(b, maxTotal) {
  const adults = int(b, 'adults', { min: 1, max: 60, label: 'Adults' }), children = int(b, 'children', { min: 0, max: 60, label: 'Children', def: 0 });
  if (adults + children > maxTotal) throw bad(`This booking form takes up to ${maxTotal} travellers. For a larger group, please contact us.`, { adults: `Up to ${maxTotal} travellers.` });
  return { adults, children };
}
function notPast(d, field, lead = 0) {
  if (d < addDays(todayStr(), lead)) throw bad(lead ? `The earliest date we can arrange is ${addDays(todayStr(), lead)}.` : 'That date is in the past.', { [field]: lead ? `Earliest: ${addDays(todayStr(), lead)}.` : 'Choose a future date.' });
}

/** Validates a request for any booking type and prices it. Used for both live quotes and final submission, so
 *  what the customer saw and what gets stored come from the same code. */
export async function prepare(b) {
  const type = oneOf(b, 'type', ['package', 'custom', 'vehicle'], { label: 'Booking type' });
  const addons = idList(b, 'addons', { maxItems: 20 });
  const s = await allSettings(), lead = Number(s.min_lead_days) || 0;

  if (type === 'package') {
    const pkg = await one('packages', { id: int(b, 'packageId', { min: 1, label: 'Package' }), status: 'published' });
    if (!pkg) throw new HttpError(404, 'This package is not available any more.');
    const { adults, children } = travellers(b, pkg.max_travellers);
    const least = pkg.min_travellers || 1;
    if (adults + children < least) throw bad(`This package needs at least ${least} travellers.`, { adults: `At least ${least} travellers.` });
    let startDate, dateRow = null;
    if (pkg.date_mode === 'fixed') {
      const dateId = int(b, 'dateId', { min: 1, label: 'Departure date' });
      dateRow = (pkg.dates || []).find(d => d.id === dateId && d.status === 'open') || null;
      if (!dateRow || dateRow.start_date < todayStr()) throw bad('That departure is no longer available. Please choose another date.', { dateId: 'Choose another departure.' });
      const left = seatsLeft(dateRow, await heldSeats([dateRow.id]));
      if (adults + children > left) throw new HttpError(409, left ? `Only ${left} ${left === 1 ? 'place is' : 'places are'} left on that departure.` : 'That departure is fully booked. Please choose another date.', { dateId: 'Not enough places left.' });
      startDate = dateRow.start_date;
    } else {
      startDate = date(b, 'startDate', { label: 'Arrival date' }); notPast(startDate, 'startDate', pkg.lead_days);
      const allowed = pkg.start_weekdays || [];
      if (allowed.length && !allowed.includes(new Date(startDate + 'T00:00:00Z').getUTCDay())) throw bad(`This package starts only on ${allowed.map(n => WEEKDAYS[n]).join(', ')}. Please choose another arrival date.`, { startDate: 'Not a starting day.' });
      const end = addDays(startDate, pkg.days - 1), closed = (pkg.blackouts || []).find(x => x.from <= end && x.to >= startDate);
      if (closed) throw bad(`This package does not run from ${closed.from} to ${closed.to}. Please choose dates outside that period.`, { startDate: 'Not available on these dates.' });
    }
    const priced = await pricePackage({ pkg, adults, children, startDate, accommodationOptionId: b.accommodationOptionId ? int(b, 'accommodationOptionId', { min: 1 }) : null, transportOptionId: b.transportOptionId ? int(b, 'transportOptionId', { min: 1 }) : null, extraOptionIds: idList(b, 'extraOptionIds', { maxItems: 30 }), addons,
      guide: { want: b.guide === true || b.guide === 1, language: str(b, 'guideLanguage', { max: 40, label: 'Guide language' }),
        type: b.guideType ? oneOf(b, 'guideType', ['private', 'group'], { label: 'Guide type' }) : '', guideId: b.guideId ? int(b, 'guideId', { min: 1, label: 'Guide' }) : null } });
    return { type, pkg, dateRow, adults, children, startDate, endDate: addDays(startDate, pkg.days - 1), priced,
      details: { package: { id: pkg.id, title: pkg.title, days: pkg.days, nights: pkg.nights }, accommodation: priced.meta.accommodation || null, transport: priced.meta.transport || null,
        ...(priced.meta.extras?.length ? { extras: priced.meta.extras } : {}), ...(priced.meta.guide ? { guide: priced.meta.guide } : {}), ...(priced.meta.season ? { season: priced.meta.season } : {}) } };
  }

  if (type === 'vehicle') {
    const startDate = date(b, 'pickupDate', { label: 'Pick-up date' }), endDate = date(b, 'dropoffDate', { label: 'Drop-off date' });
    notPast(startDate, 'pickupDate', lead);
    if (endDate < startDate) throw bad('The drop-off date cannot be before the pick-up date.', { dropoffDate: 'Must be on or after pick-up.' });
    const passengers = int(b, 'passengers', { min: 1, max: 60, label: 'Passengers' });
    const priced = await priceVehicle({ vehicleId: int(b, 'vehicleId', { min: 1, label: 'Vehicle' }), startDate, endDate, passengers, addons });
    return { type, adults: passengers, children: 0, startDate, endDate, priced, vehicleId: priced.meta.vehicle.id,
      details: { vehicle: priced.meta.vehicle, days: priced.meta.days, pickup: { date: startDate, time: b.pickupTime || '', location: b.pickupLocation || '' }, dropoff: { date: endDate, time: b.dropoffTime || '', location: b.dropoffLocation || '' } } };
  }

  // custom tour
  const startDate = date(b, 'startDate', { label: 'Arrival date' }), endDate = date(b, 'endDate', { label: 'Departure date' });
  notPast(startDate, 'startDate', lead);
  if (endDate < startDate) throw bad('The departure date cannot be before the arrival date.', { endDate: 'Must be on or after arrival.' });
  const { adults, children } = travellers(b, Number(s.max_travellers_custom) || 30);
  const acc = b.accommodation || {};
  const accommodation = { mode: oneOf(acc, 'mode', ['self', 'recommend', 'arrange'], { def: 'self', label: 'Accommodation' }), tierId: acc.tierId ? int(acc, 'tierId', { min: 1 }) : null, rooms: acc.rooms ? int(acc, 'rooms', { min: 1, max: 30, label: 'Rooms' }) : null };
  const activityIds = idList(b, 'activities', { maxItems: 30 });
  const priced = await priceCustom({ startDate, endDate, adults, children, vehicleId: b.vehicleId ? int(b, 'vehicleId', { min: 1 }) : null, accommodation, activityIds, addons,
    guide: { want: b.guide === true || b.guide === 1, language: str(b, 'guideLanguage', { max: 40, label: 'Guide language' }),
      type: b.guideType ? oneOf(b, 'guideType', ['private', 'group'], { label: 'Guide type' }) : '', guideId: b.guideId ? int(b, 'guideId', { min: 1, label: 'Guide' }) : null } });
  return { type, adults, children, startDate, endDate, priced, vehicleId: priced.meta.vehicle?.id || null, activityIds,
    details: { days: priced.meta.days, nights: priced.meta.nights, vehicle: priced.meta.vehicle || null, accommodation: priced.meta.accommodation, ...(priced.meta.guide ? { guide: priced.meta.guide } : {}) } };
}

function readCustomer(c) {
  return { name: str(c, 'name', { min: 1, max: 120, label: 'Your name' }), email: email(c, 'email'), phone: str(c, 'phone', { max: 40, label: 'Phone' }), country: str(c, 'country', { max: 80, label: 'Country' }) };
}
/** One customer record per email address. A returning customer keeps their phone and country unless they give new ones. */
async function upsertCustomer(c) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const ex = await one('customers', { email: c.email }, { fields: ['id'] });
    if (ex) { await update('customers', { id: ex.id }, { name: c.name, ...(c.phone ? { phone: c.phone } : {}), ...(c.country ? { country: c.country } : {}) }); return ex.id; }
    try { return (await insert('customers', { email: c.email, name: c.name, phone: c.phone, country: c.country, notes: '', created_at: nowIso() })).id; }
    catch (e) { if (!isDuplicate(e)) throw e; } // the same customer was created a moment ago by a parallel request: read it again
  }
  throw new HttpError(409, 'Your request could not be saved. Please try again.');
}

const lineItems = items => items.map((it, i) => ({ id: i + 1, kind: it.kind, description: it.description, qty: it.qty, unit_price: it.unit_price, unit_cost: it.unit_cost || 0 }));
/** Adds the next quotation version to a booking. Line items live inside the quotation document. */
export async function insertQuotation(bookingId, { items, customer_note = '', internal_note = '', valid_until = null, created_by = 'system' }) {
  const t = totals(items), currency = (await allSettings()).currency.code;
  const last = await one('quotations', { booking_id: bookingId }, { sort: { version: -1 }, fields: ['version'] });
  return (await insert('quotations', { booking_id: bookingId, version: (last?.version || 0) + 1, status: 'draft', currency, customer_note, internal_note, valid_until, ...t,
    created_by, created_at: nowIso(), sent_at: null, accepted_at: null, items: lineItems(items) })).id;
}
export const quotationTotals = items => ({ ...totals(items), items: lineItems(items) });

/** Creates a booking request. Safe to call twice with the same idempotency key: the second call returns the first booking. */
export async function createBooking(b) {
  const key = str(b, 'idempotencyKey', { min: 16, max: 64, label: 'Request key' });
  if (!/^[A-Za-z0-9_-]+$/.test(key)) throw bad('Invalid request key.');
  const existing = () => one('bookings', { idempotency_key: key }, { fields: ['id'] });
  const duplicate = async id => ({ ...await customerView(id), duplicate: true });
  const first = await existing();
  if (first) return duplicate(first.id);

  const p = await prepare(b), requests = str(b, 'requests', { max: 3000, label: 'Additional requests' });
  const details = { ...p.details, unpriced: p.priced.unpriced };
  if (p.type === 'vehicle') {
    details.pickup.time = time(b, 'pickupTime', { label: 'Pick-up time' }); details.dropoff.time = time(b, 'dropoffTime', { label: 'Drop-off time' });
    details.pickup.location = str(b, 'pickupLocation', { min: 1, max: 160, label: 'Pick-up location' }); details.dropoff.location = str(b, 'dropoffLocation', { min: 1, max: 160, label: 'Drop-off location' });
  }
  const items = [];
  if (p.type === 'custom') {
    details.start_location = str(b, 'startLocation', { max: 160, label: 'Starting location' }); details.end_location = str(b, 'endLocation', { max: 160, label: 'Ending location' });
    details.other_activities = str(b, 'otherActivities', { max: 600, label: 'Other activities' });
    // How the customer likes to travel; it guides how many places our team puts in the route.
    // An inquiry from the Trip planner on the main website has no pace question; it carries the plan the visitor built instead.
    if (b.source === 'trip_planner') { details.source = 'Trip planner on the main website'; details.plan_request = str(b, 'planText', { max: 4000, label: 'Trip plan' }); }
    else details.pace = PACE_LABEL[oneOf(b, 'pace', Object.keys(PACE_LABEL), { def: 'balanced', label: 'Travel pace' })];
    const dests = Array.isArray(b.destinations) ? b.destinations.slice(0, 40) : [];
    const ids = dests.map(d => Number(d?.id)).filter(Number.isInteger);
    const known = new Map(ids.length ? (await find('destinations', { id: { $in: ids }, active: 1 }, { fields: ['id', 'name', 'category', 'activities'] })).map(d => [d.id, d]) : []);
    dests.forEach((d, i) => {
      const row = known.get(Number(d?.id));
      if (!row) throw bad('One of the selected destinations is no longer available.', { destinations: 'Please review your destinations.' });
      items.push({ kind: 'destination', ref_id: row.id, label: row.name, nights: int(d, 'nights', { min: 0, max: 60, def: 1, label: 'Nights' }), notes: str(d, 'notes', { max: 400, label: 'Destination notes' }), sort: i });
    });
    // An activity must be possible at one of the chosen destinations (no surfing on a wildlife-only route).
    // With no destinations chosen the route is left to us, so any activity may be requested.
    if (p.activityIds.length && known.size) {
      const chosen = [...known.values()], all = await list('activities');
      const wrong = p.activityIds.map(id => all.find(a => a.id === id)).filter(a => a && !activityFits(a, chosen)).map(a => a.name);
      if (wrong.length) throw bad(`${wrong.join(', ')} ${wrong.length === 1 ? 'is' : 'are'} not available at the destinations you chose. Add a destination that offers ${wrong.length === 1 ? 'it' : 'them'}, or remove ${wrong.length === 1 ? 'that activity' : 'those activities'}.`, { activities: 'Not available at your destinations.' });
    }
    p.activityIds.forEach((id, i) => items.push({ kind: 'activity', ref_id: id, label: p.priced.activityNames[id], nights: 0, notes: '', sort: i }));
    items.forEach((it, i) => { it.id = i + 1; });
  }
  const customer = readCustomer(b.customer || {});
  // The total the customer was looking at when they pressed Send. If a price, an option or a rule was changed in the
  // admin dashboard in between, nothing is saved: the form shows the new price and the customer sends again.
  const seen = b.expectedTotal === undefined || b.expectedTotal === null || b.expectedTotal === '' ? NaN : Number(b.expectedTotal);
  if (Number.isFinite(seen) && Math.abs(seen - totals(p.priced.items).total) > 0.005) throw new HttpError(409, 'Prices or options changed while you were filling in this form. We have updated your price: please check it and send your request again.', { expectedTotal: 'Price updated.' });

  const customerId = await upsertCustomer(customer), s = await allSettings(), id = await nextIds('bookings');
  const est = totals(p.priced.items).total;
  for (let attempt = 0; ; attempt++) {
    const reference = newReference(s.reference_prefix, p.type), t = nowIso();
    try {
      await tx(async () => {
        await insert('bookings', { id, reference, type: p.type, status: 'new', customer_id: customerId, idempotency_key: key, start_date: p.startDate, end_date: p.endDate, adults: p.adults, children: p.children,
          package_id: p.pkg?.id ?? null, package_date_id: p.dateRow?.id ?? null, vehicle_id: p.vehicleId ?? null, details, items, special_requests: requests, estimate_total: est, currency: s.currency.code, created_at: t, updated_at: t });
        // Files uploaded while filling in the form carry the same key; they now belong to this booking.
        await update('documents', { draft_token: key, booking_id: null }, { booking_id: id, draft_token: null });
        await insert('status_history', { booking_id: id, from_status: null, to_status: 'new', note: 'Request submitted by customer', actor: 'customer', created_at: t });
        // Version 1 of the quotation is the system estimate the customer saw. An administrator reviews and sends it (or a revision).
        await insertQuotation(id, { items: p.priced.items, internal_note: p.priced.unpriced.length ? 'System estimate. To be priced: ' + p.priced.unpriced.join(', ') : 'System estimate from the booking form.' });
      });
      return customerView(id);
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      const again = await existing(); // the same form was submitted twice at once: hand back the first booking
      if (again) return duplicate(again.id);
      if (attempt >= 3) throw e; // otherwise the random reference collided: try another one
    }
  }
}

/** An inquiry sent from the Trip planner on the main website. It becomes a custom tour request like any other, so it
 *  shows in the admin dashboard as a new booking. Returns only what the main website needs to show a thank-you. */
export async function createInquiry(b) {
  const days = int(b, 'days', { min: 1, max: 60, label: 'Trip length' }), startDate = date(b, 'startDate', { label: 'Start date' });
  const stops = (Array.isArray(b.stops) ? b.stops : []).slice(0, 40);
  if (!stops.length) throw bad('Add at least one place to your trip plan first.', { stops: 'Add a place.' });
  const found = await find('destinations', { slug: { $in: stops.map(s => String(s?.slug || '')) }, active: 1 }, { fields: ['id', 'slug'] });
  const bySlug = new Map(found.map(d => [d.slug, d.id])), known = [], other = [];
  for (const s of stops) {
    const id = bySlug.get(String(s?.slug || ''));
    if (id) known.push({ id, nights: Math.max(0, Math.min(60, Math.floor(Number(s.nights) || 0))), notes: str(s, 'when', { max: 80, label: 'Stop date' }) });
    else other.push(str(s, 'name', { max: 120, label: 'Stop name' }));
  }
  const message = str(b, 'message', { max: 2000, label: 'Message' });
  const out = await createBooking({ type: 'custom', source: 'trip_planner', planText: b.planText, startDate, endDate: addDays(startDate, days - 1), adults: b.adults, children: b.children,
    destinations: known, accommodation: { mode: oneOf(b, 'accommodation', ['self', 'recommend', 'arrange'], { def: 'recommend', label: 'Accommodation' }) },
    requests: [message, other.filter(Boolean).length ? 'Also asked for: ' + other.filter(Boolean).join(', ') : ''].filter(Boolean).join('\n'), customer: b.customer, idempotencyKey: b.idempotencyKey });
  const s = await allSettings(), hours = Number(s.inquiry_reply_hours) || 24;
  // A short acknowledgement by email when email is set up. The inquiry is saved either way.
  if (!out.duplicate && mailReady()) sendMail({ to: out.customer.email, subject: `We received your trip inquiry (${out.reference})`,
    text: `Dear ${out.customer.name},\n\nThank you for your inquiry. We have received your trip plan and will email you a detailed plan within ${hours} hours.\n\nYour reference is ${out.reference}.\n\n${s.company_name}${s.contact_email ? '\n' + s.contact_email : ''}${s.contact_phone ? '\n' + s.contact_phone : ''}` }).catch(() => {});
  return { reference: out.reference, reply_hours: hours, duplicate: !!out.duplicate };
}

// ----- trip plan written by the team and emailed to the customer -----
const planDays = plan => (plan?.days || []).filter(d => d.title || d.text);
export function readPlan(b) {
  return { intro: str(b, 'intro', { max: 3000, label: 'Opening message' }), closing: str(b, 'closing', { max: 3000, label: 'Closing message' }),
    days: (Array.isArray(b.days) ? b.days : []).slice(0, 80).map((d, i) => ({ label: str(d, 'label', { max: 60, label: `Day ${i + 1} label` }), title: str(d, 'title', { max: 160, label: `Day ${i + 1} title` }), text: str(d, 'text', { max: 3000, label: `Day ${i + 1} details` }) })) };
}
/** The email that carries the plan: recipient, subject and plain text. Used for sending and for the preview. */
export async function planEmail(bookingId) {
  const b = await one('bookings', { id: bookingId });
  if (!b) throw new HttpError(404, 'Booking not found.');
  const c = await one('customers', { id: b.customer_id }, { fields: ['name', 'email'] }), s = await allSettings(), plan = b.plan || {}, days = planDays(plan);
  if (!days.length) throw bad('Write and save at least one day of the plan before sending it.');
  const site = String(process.env.BOOKING_SITE_URL || '').replace(/\/+$/, '');
  const text = [`Dear ${c.name},`, plan.intro, `YOUR TRIP PLAN (${b.start_date} to ${b.end_date})`,
    days.map(d => `${[d.label, d.title].filter(Boolean).join(': ')}${d.text ? '\n' + d.text.split('\n').map(l => '  ' + l).join('\n') : ''}`).join('\n\n'), plan.closing,
    `Your booking reference is ${b.reference}. ${site ? `You can follow your request at ${site}/#/track with this reference and your email address.` : 'You can follow your request under "My booking" on our booking site with this reference and your email address.'}`,
    [s.company_name, s.contact_email, s.contact_phone].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
  return { to: c.email, subject: `Your Sri Lanka trip plan (${b.reference})`, text };
}

export function setStatus(bookingId, to, note, actor) {
  if (!STATUS_LABEL[to]) throw bad('Unknown status.');
  return tx(async () => {
    const b = await one('bookings', { id: bookingId });
    if (!b) throw new HttpError(404, 'Booking not found.');
    if (b.status === to) return b;
    if (HOLDING.includes(to) && !HOLDING.includes(b.status) && b.package_date_id) {
      // Touching the departure first makes two simultaneous confirmations for the same departure collide,
      // so the second one is re-run and sees the seats the first one took. Seats cannot be oversold.
      await mutate('packages', { 'dates.id': b.package_date_id }, { $inc: { 'dates.$.rev': 1 } });
      const pkg = await one('packages', { 'dates.id': b.package_date_id }, { fields: ['dates'] });
      const d = pkg?.dates.find(x => x.id === b.package_date_id);
      if (d) {
        const left = seatsLeft(d, await heldSeats([d.id], b.id));
        if (b.adults + b.children > left) throw new HttpError(409, `Cannot confirm: only ${left} of ${d.capacity} places are free on the ${d.start_date} departure.`);
      }
    }
    const t = nowIso();
    await update('bookings', { id: bookingId }, { status: to, updated_at: t });
    // Places on a departure are taken or freed: open booking pages fetch the new numbers.
    if (b.package_date_id && HOLDING.includes(to) !== HOLDING.includes(b.status)) touchContent('bookings');
    await insert('status_history', { booking_id: bookingId, from_status: b.status, to_status: to, note: note || '', actor, created_at: t });
    // Confirming a booking takes the guide the customer chose out of the availability list for those dates.
    if (HOLDING.includes(to)) await autoAssign(b);
    return { ...b, status: to };
  });
}

/** The quotation a booking is currently priced by: accepted, else the latest sent one. */
export const pickActive = quotes => quotes.filter(q => q.status === 'accepted' || q.status === 'sent').sort((a, b) => (b.status === 'accepted') - (a.status === 'accepted') || b.version - a.version)[0] || null;
export const activeQuotation = async bookingId => pickActive(await find('quotations', { booking_id: bookingId, status: { $in: ['accepted', 'sent'] } }));
export const paidTotal = async bookingId => round2((await aggregate('payments', [{ $match: { booking_id: bookingId } }, { $group: { _id: null, n: { $sum: '$amount' } } }]))[0]?.n || 0);

/** After a payment is recorded or removed, move a confirmed booking between the payment statuses. */
export async function syncPaymentStatus(bookingId, actor) {
  const b = await one('bookings', { id: bookingId }), q = await activeQuotation(bookingId);
  if (!b || !q || !HOLDING.includes(b.status)) return;
  const paid = await paidTotal(bookingId);
  const to = paid >= q.total && q.total > 0 ? 'fully_paid' : paid > 0 ? 'partially_paid' : b.status === 'confirmed' ? 'confirmed' : 'payment_pending';
  if (to !== b.status) await setStatus(bookingId, to, `Payments total ${paid.toFixed(2)} of ${q.total.toFixed(2)} ${q.currency}`, actor);
}

const byKindThenSort = (a, b) => b.kind.localeCompare(a.kind) || a.sort - b.sort;

/** What a customer may see about their booking. No supplier costs, margins or internal notes. */
export async function customerView(bookingId) {
  const b = await one('bookings', { id: bookingId });
  if (!b) throw new HttpError(404, 'Booking not found.');
  const [c, quotes, paid, documents, history] = await Promise.all([
    one('customers', { id: b.customer_id }, { fields: ['name', 'email'] }),
    find('quotations', { booking_id: b.id }, { sort: { version: 1 } }),
    paidTotal(b.id),
    find('documents', { booking_id: b.id }, { sort: { id: 1 }, fields: ['original_name', 'size'] }),
    find('status_history', { booking_id: b.id }, { sort: { id: 1 }, fields: ['to_status', 'created_at'] }),
  ]);
  const q = pickActive(quotes);
  // The guide assigned by our team is shown to the customer once the booking is confirmed. No contact details.
  const ag = b.guide_id && HOLDING.includes(b.status) ? await one('guides', { id: b.guide_id }, { fields: ['name', 'photo_url', 'languages', 'experience'] }) : null;
  const view = quote => !quote ? null : { id: quote.id, version: quote.version, status: quote.status, currency: quote.currency, note: quote.customer_note, valid_until: quote.valid_until, sent_at: quote.sent_at, accepted_at: quote.accepted_at,
    expired: quote.status === 'sent' && !!quote.valid_until && quote.valid_until < todayStr(),
    items: publicItems(quote.items), subtotal: quote.subtotal, charges_total: quote.charges_total, discount_total: quote.discount_total, total: quote.total };
  return {
    reference: b.reference, type: b.type, type_label: TYPE_LABEL[b.type], status: b.status, status_label: STATUS_LABEL[b.status], created_at: b.created_at,
    customer: { name: c?.name || '', email: c?.email || '' }, start_date: b.start_date, end_date: b.end_date, adults: b.adults, children: b.children,
    details: b.details || {}, requests: b.special_requests, currency: b.currency, estimate_total: b.estimate_total, estimate: view(quotes[0]), assigned_guide: ag,
    items: [...(b.items || [])].sort(byKindThenSort).map(i => ({ kind: i.kind, label: i.label, nights: i.nights, notes: i.notes })),
    // The plan our team wrote, once it has been sent to the customer.
    plan: b.plan?.sent_at ? { intro: b.plan.intro, days: planDays(b.plan), closing: b.plan.closing, sent_at: b.plan.sent_at } : null,
    documents, quotation: view(q), paid, balance: q ? round2(Math.max(0, q.total - paid)) : null,
    timeline: history.map(h => ({ status: h.to_status, label: STATUS_LABEL[h.to_status], at: h.created_at })),
  };
}

export async function findForCustomer(body) {
  const reference = str(body, 'reference', { min: 4, max: 40, label: 'Booking reference' }).toUpperCase(), mail = email(body, 'email');
  const b = await one('bookings', { reference }, { fields: ['id', 'customer_id'] });
  const c = b && await one('customers', { id: b.customer_id, email: mail }, { fields: ['id'] });
  if (!c) throw new HttpError(404, 'We could not find a booking with that reference and email address. Please check both and try again.');
  return b.id;
}

/** Customer answers a sent quotation: accept it, or ask for changes. */
export async function respondToQuotation(body) {
  const id = await findForCustomer(body), action = oneOf(body, 'action', ['accept', 'changes'], { label: 'Action' });
  const msg = action === 'changes' ? str(body, 'message', { min: 1, max: 2000, label: 'Your message' }) : '';
  await tx(async () => {
    const q = await one('quotations', { booking_id: id, status: 'sent' }, { sort: { version: -1 } });
    const b = await one('bookings', { id });
    if (!q || q.id !== Number(body.quotationId)) throw new HttpError(409, 'This quotation has been replaced or is no longer open. Please reload your booking.');
    if (b.status === 'cancelled') throw new HttpError(409, 'This booking has been cancelled. Please contact us.');
    if (action === 'accept') {
      if (q.valid_until && q.valid_until < todayStr()) throw new HttpError(409, 'This quotation has expired. Please ask us for an updated quotation.');
      await setStatus(id, 'confirmed', `Customer approved quotation v${q.version}`, 'customer');
      await update('quotations', { id: q.id }, { status: 'accepted', accepted_at: nowIso() });
      await syncPaymentStatus(id, 'system');
    } else {
      await insert('notes', { booking_id: id, body: msg, author: 'Customer', from_customer: 1, created_at: nowIso() });
      await setStatus(id, 'under_review', `Customer asked for changes to quotation v${q.version}`, 'customer');
    }
  });
  return customerView(id);
}

/** Everything about a booking, for administrators. */
export async function adminView(id) {
  const b = Number.isInteger(id) ? await one('bookings', { id }) : null;
  if (!b) throw new HttpError(404, 'Booking not found.');
  const [customer, pkg, documents, quotations, payments, history, notes] = await Promise.all([
    one('customers', { id: b.customer_id }),
    b.package_date_id ? one('packages', { 'dates.id': b.package_date_id }, { fields: ['id', 'dates'] }) : null,
    find('documents', { booking_id: id }, { sort: { id: 1 }, fields: ['id', 'original_name', 'mime', 'size', 'uploaded_by', 'created_at'] }),
    find('quotations', { booking_id: id }, { sort: { version: -1 } }),
    find('payments', { booking_id: id }, { sort: { paid_at: 1, id: 1 } }),
    find('status_history', { booking_id: id }, { sort: { id: -1 } }),
    find('notes', { booking_id: id }, { sort: { id: -1 } }),
  ]);
  const d = pkg?.dates.find(x => x.id === b.package_date_id);
  return {
    ...b, details: b.details || {}, type_label: TYPE_LABEL[b.type], status_label: STATUS_LABEL[b.status], customer, mail_ready: mailReady(),
    assigned_guide: b.guide_id ? await one('guides', { id: b.guide_id }, { fields: ['id', 'name', 'phone', 'email', 'languages'] }) : null,
    departure: d ? { id: d.id, package_id: pkg.id, start_date: d.start_date, capacity: d.capacity, status: d.status, seats_left: seatsLeft(d, await heldSeats([d.id], b.id)) } : null,
    items: [...(b.items || [])].sort(byKindThenSort), documents, quotations, payments,
    paid: round2(payments.reduce((n, p) => n + p.amount, 0)),
    history: history.map(h => ({ ...h, from_label: STATUS_LABEL[h.from_status] || '', to_label: STATUS_LABEL[h.to_status] })), notes,
  };
}

export async function vehicleList() {
  const [vehicles, rates] = await Promise.all([list('vehicles'), list('vehicle_rates')]);
  return vehicles.filter(v => v.active).sort((a, b) => a.sort - b.sort || a.id - b.id).map(v => ({ id: v.id, code: v.code, name: v.name, models: v.models, capacity_min: v.capacity_min, capacity_max: v.capacity_max, description: v.description, image_url: v.image_url,
    daily_rate: currentRate(rates.filter(r => r.vehicle_id === v.id))?.daily_rate ?? null })).filter(v => v.daily_rate !== null);
}
export { STATUSES, billableDays, isDate };
