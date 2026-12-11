// Central pricing engine. Every price a customer or administrator sees is produced here, on the server.
// Each line keeps the customer selling price (unit_price) and the supplier cost (unit_cost) separately;
// publicItems() strips the internal figures before anything is sent to a customer.
import { list, allSettings } from './db.mjs';
import { HttpError, bad, round2, addDays, daysBetween, todayStr } from './util.mjs';
import { activeGuides, chosenGuide, GUIDE_TYPES } from './guides.mjs';

export const UNIT_LABEL = { per_booking: 'per booking', per_person: 'per person', per_day: 'per day', per_person_per_day: 'per person per day', per_room_per_night: 'per room per night' };

/** Billable days for a hire: every calendar day from pick-up to drop-off counts, so the same day is 1 day. */
export function billableDays(startDate, endDate) {
  const d = daysBetween(startDate, endDate);
  if (d < 0) throw bad('The end date cannot be before the start date.', { endDate: 'Must be on or after the start date.' });
  return d + 1;
}

/** The rate that applies on one date: a dated rate beats the open-ended one, the latest start wins. */
export function pickRate(rates, dateStr) {
  return rates.filter(r => r.active && (!r.valid_from || r.valid_from <= dateStr) && (!r.valid_to || r.valid_to >= dateStr))
    .sort((a, b) => (!!b.valid_from - !!a.valid_from) || String(b.valid_from || '').localeCompare(String(a.valid_from || '')) || b.id - a.id)[0] || null;
}
/** The rate a customer is shown on a vehicle card: the one that applies today. */
export const currentRate = rates => pickRate(rates, todayStr());

export async function getVehicle(id) {
  const v = (await list('vehicles')).find(x => x.id === id && x.active);
  if (!v) throw bad('That vehicle is not available. Please choose another.', { vehicleId: 'Choose a vehicle.' });
  return v;
}

/** Total Vehicle Price = Daily Vehicle Rate × Number of Billable Days (priced day by day so dated rates apply correctly). */
export async function vehicleLines(vehicle, startDate, days) {
  const rates = (await list('vehicle_rates')).filter(r => r.vehicle_id === vehicle.id), lines = [];
  for (let i = 0; i < days; i++) {
    const r = pickRate(rates, addDays(startDate, i));
    if (!r) throw new HttpError(409, `No daily rate is set for ${vehicle.name}. Please contact us.`);
    const last = lines[lines.length - 1];
    if (last && last._rate === r.id) last.qty++;
    else lines.push({ _rate: r.id, kind: 'vehicle', description: vehicle.name, qty: 1, unit_price: r.daily_rate, unit_cost: r.daily_cost || 0 });
  }
  return lines.map(({ _rate, ...l }) => ({ ...l, description: `${l.description} with driver, ${l.qty} ${l.qty === 1 ? 'day' : 'days'}`, unit_label: 'per day' }));
}

function serviceQty(unit, { people, days, rooms, nights }) {
  return unit === 'per_person' ? people : unit === 'per_day' ? days : unit === 'per_person_per_day' ? people * days : unit === 'per_room_per_night' ? rooms * nights : 1;
}
async function addonLines(ids, type, ctx) {
  const lines = [], unpriced = [];
  if (!ids?.length) return { lines, unpriced };
  const found = new Map((await list('services')).filter(s => s.active && s.category === 'addon').map(s => [s.id, s]));
  for (const id of ids) {
    const s = found.get(id);
    if (!s || !(s.applies_to || []).includes(type)) throw bad('One of the selected extras is no longer available.', { addons: 'Please review the extras.' });
    if (s.price > 0) lines.push({ kind: 'addon', description: s.name, qty: serviceQty(s.unit, ctx), unit_price: s.price, unit_cost: s.cost, unit_label: UNIT_LABEL[s.unit] });
    else unpriced.push(s.name);
  }
  return { lines, unpriced };
}

