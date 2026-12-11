// First-run data. Everything here is ordinary database content afterwards: edit it in the admin panel, not here.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { find, one, count, insert, insertMany, nextIds, config, setSetting, allSettings } from './db.mjs';
import { hashPassword } from './auth.mjs';
import { nowIso, addDays, todayStr } from './util.mjs';

/** Reads the main website's destination catalogue (read-only). Returns [] when it is not reachable. */
let catCache = null;
export function readCatalogue() {
  const file = path.join(config.catalogueDir, 'data', 'destinations.js');
  if (!fs.existsSync(file)) return [];
  // The catalogue is a large file that only changes when the main website is rebuilt, so it is read once per version.
  const stamp = fs.statSync(file).mtimeMs;
  if (catCache?.stamp === stamp) return catCache.rows;
  const rows = loadCatalogue(file);
  catCache = { stamp, rows };
  return rows;
}
function loadCatalogue(file) {
  const sandbox = { window: {} };
  try { vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { timeout: 3000 }); } catch { return []; }
  const places = Array.isArray(sandbox.window.TSL_PLACES) ? sandbox.window.TSL_PLACES : [];
  const content = {};
  const dir = path.join(config.catalogueDir, 'data', 'content');
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
    try { const b = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); for (const [k, v] of Array.isArray(b) ? b : Object.entries(b)) content[k] = v; } catch { /* skip unreadable batch */ }
  }
  const imgDir = path.join(config.catalogueDir, 'img', 'places');
  return places.filter(p => p && p.slug && p.name).map(p => {
    const c = content[p.slug] || {}, f = p.images?.[0]?.file;
    return {
      slug: String(p.slug), name: String(p.name), category: p.cat || '', region: p.region || c.region || '', province: p.province || '', district: p.district || '',
      lat: typeof p.lat === 'number' ? p.lat : null, lon: typeof p.lon === 'number' ? p.lon : null,
      summary: c.intro || '', typical_duration: c.duration || '', best_time: c.best || '',
      activities: (c.activities || p.activities || []).slice(0, 12).map(String),
      image_url: f && fs.existsSync(path.join(imgDir, f + '.webp')) ? `media/catalogue/places/${f}.webp` : '',
    };
  });
}

/** Adds catalogue destinations that are not in the database yet. Never overwrites edits made in the admin panel. */
export async function syncCatalogue() {
  const places = readCatalogue(), have = new Set((await find('destinations', {}, { fields: ['slug'] })).map(d => d.slug));
  const missing = places.map((p, i) => ({ ...p, source: 'catalogue', active: 1, sort: i })).filter(p => !have.has(p.slug));
  await insertMany('destinations', missing);
  // A destination deleted earlier and added again by this sync is shown on the main website again.
  const removed = (await allSettings()).removed_destinations || [], still = removed.filter(slug => !missing.some(p => p.slug === slug));
  if (still.length !== removed.length) await setSetting('removed_destinations', still);
  return { found: places.length, added: missing.length };
}

