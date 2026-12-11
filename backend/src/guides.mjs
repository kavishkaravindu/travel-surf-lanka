// Travel guides: the directory of guides, what each one costs, when each one is free, and who is assigned to a booking.
// A booking keeps the customer's guide request in details.guide and the guide actually assigned in guide_id.
// Guides are busy on the dates of every booking they are assigned to (unless it is cancelled) and on the dates an
// administrator marked as unavailable.
import { find, one, list, update, insert, tx, HOLDING } from './db.mjs';
import { HttpError, bad, str, int, num, date, email, oneOf, strList, round2, nowIso, addDays } from './util.mjs';

export const GUIDE_TYPES = { private: 'Private guide', group: 'Group guide' };
export const PRICE_METHODS = { per_day: 'per day', per_trip: 'per trip', per_person: 'per person' };
const overlaps = (aFrom, aTo, bFrom, bTo) => aFrom <= bTo && bFrom <= aTo;

/** Active guides, from a short-lived copy kept in memory (customers ask for it on every price). */
export const activeGuides = async () => (await list('guides')).filter(g => g.active);

/** Validates a guide sent from the admin panel. */
export function readGuide(b) {
  const types = strList(b, 'types', { maxItems: 2, max: 10 }).filter(t => t in GUIDE_TYPES);
  if (!types.length) throw bad('Choose at least one guide type.', { types: 'Private, group or both.' });
  const languages = [...new Set(strList(b, 'languages', { maxItems: 20, max: 40 }))];
  if (!languages.length) throw bad('Add at least one language the guide speaks.', { languages: 'At least one language.' });
  const p = b.pricing || {}, rates = t => Object.fromEntries(Object.keys(PRICE_METHODS).map(m => [m, round2(num(p[t] || {}, m, { min: 0, max: 100000, def: 0, label: `${GUIDE_TYPES[t]} price ${PRICE_METHODS[m]}` }))]));
  const extras = (Array.isArray(p.extras) ? p.extras : []).slice(0, 12).map(x => ({ label: str(x, 'label', { min: 1, max: 80, label: 'Charge name' }), amount: round2(num(x, 'amount', { min: 0, max: 100000, label: 'Charge amount' })) }));
  return {
    name: str(b, 'name', { min: 1, max: 120, label: 'Guide name' }), photo_url: str(b, 'photo_url', { max: 400, label: 'Photo' }),
    phone: str(b, 'phone', { max: 40, label: 'Contact number' }), email: b.email ? email(b, 'email') : '',
    description: str(b, 'description', { max: 1500, label: 'Description' }), experience: str(b, 'experience', { max: 300, label: 'Experience' }),
    languages, types, active: b.active ? 1 : 0,
    pricing: { method: oneOf(p, 'method', Object.keys(PRICE_METHODS), { def: 'per_day', label: 'Pricing method' }), private: rates('private'), group: rates('group'), extras },
    // Share of the guide's selling price that is paid to the guide. Internal: never shown to customers.
    pay_percent: num(b, 'pay_percent', { min: 0, max: 100, def: 100, label: 'Guide earning share' }),
  };
}
export function readUnavailable(b) {
  const from = date(b, 'from', { label: 'From' }), to = date(b, 'to', { label: 'To' });
  if (to < from) throw bad('The last day cannot be before the first day.', { to: 'On or after the first day.' });
  return { from, to, note: str(b, 'note', { max: 160, label: 'Note' }) };
}

/** Why a guide cannot take a trip on these dates, or null when the guide is free. */
export async function guideBusy(guide, from, to, exceptBookingId = 0) {
  const off = (guide.unavailable || []).find(u => overlaps(u.from, u.to, from, to));
  if (off) return `${guide.name} is marked unavailable from ${off.from} to ${off.to}.`;
  const other = await one('bookings', { guide_id: guide.id, status: { $ne: 'cancelled' }, id: { $ne: exceptBookingId }, start_date: { $lte: to }, end_date: { $gte: from } }, { fields: ['reference', 'start_date', 'end_date'] });
  return other ? `${guide.name} is already assigned to ${other.reference} (${other.start_date} to ${other.end_date}).` : null;
}