export function totals(items) {
  let subtotal = 0, charges = 0, discount = 0, cost = 0;
  for (const it of items) {
    const amt = round2(it.qty * it.unit_price);
    if (it.kind === 'charge') charges += amt; else if (it.kind === 'discount') discount += Math.abs(amt); else subtotal += amt;
    cost += round2(it.qty * (it.unit_cost || 0));
  }
  subtotal = round2(subtotal); charges = round2(charges); discount = round2(discount); cost = round2(cost);
  const total = round2(Math.max(0, subtotal + charges - discount));
  return { subtotal, charges_total: charges, discount_total: discount, total, cost_total: cost, profit: round2(total - cost) };
}

/** Customer-safe view of line items: no supplier cost, no profit. */
export const publicItems = items => items.map(it => ({
  kind: it.kind, description: it.description, qty: it.qty, unit_price: it.unit_price, unit_label: it.unit_label || '',
  amount: round2((it.kind === 'discount' ? -1 : 1) * Math.abs(it.qty * it.unit_price)),
}));
export function publicQuote(q, currencyCode) {
  const t = totals(q.items);
  return { items: publicItems(q.items), subtotal: t.subtotal, charges_total: t.charges_total, discount_total: t.discount_total, total: t.total, currency: currencyCode, unpriced: q.unpriced || [], meta: q.meta || {} };
}

// ----- the three booking types -----

/** The guide arrangement that applies to a package, or null when no guide is offered.
 *  mode: optional (customer may add it), included (fee always added), in_price (guide comes with the package, no extra fee). */
export function guideFor(pkg, settings) {
  const g = settings.guide || {};
  if (!g.enabled) return null;
  const mode = !pkg.guide_mode || pkg.guide_mode === 'default' ? g.default_mode : pkg.guide_mode;
  if (!['optional', 'included', 'in_price'].includes(mode)) return null;
  const own = v => v !== null && v !== undefined && v !== '';
  return { mode, fee: mode === 'in_price' ? 0 : own(pkg.guide_fee) ? pkg.guide_fee : g.fee || 0, cost: mode === 'in_price' ? 0 : own(pkg.guide_cost) ? pkg.guide_cost : g.cost || 0,
    unit: g.unit || 'per_day', max_group: g.max_group || 0, languages: g.languages || [], description: g.description || '' };
}
/** The guide arrangement including the guide directory. With guides in the directory, a package whose guide is
 *  optional lets the customer choose one of them (choose). When the general guide service is switched off, the
 *  directory alone makes a guide available (directoryOnly). A package set to "no guide" never offers one. */
export function guideOffer(pkg, settings, directory = []) {
  const g = guideFor(pkg, settings), types = Object.keys(GUIDE_TYPES).filter(t => directory.some(x => x.types.includes(t)));
  const langs = base => [...new Set([...base, ...directory.flatMap(x => x.languages)])];
  if (g) return g.mode === 'optional' && directory.length ? { ...g, languages: langs(g.languages), choose: true, types } : { ...g, choose: false, types: [] };
  const s = settings.guide || {}, mode = !pkg.guide_mode || pkg.guide_mode === 'default' ? (s.enabled ? s.default_mode : 'optional') : pkg.guide_mode;
  if (!directory.length || mode !== 'optional') return null;
  return { mode: 'optional', fee: 0, cost: 0, unit: 'per_day', max_group: 0, languages: langs([]), description: s.description || '', choose: true, directoryOnly: true, types };
}
/** The seasonal price that applies to a trip starting on the given date, if the package has one. */
export const seasonFor = (pkg, startDate) => (pkg.seasons || []).find(s => s.from <= startDate && s.to >= startDate) || null;