const VEHICLES = [
  ['hatchback', 'Hatchback', 'Toyota Aqua / Suzuki Wagon R', 1, 2, 65],
  ['sedan', 'Sedan', 'Toyota Axio', 1, 2, 80],
  ['mini-van', 'Mini Van', 'Toyota Hiace Flat Roof', 4, 5, 100],
  ['van', 'Van', 'Toyota Hiace High Roof', 6, 8, 110],
];
const ACTIVITIES = [
  ['safari', 'Wildlife safari', ['safari', 'leopard', 'elephant', 'national park', 'wildlife', 'game drive']],
  ['surfing', 'Surfing', ['surf', 'surfing', 'surf lesson']],
  ['hiking', 'Hiking', ['hike', 'hiking', 'trek', 'trekking', 'climb']],
  ['culture', 'Cultural experiences', ['temple', 'heritage', 'ancient city', 'unesco', 'culture', 'cultural', 'fort']],
  ['beach', 'Beach activities', ['beach', 'sunbathing', 'swimming']],
  ['adventure', 'Adventure activities', ['zipline', 'ziplining', 'rafting', 'canyoning', 'abseiling', 'adventure']],
  ['water', 'Water activities', ['snorkel', 'snorkelling', 'snorkeling', 'diving', 'whale watching', 'dolphin', 'kayak', 'boat']],
  ['other', 'Other custom activities', []],
];
const STAYS = [
  ['stay-simple', 'Simple and local', 'Guesthouses and homestays'],
  ['stay-comfort', 'Comfortable', 'Good mid-range hotels'],
  ['stay-boutique', 'Boutique and luxury', 'Small design hotels and villas'],
];
const PACKAGES = [
  { slug: 'classic-sri-lanka', title: 'Classic Sri Lanka', tagline: 'Ancient cities, hill country, safari and the south coast in one week', mode: 'fixed',
    days: [['Arrive on the west coast', ['negombo'], 'Negombo'], ['Into the Cultural Triangle', ['dambulla-cave-temple', 'sigiriya'], 'Sigiriya'], ['Kandy and the sacred relic', ['temple-of-the-tooth', 'peradeniya-botanical-gardens'], 'Kandy'], ['Tea country', ['nuwara-eliya', 'pedro-tea-estate'], 'Nuwara Eliya'], ['Ella and the hill railway', ['nine-arch', 'little-adams-peak'], 'Ella'], ['Leopard country', ['yala'], 'Yala'], ['Galle Fort and departure', ['galle-fort'], '']] },
  { slug: 'cultural-triangle-explorer', title: 'Cultural Triangle Explorer', tagline: 'Five days among Sri Lanka\'s ancient capitals and rock fortresses', mode: 'flexible',
    days: [['The first capital', ['anuradhapura', 'ruwanwelisaya'], 'Anuradhapura'], ['Mihintale and on to Sigiriya', ['mihintale', 'aukana-buddha'], 'Sigiriya'], ['The Lion Rock', ['sigiriya', 'pidurangala'], 'Sigiriya'], ['Polonnaruwa and the elephant gathering', ['polonnaruwa', 'minneriya'], 'Sigiriya'], ['Cave temples and Kandy', ['dambulla-cave-temple', 'temple-of-the-tooth'], '']] },
  { slug: 'hill-country-tea-trails', title: 'Hill Country and Tea Trails', tagline: 'Kandy to Ella by way of tea estates, cloud forest and viewpoints', mode: 'flexible',
    days: [['Kandy', ['temple-of-the-tooth', 'peradeniya-botanical-gardens'], 'Kandy'], ['Up into tea country', ['damro-labookellie', 'nuwara-eliya'], 'Nuwara Eliya'], ['Horton Plains and World\'s End', ['horton-plains', 'worlds-end'], 'Nuwara Eliya'], ['Haputale and Lipton\'s Seat', ['haputale', 'liptons-seat'], 'Ella'], ['Ella on foot', ['ella-rock', 'nine-arch'], 'Ella'], ['Waterfalls on the way down', ['ravana-falls', 'diyaluma-falls'], '']] },
  { slug: 'south-coast-surf-wildlife', title: 'South Coast Surf and Wildlife', tagline: 'Fort towns, surf beaches, whales and an elephant safari', mode: 'fixed',
    days: [['Galle Fort', ['galle-fort', 'unawatuna'], 'Galle'], ['Weligama surf day', ['weligama'], 'Weligama'], ['Mirissa and the open ocean', ['mirissa'], 'Mirissa'], ['Hiriketiya bay', ['hiriketiya', 'dondra-head-lighthouse'], 'Hiriketiya'], ['Udawalawe elephants', ['udawalawe', 'elephant-transit-home'], 'Udawalawe'], ['Tangalle and departure', ['tangalle'], '']] },
  { slug: 'wildlife-safari-trail', title: 'Wildlife and Safari Trail', tagline: 'Four national parks, from the northern lakes to the southern coast', mode: 'flexible',
    days: [['Wilpattu\'s forest lakes', ['wilpattu'], 'Wilpattu'], ['The elephant corridor', ['minneriya', 'kaudulla'], 'Habarana'], ['South through the hills', ['temple-of-the-tooth'], 'Kandy'], ['Udawalawe', ['udawalawe', 'elephant-transit-home'], 'Udawalawe'], ['Yala', ['yala'], 'Yala'], ['Bundala wetlands and departure', ['bundala'], '']] },
];