/** Selling price of one guide for one trip. The same code prices the customer's estimate and the admin's suggestions. */
export function guidePrice(guide, type, { days, people }) {
  const method = guide.pricing?.method || 'per_day', rate = Number(guide.pricing?.[type]?.[method]) || 0;
  const qty = method === 'per_day' ? days : method === 'per_person' ? people : 1;
  const lines = [];
  if (rate > 0) lines.push({ description: `Travel guide: ${guide.name} (${GUIDE_TYPES[type]})`, qty, unit_price: rate, unit_label: PRICE_METHODS[method] });
  for (const x of guide.pricing?.extras || []) if (x.amount > 0) lines.push({ description: `Guide charge: ${x.label}`, qty: 1, unit_price: x.amount, unit_label: 'per trip' });
  return { method, rate, lines, total: round2(lines.reduce((a, l) => a + l.qty * l.unit_price, 0)) };
}

/** What customers may see of a guide: no contact details, no earning share. */
export const publicGuide = (g, type, trip) => {
  const p = guidePrice(g, type, trip);
  return { id: g.id, name: g.name, photo_url: g.photo_url || '', description: g.description || '', experience: g.experience || '', languages: g.languages, types: g.types,
    price: { method: p.method, rate: p.rate, unit: PRICE_METHODS[p.method], total: p.total, extras: (g.pricing?.extras || []).filter(x => x.amount > 0).map(x => ({ label: x.label, amount: x.amount })) } };
};

/** Guides a customer can pick for a trip: active, right type and language, and free on the dates when they are known. */
export async function availableGuides({ type, language, from, to, days, people }) {
  const out = [];
  for (const g of await activeGuides()) {
    if (!g.types.includes(type) || (language && !g.languages.includes(language))) continue;
    if (from && await guideBusy(g, from, to)) continue;
    out.push(publicGuide(g, type, { days, people }));
  }
  return out.sort((a, b) => a.price.total - b.price.total || a.name.localeCompare(b.name));
}

/** The guide a customer chose, checked again on the server and priced. Throws when the choice is no longer possible. */
export async function chosenGuide({ guideId, type, language, from, to, days, people }) {
  const g = (await activeGuides()).find(x => x.id === guideId);
  if (!g) throw bad('That guide is no longer available. Please choose another guide.', { guideId: 'Choose another guide.' });
  if (!(type in GUIDE_TYPES)) throw bad('Choose a private guide or a group guide.', { guideType: 'Choose a guide type.' });
  if (!g.types.includes(type)) throw bad(`${g.name} is not offered as a ${GUIDE_TYPES[type].toLowerCase()}.`, { guideType: 'Choose the other guide type.' });
  const lang = language || g.languages[0];
  if (!g.languages.includes(lang)) throw bad(`${g.name} does not guide in ${lang}.`, { guideLanguage: 'Choose another language or guide.' });
  if (from && await guideBusy(g, from, to)) throw new HttpError(409, `${g.name} is not available on these dates. Please choose another guide.`, { guideId: 'Not available on these dates.' });
  const p = guidePrice(g, type, { days, people }), share = (g.pay_percent ?? 100) / 100;
  return { guide: g, language: lang, total: p.total, unpriced: p.total > 0 ? null : `Travel guide: ${g.name}`,
    items: p.lines.map(l => ({ kind: 'addon', ...l, unit_cost: round2(l.unit_price * share) })) };
}