export async function pricePackage({ pkg, adults, children, startDate, accommodationOptionId, transportOptionId, extraOptionIds = [], addons, guide = {} }) {
  const people = adults + children, items = [], meta = { days: pkg.days, nights: pkg.nights, people };
  // Base price: the season the trip starts in, otherwise the standard price.
  const season = startDate ? seasonFor(pkg, startDate) : null, rate = season || pkg, tag = season ? ` (${season.label})` : '';
  if (season) meta.season = season.label;
  items.push({ kind: 'package', description: `${pkg.title}, adult${tag}`, qty: adults, unit_price: rate.price_adult, unit_cost: rate.cost_adult || 0, unit_label: 'per adult' });
  if (children > 0) items.push({ kind: 'package', description: `${pkg.title}, child${tag}`, qty: children, unit_price: rate.price_child, unit_cost: rate.cost_child || 0, unit_label: 'per child' });
  const base = round2(adults * rate.price_adult + children * rate.price_child);
  if (people === 1 && (pkg.single_supplement > 0 || pkg.single_cost > 0)) items.push({ kind: 'package', description: 'Single traveller supplement', qty: 1, unit_price: pkg.single_supplement || 0, unit_cost: pkg.single_cost || 0, unit_label: 'per booking' });
  for (const [kind, id] of [['accommodation', accommodationOptionId], ['transport', transportOptionId]]) {
    const opts = (pkg.options || []).filter(o => o.kind === kind).sort((a, b) => a.sort - b.sort || a.id - b.id);
    if (!opts.length) continue;
    const o = id ? opts.find(x => x.id === id) : opts.find(x => x.is_default) || opts[0];
    if (!o) throw bad(`Please choose ${kind === 'accommodation' ? 'an accommodation' : 'a transport'} option.`, { [kind + 'OptionId']: 'Choose an option.' });
    meta[kind] = { id: o.id, label: o.label };
    if (o.price !== 0 || o.cost !== 0) items.push({ kind, description: `${kind === 'accommodation' ? 'Accommodation' : 'Transport'}: ${o.label}`, qty: serviceQty(o.price_mode, { people, days: pkg.days, rooms: 0, nights: pkg.nights }), unit_price: o.price, unit_cost: o.cost, unit_label: UNIT_LABEL[o.price_mode] });
  }
  // Optional extras belonging to this package: the customer may tick any number of them.
  const extras = (pkg.options || []).filter(o => o.kind === 'extra'), unpriced = [];
  meta.extras = [];
  for (const id of extraOptionIds) {
    const o = extras.find(x => x.id === id);
    if (!o) throw bad('One of the selected extras is no longer available.', { extraOptionIds: 'Please review the extras.' });
    meta.extras.push({ id: o.id, label: o.label });
    if (o.price > 0 || o.cost > 0) items.push({ kind: 'addon', description: `Extra: ${o.label}`, qty: serviceQty(o.price_mode, { people, days: pkg.days, rooms: 0, nights: pkg.nights }), unit_price: o.price, unit_cost: o.cost, unit_label: UNIT_LABEL[o.price_mode] });
    else unpriced.push(o.label);
  }
  // Tour guide: always there when the package includes one, otherwise only when the customer asks for it.
  const g = guideOffer(pkg, await allSettings(), await activeGuides());
  if (guide.language && !(g && g.languages.includes(guide.language))) throw bad('That guide language is not available for this package.', { guideLanguage: 'Choose another language.' });
  if (!g && guide.want) throw bad('A guide is not offered with this package.', { guide: 'Not available.' });
  // A guide the customer picked from the directory: that guide's own price replaces the general guide fee.
  const picked = g && g.choose && guide.want && guide.guideId
    ? await chosenGuide({ guideId: guide.guideId, type: guide.type, language: guide.language, from: startDate || null, to: startDate ? addDays(startDate, pkg.days - 1) : null, days: pkg.days, people }) : null;
  if (picked) {
    meta.guide = { language: picked.language, guides: 1, included: false, type: guide.type, guide_id: picked.guide.id, guide_name: picked.guide.name, total: picked.total };
    items.push(...picked.items);
    if (picked.unpriced) unpriced.push(picked.unpriced);
  } else if (g && g.directoryOnly && guide.want) throw bad('Please choose one of the available guides.', { guideId: 'Choose a guide.' });
  if (!picked && g && (g.mode !== 'optional' || guide.want)) {
    const guides = g.max_group > 0 ? Math.ceil(people / g.max_group) : 1, language = guide.language || g.languages[0] || '';
    meta.guide = { language, guides, included: g.mode !== 'optional', ...(guide.type in GUIDE_TYPES ? { type: guide.type } : {}) };
    if (g.mode !== 'in_price') {
      const qty = g.unit === 'per_day' ? pkg.days * guides : g.unit === 'per_person_per_day' ? people * pkg.days : guides;
      const label = `Tour guide${language ? ` (${language})` : ''}${guides > 1 ? `, ${guides} guides` : ''}`;
      if (g.fee > 0) meta.guide.total = round2(qty * g.fee);
      if (g.fee > 0 || g.cost > 0) items.push({ kind: 'addon', description: label, qty, unit_price: g.fee, unit_cost: g.cost, unit_label: g.unit === 'per_booking' ? 'per guide' : g.unit === 'per_day' ? 'per guide per day' : UNIT_LABEL[g.unit] });
      else unpriced.push(label);
    }
  }
  const a = await addonLines(addons, 'package', { people, days: pkg.days, rooms: Math.ceil(people / 2), nights: pkg.nights });
  // Group discount: the largest tier the group reaches, taken off the package price (not off options or extras).
  const tier = [...(pkg.group_discounts || [])].filter(g => people >= g.min_people).sort((x, y) => y.min_people - x.min_people)[0];
  const off = tier ? round2(base * tier.percent / 100) : 0;
  const discount = off > 0 ? [{ kind: 'discount', description: `Group discount: ${tier.percent}% for ${tier.min_people} or more travellers`, qty: 1, unit_price: off, unit_cost: 0, unit_label: '' }] : [];
  if (pkg.deposit_percent > 0) meta.deposit_percent = pkg.deposit_percent;
  return { items: [...items, ...a.lines, ...discount], unpriced: [...unpriced, ...a.unpriced], meta };
}