export async function seed() {
  const t = nowIso();
  if (!await count('vehicles')) {
    const vehicles = await insertMany('vehicles', VEHICLES.map(([code, name, models, capacity_min, capacity_max], i) => ({ code, name, models, capacity_min, capacity_max, description: '', image_url: '', active: 1, sort: i })));
    await insertMany('vehicle_rates', vehicles.map((v, i) => ({ vehicle_id: v.id, label: 'Standard rate', daily_rate: VEHICLES[i][5], daily_cost: 0, valid_from: null, valid_to: null, active: 1 })));
  }
  if (!await count('activities')) await insertMany('activities', ACTIVITIES.map(([code, name, keywords], i) => ({ code, name, description: '', keywords, unit: 'per_person', price: 0, cost: 0, active: 1, sort: i })));
  if (!await count('services')) await insertMany('services', [
    ...STAYS.map(([code, name, description], i) => ({ code, name, description, category: 'accommodation', unit: 'per_room_per_night', price: 0, cost: 0, applies_to: ['custom'], active: 1, sort: i })),
    { code: 'airport-pickup', name: 'Airport pick-up on arrival', description: 'Meet and greet at Bandaranaike International Airport.', category: 'addon', unit: 'per_booking', price: 0, cost: 0, applies_to: ['package', 'custom', 'vehicle'], active: 1, sort: 10 },
    { code: 'child-seat', name: 'Child car seat', description: '', category: 'addon', unit: 'per_booking', price: 0, cost: 0, applies_to: ['package', 'custom', 'vehicle'], active: 1, sort: 11 },
  ]);

  if (!await count('destinations')) await syncCatalogue();
  if (!await count('packages')) await seedPackages(t);

  if (!await count('users')) {
    const email = (process.env.ADMIN_EMAIL || 'admin@travelsurflanka.local').toLowerCase();
    const generated = !process.env.ADMIN_PASSWORD, password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
    await insert('users', { email, name: 'Administrator', role: 'owner', password_hash: hashPassword(password), active: 1, created_at: t, last_login_at: null });
    console.log(`\n  Travel admin account created\n    email:    ${email}\n    password: ${generated ? password + '   (generated; shown once, change it in Settings > Team)' : '(from ADMIN_PASSWORD)'}\n`);
  }
}