/** Assigns a guide to a booking, or removes the assignment with guideId null. Refuses a double booking. */
export function assignGuide(bookingId, guideId, actor) {
  return tx(async () => {
    const b = await one('bookings', { id: bookingId });
    if (!b) throw new HttpError(404, 'Booking not found.');
    if ((b.guide_id ?? null) === guideId) return b;
    let note = 'Guide assignment removed.';
    if (guideId !== null) {
      const g = await one('guides', { id: guideId });
      if (!g) throw new HttpError(404, 'Guide not found.');
      if (!g.active) throw bad(`${g.name} is not active. Activate the guide first.`);
      if (b.status === 'cancelled') throw bad('This booking is cancelled, so it does not need a guide.');
      // Touching the guide makes two assignments made at the same moment collide, so the second one sees the first.
      await update('guides', { id: g.id }, { assigned_rev: (g.assigned_rev || 0) + 1 });
      const busy = await guideBusy(g, b.start_date, b.end_date, b.id);
      if (busy) throw new HttpError(409, busy);
      note = `Guide assigned: ${g.name}.`;
    }
    await update('bookings', { id: bookingId }, { guide_id: guideId, updated_at: nowIso() });
    await insert('notes', { booking_id: bookingId, body: note, author: actor, from_customer: 0, created_at: nowIso() });
    return { ...b, guide_id: guideId };
  });
}

/** When a booking is confirmed, the guide the customer asked for is assigned automatically if still free. */
export async function autoAssign(b) {
  const want = b.details?.guide?.guide_id;
  if (!want || b.guide_id) return;
  const g = await one('guides', { id: want });
  if (!g || !g.active || await guideBusy(g, b.start_date, b.end_date, b.id)) return;
  await update('guides', { id: g.id }, { assigned_rev: (g.assigned_rev || 0) + 1 });
  await update('bookings', { id: b.id }, { guide_id: g.id });
  await insert('notes', { booking_id: b.id, body: `Guide assigned automatically on confirmation: ${g.name} (the guide the customer chose).`, author: 'system', from_customer: 0, created_at: nowIso() });
}

/** Bookings that asked for a guide, with their assignment and the guides that could take them. */
export async function assignments({ scope = 'open', today }) {
  const m = { 'details.guide': { $exists: true }, ...(scope === 'open' ? { status: { $ne: 'cancelled' }, end_date: { $gte: today } } : {}) };
  const [bookings, guides] = await Promise.all([find('bookings', m, { sort: { start_date: 1, id: 1 }, limit: 500, fields: ['id', 'reference', 'type', 'status', 'start_date', 'end_date', 'adults', 'children', 'details', 'customer_id', 'guide_id'] }), find('guides', {}, { sort: { name: 1 } })]);
  const customers = new Map((await find('customers', { id: { $in: [...new Set(bookings.map(b => b.customer_id))] } }, { fields: ['id', 'name'] })).map(c => [c.id, c.name]));
  const byId = new Map(guides.map(g => [g.id, g])), rows = [];
  for (const b of bookings) {
    const want = b.details.guide, assigned = byId.get(b.guide_id) || null, type = want.type || 'private', free = [];
    if (b.status !== 'cancelled') for (const g of guides) {
      if (!g.active || g.id === b.guide_id || await guideBusy(g, b.start_date, b.end_date, b.id)) continue;
      const lang = !want.language || g.languages.includes(want.language), kind = g.types.includes(type);
      free.push({ id: g.id, name: g.name, match: lang && kind, requested: g.id === want.guide_id, languages: g.languages, types: g.types });
    }
    free.sort((x, y) => y.requested - x.requested || y.match - x.match || x.name.localeCompare(y.name));
    rows.push({ id: b.id, reference: b.reference, status: b.status, start_date: b.start_date, end_date: b.end_date, travellers: b.adults + b.children, customer_name: customers.get(b.customer_id) || '',
      title: b.details.package?.title || (b.type === 'custom' ? 'Custom tour' : 'Vehicle hire'), language: want.language || '', type: want.type || '', guides: want.guides || 1, included: !!want.included, total: want.total ?? null,
      requested: want.guide_id ? { id: want.guide_id, name: want.guide_name || byId.get(want.guide_id)?.name || '' } : null,
      assigned: assigned && { id: assigned.id, name: assigned.name }, free,
      state: b.status === 'cancelled' ? 'cancelled' : assigned ? 'assigned' : want.guide_id && !free.some(f => f.requested) ? 'requested_busy' : 'unassigned' });
  }
  return rows;
}