export async function priceVehicle({ vehicleId, startDate, endDate, passengers, addons }) {
  const v = await getVehicle(vehicleId), days = billableDays(startDate, endDate);
  if (days > 90) throw bad('Please contact us directly for hires longer than 90 days.', { endDate: 'Maximum 90 days.' });
  if (passengers > v.capacity_max) throw bad(`${v.name} carries up to ${v.capacity_max} passengers. Please choose a larger vehicle.`, { vehicleId: `Carries up to ${v.capacity_max} passengers.` });
  const a = await addonLines(addons, 'vehicle', { people: passengers, days, rooms: 0, nights: Math.max(0, days - 1) });
  return { items: [...await vehicleLines(v, startDate, days), ...a.lines], unpriced: a.unpriced, meta: { days, vehicle: { id: v.id, name: v.name, models: v.models } } };
}

/** What a custom tour offers for guides: the customer may choose one from the guide directory, or leave the
 *  choice to us. Null while the directory has no active guide. */
export function customGuideOffer(directory = []) {
  if (!directory.length) return null;
  return { languages: [...new Set(directory.flatMap(x => x.languages))], types: Object.keys(GUIDE_TYPES).filter(t => directory.some(x => x.types.includes(t))) };
}

export async function priceCustom({ startDate, endDate, adults, children, vehicleId, accommodation, activityIds, addons, guide = {} }) {
  const people = adults + children, days = billableDays(startDate, endDate), nights = days - 1;
  if (days > 90) throw bad('Please contact us directly for tours longer than 90 days.', { endDate: 'Maximum 90 days.' });
  const items = [], unpriced = [], meta = { days, nights, people };
  if (vehicleId) {
    const v = await getVehicle(vehicleId);
    meta.vehicle = { id: v.id, name: v.name, models: v.models };
    if (people > v.capacity_max) throw bad(`${v.name} carries up to ${v.capacity_max} passengers and you are ${people} travellers. Please choose a larger vehicle, or "Not sure yet" and we will recommend one.`, { vehicleId: `Carries up to ${v.capacity_max} passengers.` });
    items.push(...await vehicleLines(v, startDate, days));
  }
  const mode = accommodation?.mode || 'self';
  meta.accommodation = { mode };
  if (mode === 'arrange') {
    const rooms = accommodation.rooms || Math.max(1, Math.ceil(people / 2));
    meta.accommodation.rooms = rooms;
    if (accommodation.tierId) {
      const s = (await list('services')).find(x => x.id === accommodation.tierId && x.active && x.category === 'accommodation');
      if (!s) throw bad('That accommodation level is no longer available.', { tierId: 'Choose a level.' });
      meta.accommodation.tier = { id: s.id, name: s.name };
      if (s.price > 0 && nights > 0) items.push({ kind: 'accommodation', description: `Accommodation: ${s.name}, ${rooms} ${rooms === 1 ? 'room' : 'rooms'} × ${nights} ${nights === 1 ? 'night' : 'nights'}`, qty: serviceQty(s.unit, { people, days, rooms, nights }), unit_price: s.price, unit_cost: s.cost, unit_label: UNIT_LABEL[s.unit] });
      else if (nights > 0) unpriced.push(`Accommodation (${s.name})`);
    } else if (nights > 0) unpriced.push('Accommodation');
  }
  const activityNames = {};
  if (activityIds?.length) {
    const found = new Map((await list('activities')).filter(a => a.active).map(a => [a.id, a]));
    for (const id of activityIds) {
      const a = found.get(id);
      if (!a) throw bad('One of the selected activities is no longer available.', { activities: 'Please review the activities.' });
      activityNames[id] = a.name;
      if (a.price > 0) items.push({ kind: 'activity', description: a.name, qty: a.unit === 'per_person' ? people : 1, unit_price: a.price, unit_cost: a.cost, unit_label: UNIT_LABEL[a.unit] });
      else unpriced.push(a.name);
    }
  }
  // Travel guide, only when the customer asks for one. A guide chosen from the directory is priced with that guide's
  // own prices; with no preference the guide is left to our team and priced in the quotation.
  if (guide.want) {
    const offer = customGuideOffer(await activeGuides());
    if (!offer) throw bad('A travel guide is not offered at the moment.', { guide: 'Not available.' });
    if (guide.language && !offer.languages.includes(guide.language)) throw bad('That guide language is not available.', { guideLanguage: 'Choose another language.' });
    if (guide.type && !offer.types.includes(guide.type)) throw bad('That guide type is not available.', { guideType: 'Choose another guide type.' });
    const type = guide.type || offer.types[0];
    if (guide.guideId) {
      const picked = await chosenGuide({ guideId: guide.guideId, type, language: guide.language, from: startDate, to: endDate, days, people });
      meta.guide = { language: picked.language, guides: 1, included: false, type, guide_id: picked.guide.id, guide_name: picked.guide.name, total: picked.total };
      items.push(...picked.items);
      if (picked.unpriced) unpriced.push(picked.unpriced);
    } else {
      meta.guide = { language: guide.language || '', guides: 1, included: false, type };
      unpriced.push(`Travel guide (${[GUIDE_TYPES[type].toLowerCase(), guide.language].filter(Boolean).join(', ')})`);
    }
  }
  const ad = await addonLines(addons, 'custom', { people, days, rooms: meta.accommodation.rooms || Math.ceil(people / 2), nights });
  return { items: [...items, ...ad.lines], unpriced: [...unpriced, ...ad.unpriced], meta, activityNames };
}