// Five starter packages assembled from the destination catalogue. Wording comes from catalogue entries;
// prices are starting values for the administrator to review.
async function seedPackages(t) {
  const slugs = [...new Set(PACKAGES.flatMap(p => p.days.flatMap(d => d[1])))];
  const bySlug = new Map((await find('destinations', { slug: { $in: slugs } })).map(d => [d.slug, d])), dest = slug => bySlug.get(slug);
  const vehicles = await find('vehicles', {}, { sort: { sort: 1 } }), rates = await find('vehicle_rates', {});
  const rate = v => rates.find(r => r.vehicle_id === v.id)?.daily_rate;
  const sedan = rate(vehicles.find(v => v.code === 'sedan') || {}) ?? 80;
  const others = vehicles.filter(v => ['mini-van', 'van'].includes(v.code)).map(v => ({ ...v, daily_rate: rate(v) ?? sedan }));
  const docs = [];
  for (const [pi, p] of PACKAGES.entries()) {
    const nDays = p.days.length, nights = nDays - 1, names = [], acts = [];
    let cover = '';
    const itinerary = p.days.map(([title, ds0, overnight], i) => {
      const ds = ds0.map(dest).filter(Boolean);
      ds.forEach(d => { if (!names.includes(d.name)) names.push(d.name); d.activities.forEach(a => { if (!acts.includes(a)) acts.push(a); }); if (!cover && i > 0 && d.image_url) cover = d.image_url; });
      return { day_no: i + 1, title, description: ds.map(d => d.summary || `${d.name}: ${d.activities.slice(0, 4).join(', ').toLowerCase()}.`).join(' '), destination_id: ds[0]?.id ?? null, overnight, meals: '' };
    });
    if (!names.length) continue; // catalogue not reachable: leave packages for the administrator to create
    cover ||= p.days.flatMap(d => d[1]).map(dest).find(d => d?.image_url)?.image_url || '';
    const options = [
      ...[['Simple and local', 'Guesthouses and homestays', 0, 1], ['Comfortable', 'Good mid-range hotels', nights * 35, 0], ['Boutique and luxury', 'Small design hotels and villas', nights * 110, 0]]
        .map(([label, description, price, is_default], i) => ({ kind: 'accommodation', label, description, price_mode: 'per_person', price, cost: 0, is_default, sort: i })),
      { kind: 'transport', label: 'Private car', description: 'Sedan with driver, up to 2 travellers', price_mode: 'per_booking', price: 0, cost: 0, is_default: 1, sort: 0 },
      ...others.map((v, i) => ({ kind: 'transport', label: `Private ${v.name.toLowerCase()}`, description: `${v.models} with driver, up to ${v.capacity_max} travellers`, price_mode: 'per_booking', price: Math.max(0, v.daily_rate - sedan) * nDays, cost: 0, is_default: 0, sort: i + 1 })),
    ];
    const dates = [];
    if (p.mode === 'fixed') {
      let d = addDays(todayStr(), 21);
      while (new Date(d + 'T00:00:00Z').getUTCDay() !== 6) d = addDays(d, 1);
      for (let i = 0; i < 10; i++) dates.push({ start_date: addDays(d, i * 14 + pi * 7), capacity: 12, status: 'open' });
    }
    docs.push({ slug: p.slug, title: p.title, tagline: p.tagline, summary: `${nDays} days through ${names.slice(0, 4).join(', ')}${names.length > 4 ? ' and more' : ''}.`, cover_image: cover, days: nDays, nights,
      destinations: names, activities: acts.slice(0, 8),
      transport_info: 'Private air-conditioned vehicle with driver for the whole route. Choose the vehicle size when you book.',
      accommodation_info: 'Twin or double rooms on a bed and breakfast basis. Choose your accommodation level when you book.',
      inclusions: ['Private air-conditioned vehicle with driver', `${nights} nights' accommodation at your chosen level`, 'Daily breakfast', 'Fuel, parking, highway tolls and road taxes', 'Driver\'s accommodation and meals'],
      exclusions: ['International flights and visa', 'Attraction and national park entrance fees', 'Lunches and dinners', 'Activity costs such as safari jeeps and surf lessons', 'Personal expenses and tips'],
      price_adult: nights * 110, price_child: nights * 55, cost_adult: 0, cost_child: 0, date_mode: p.mode, lead_days: 3, max_travellers: 8, status: 'published', sort: pi, created_at: t, updated_at: t,
      itinerary, options, dates });
  }
  // The parts of a package (days, options, departures) live inside the package document and keep their own ids.
  for (const [name, key] of [['package_itinerary', 'itinerary'], ['package_options', 'options'], ['package_dates', 'dates']]) {
    const rows = docs.flatMap(d => d[key]);
    if (rows.length) { const first = await nextIds(name, rows.length); rows.forEach((r, i) => { r.id = first + i; }); }
  }
  await insertMany('packages', docs);
}
export { setSetting };