/** Guide bookings, revenue and earnings between two dates (by trip start date). Confirmed bookings count as revenue. */
export async function guideReport({ from, to }) {
  const [bookings, guides] = await Promise.all([
    find('bookings', { 'details.guide': { $exists: true }, status: { $ne: 'cancelled' }, start_date: { $gte: from, $lte: to } }, { sort: { start_date: -1 }, limit: 5000, fields: ['id', 'reference', 'status', 'start_date', 'end_date', 'details', 'customer_id', 'guide_id'] }),
    find('guides', {}, { sort: { name: 1 } })]);
  const customers = new Map((await find('customers', { id: { $in: [...new Set(bookings.map(b => b.customer_id))] } }, { fields: ['id', 'name'] })).map(c => [c.id, c.name]));
  const per = new Map(guides.map(g => [g.id, { id: g.id, name: g.name, active: g.active, pay_percent: g.pay_percent ?? 100, bookings: 0, days: 0, revenue: 0, earnings: 0, pending: 0, history: [] }]));
  const out = { from, to, bookings: bookings.length, confirmed: 0, unassigned: 0, revenue: 0, pending_revenue: 0, earnings: 0, guides: [] };
  for (const b of bookings) {
    const amount = Number(b.details.guide.total) || 0, held = HOLDING.includes(b.status), g = per.get(b.guide_id);
    if (held) { out.confirmed++; out.revenue += amount; } else out.pending_revenue += amount;
    if (!g) { out.unassigned++; continue; }
    const days = Math.round((new Date(b.end_date) - new Date(b.start_date)) / 86400000) + 1, earn = round2(amount * g.pay_percent / 100);
    g.bookings++; g.history.push({ id: b.id, reference: b.reference, status: b.status, start_date: b.start_date, end_date: b.end_date, customer_name: customers.get(b.customer_id) || '', title: b.details.package?.title || 'Tour', amount, earnings: earn, confirmed: held });
    if (held) { g.days += days; g.revenue += amount; g.earnings += earn; out.earnings += earn; } else g.pending += amount;
  }
  for (const k of ['revenue', 'pending_revenue', 'earnings']) out[k] = round2(out[k]);
  out.guides = [...per.values()].map(g => ({ ...g, revenue: round2(g.revenue), earnings: round2(g.earnings), pending: round2(g.pending) })).sort((a, b) => b.revenue - a.revenue || b.bookings - a.bookings || a.name.localeCompare(b.name));
  return out;
}

/** Month view for the availability calendar: each guide's blocked dates and assigned bookings that touch the range. */
export async function guideCalendar({ from, to }) {
  const [guides, bookings] = await Promise.all([find('guides', {}, { sort: { active: -1, name: 1 } }),
    find('bookings', { guide_id: { $ne: null, $exists: true }, status: { $ne: 'cancelled' }, start_date: { $lte: to }, end_date: { $gte: from } }, { fields: ['id', 'reference', 'status', 'start_date', 'end_date', 'guide_id', 'details'] })]);
  return { from, to, guides: guides.map(g => ({ id: g.id, name: g.name, active: g.active, languages: g.languages,
    unavailable: (g.unavailable || []).filter(u => overlaps(u.from, u.to, from, to)),
    bookings: bookings.filter(b => b.guide_id === g.id).map(b => ({ id: b.id, reference: b.reference, status: b.status, start_date: b.start_date, end_date: b.end_date, title: b.details?.package?.title || 'Tour' })) })) };
}
export { addDays };
