// Backend tests: pricing, booking rules, availability, uploads, permissions. Run with: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsl-test-'));
// The tests run against a throwaway database on the configured cluster (MONGODB_URI in .env); it is dropped at the end.
Object.assign(process.env, { MONGODB_DB: 'tsl_test_' + Date.now().toString(36), STORAGE_DIR: path.join(tmp, 'storage'), ADMIN_EMAIL: 'owner@test.local', ADMIN_PASSWORD: 'owner-password-1', DISABLE_RATE_LIMITS: '1', SITE_DATA_FILE: path.join(tmp, 'site.js') });
const dbm = await import('../src/db.mjs'), { openDb, closeDb, find, one, count, insert, update, remove } = dbm;
const { seed } = await import('../src/seed.mjs');
const { createApp } = await import('../server.mjs');
const { billableDays, totals } = await import('../src/pricing.mjs');
const { analyzeText } = await import('../src/analyze.mjs');

let server, base, cookie = '';
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const addDay = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const key = () => 'k' + Math.random().toString(36).slice(2).padEnd(20, 'x') + Date.now();
async function call(method, url, body, headers = {}) {
  const res = await fetch(base + url, { method, headers: { ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}
const pub = (m, u, b, h) => call(m, '/api/' + u, b, h);
const adm = (m, u, b, c = cookie) => call(m, '/api/admin/' + u, b, { Cookie: c, 'X-Requested-With': 'tsl-admin' });
const customer = { name: 'Test Traveller', email: 'traveller@test.local', phone: '', country: '' };
const vehicleBody = (o = {}) => ({ type: 'vehicle', vehicleId: 1, pickupDate: day(10), dropoffDate: day(12), pickupTime: '09:00', dropoffTime: '18:00', pickupLocation: 'Airport', dropoffLocation: 'Galle', passengers: 2, customer, idempotencyKey: key(), ...o });
async function login(email, password) { const r = await call('POST', '/api/admin/login', { email, password }); return { r, cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; }

before(async () => {
  await openDb(); await seed();
  await new Promise(ok => { server = createApp().listen(0, ok); });
  base = 'http://127.0.0.1:' + server.address().port;
  cookie = (await login('owner@test.local', 'owner-password-1')).cookie;
});
after(async () => { server.close(); server.closeAllConnections(); await dbm.db.dropDatabase(); await closeDb(); fs.rmSync(tmp, { recursive: true, force: true }); });
const bookingId = async reference => (await one('bookings', { reference })).id;

test('billable days count every calendar day', () => {
  assert.equal(billableDays('2027-01-01', '2027-01-01'), 1);
  assert.equal(billableDays('2027-01-01', '2027-01-03'), 3);
  assert.equal(billableDays('2027-02-27', '2027-03-05'), 7);
  assert.throws(() => billableDays('2027-01-03', '2027-01-01'));
});

test('vehicle price = daily rate x billable days (the published examples)', async () => {
  const expected = { hatchback: [195, 325, 455], sedan: [240, 400, 560], 'mini-van': [300, 500, 700], van: [330, 550, 770] };
  for (const [code, sums] of Object.entries(expected)) {
    const v = await one('vehicles', { code });
    for (const [i, n] of [3, 5, 7].entries()) {
      const r = await pub('POST', 'quote', { type: 'vehicle', vehicleId: v.id, pickupDate: day(20), dropoffDate: day(20 + n - 1), passengers: Math.min(2, v.capacity_max) });
      assert.equal(r.status, 200, r.text); assert.equal(r.json.total, sums[i], `${code} ${n} days`); assert.equal(r.json.meta.days, n);
    }
  }
});

test('seeded vehicles match the brief', async () => {
  const rates = await find('vehicle_rates');
  assert.deepEqual((await find('vehicles', {}, { sort: { sort: 1 } })).map(v => [v.name, v.models, v.capacity_min, v.capacity_max, rates.find(r => r.vehicle_id === v.id).daily_rate]), [
    ['Hatchback', 'Toyota Aqua / Suzuki Wagon R', 1, 2, 65], ['Sedan', 'Toyota Axio', 1, 2, 80], ['Mini Van', 'Toyota Hiace Flat Roof', 4, 5, 100], ['Van', 'Toyota Hiace High Roof', 6, 8, 110]]);
});

test('dated vehicle rates are applied day by day', async () => {
  const { id } = await insert('vehicle_rates', { vehicle_id: 2, label: 'Peak', daily_rate: 100, daily_cost: 0, valid_from: day(41), valid_to: day(42), active: 1 });
  const r = await pub('POST', 'quote', { type: 'vehicle', vehicleId: 2, pickupDate: day(40), dropoffDate: day(43), passengers: 2 });
  assert.equal(r.json.total, 80 + 100 + 100 + 80);
  await remove('vehicle_rates', { id });
});

test('quote totals keep selling price, charges, discount, cost and profit apart', () => {
  const t = totals([{ kind: 'vehicle', qty: 3, unit_price: 80, unit_cost: 50 }, { kind: 'charge', qty: 1, unit_price: 20, unit_cost: 5 }, { kind: 'discount', qty: 1, unit_price: 10, unit_cost: 0 }]);
  assert.deepEqual(t, { subtotal: 240, charges_total: 20, discount_total: 10, total: 250, cost_total: 155, profit: 95 });
});

test('customers never receive supplier costs or profit', async () => {
  await update('vehicle_rates', { vehicle_id: 1 }, { daily_cost: 40 });
  const q = await pub('POST', 'quote', vehicleBody());
  const b = await pub('POST', 'bookings', vehicleBody());
  const l = await pub('POST', 'bookings/lookup', { reference: b.json.reference, email: customer.email });
  for (const r of [q, b, l, await pub('GET', 'vehicles'), await pub('GET', 'packages'), await pub('GET', 'services'), await pub('GET', 'activities')]) {
    assert.ok(r.status < 300, r.text); assert.doesNotMatch(r.text.slice(0, 200000), /"(unit_cost|cost_total|cost_adult|cost_child|daily_cost|cost|profit|internal_note)"\s*:/i, 'internal figure leaked');
  }
  const a = await adm('GET', 'bookings?q=' + b.json.reference);
  const full = await adm('GET', 'bookings/' + a.json.rows[0].id);
  assert.equal(full.json.quotations[0].cost_total, 120); assert.equal(full.json.quotations[0].profit, 195 - 120);
});

test('vehicle booking validation', async () => {
  assert.equal((await pub('POST', 'bookings', vehicleBody({ passengers: 3 }))).status, 400, 'over capacity');
  assert.equal((await pub('POST', 'bookings', vehicleBody({ dropoffDate: day(9) }))).status, 400, 'drop-off before pick-up');
  assert.equal((await pub('POST', 'bookings', vehicleBody({ pickupDate: day(-1) }))).status, 400, 'past date');
  assert.equal((await pub('POST', 'bookings', vehicleBody({ pickupLocation: '' }))).status, 400, 'no location');
  assert.equal((await pub('POST', 'bookings', vehicleBody({ customer: { ...customer, email: 'nope' } }))).status, 400, 'bad email');
  assert.equal((await pub('POST', 'bookings', vehicleBody({ vehicleId: 999 }))).status, 400, 'unknown vehicle');
  assert.equal((await pub('POST', 'bookings', vehicleBody({ pickupTime: '25:00' }))).status, 400, 'bad time');
});

test('duplicate submissions return the same booking', async () => {
  const body = vehicleBody(), n = await count('bookings');
  const [a, b] = await Promise.all([pub('POST', 'bookings', body), pub('POST', 'bookings', body)]);
  const c = await pub('POST', 'bookings', body);
  assert.equal(a.json.reference, b.json.reference); assert.equal(a.json.reference, c.json.reference); assert.equal(c.status, 200); assert.equal(c.json.duplicate, true);
  assert.equal(await count('bookings'), n + 1);
});

test('package pricing, options and children', async () => {
  const p = await one('packages', { slug: 'cultural-triangle-explorer' });
  const opts = p.options, comfy = opts.find(o => o.label === 'Comfortable'), van = opts.find(o => o.label === 'Private van');
  const r = await pub('POST', 'quote', { type: 'package', packageId: p.id, startDate: day(30), adults: 2, children: 1, accommodationOptionId: comfy.id, transportOptionId: van.id });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.total, 2 * p.price_adult + p.price_child + 3 * comfy.price + van.price);
  assert.equal(r.json.end_date, day(30 + p.days - 1));
  assert.equal((await pub('POST', 'quote', { type: 'package', packageId: p.id, startDate: day(1), adults: 2 })).status, 400, 'inside lead time');
  assert.equal((await pub('POST', 'quote', { type: 'package', packageId: p.id, startDate: day(30), adults: 9 })).status, 400, 'over max travellers');
  assert.equal((await pub('POST', 'quote', { type: 'package', packageId: p.id, startDate: day(30), adults: 2, accommodationOptionId: 99999 })).status, 400, 'foreign option');
});

test('fixed departures: seats are held only by confirmed bookings and cannot be oversold', async () => {
  const p = await one('packages', { slug: 'classic-sri-lanka' }), d = [...p.dates].sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  await dbm.db.collection('packages').updateOne({ 'dates.id': d.id }, { $set: { 'dates.$.capacity': 5 } });
  const mk = adults => pub('POST', 'bookings', { type: 'package', packageId: p.id, dateId: d.id, adults, children: 0, customer, idempotencyKey: key() });
  const a = await mk(3), b = await mk(3);
  assert.equal(a.status, 201, a.text); assert.equal(b.status, 201, 'requests do not hold seats');
  const ids = (await find('bookings', { package_date_id: d.id }, { sort: { id: 1 } })).map(x => x.id);
  assert.equal((await adm('POST', `bookings/${ids[0]}/status`, { status: 'confirmed' })).status, 200);
  const over = await adm('POST', `bookings/${ids[1]}/status`, { status: 'confirmed' });
  assert.equal(over.status, 409, 'second confirmation would oversell'); assert.match(over.json.error, /only 2 of 5/);
  assert.equal((await mk(3)).status, 409, 'new request larger than remaining seats');
  assert.equal((await pub('GET', 'packages/classic-sri-lanka')).json.dates.find(x => x.id === d.id).seats_left, 2);
  await adm('POST', `bookings/${ids[0]}/status`, { status: 'cancelled' });
  assert.equal((await adm('POST', `bookings/${ids[1]}/status`, { status: 'confirmed' })).status, 200, 'cancelling frees the seats');
});

test('unpublished packages are hidden and cannot be booked', async () => {
  const p = await one('packages', { slug: 'wildlife-safari-trail' });
  assert.equal((await adm('POST', `packages/${p.id}/status`, { status: 'draft' })).status, 200);
  assert.equal((await pub('GET', 'packages')).json.some(x => x.id === p.id), false);
  assert.equal((await pub('GET', 'packages/wildlife-safari-trail')).status, 404);
  assert.equal((await pub('POST', 'quote', { type: 'package', packageId: p.id, startDate: day(30), adults: 2 })).status, 404);
  assert.equal((await adm('POST', `packages/${p.id}/status`, { status: 'published' })).status, 200);
});

test('custom tour: optional details may be missing; estimate covers what is priced', async () => {
  const min = await pub('POST', 'bookings', { type: 'custom', startDate: day(15), endDate: day(19), adults: 2, customer, idempotencyKey: key() });
  assert.equal(min.status, 201, min.text); assert.equal(min.json.estimate_total, 0); assert.match(min.json.reference, /^TSL-C-/);
  const d = await find('destinations', { slug: { $in: ['yala', 'udawalawe'] } }), act = await one('activities', { code: 'safari' }), tier = await one('services', { code: 'stay-comfort' });
  const full = await pub('POST', 'bookings', { type: 'custom', startDate: day(15), endDate: day(19), adults: 4, children: 1, vehicleId: 3, activities: [act.id], accommodation: { mode: 'arrange', tierId: tier.id, rooms: 3 },
    destinations: [{ id: d[0].id, nights: 2, notes: 'x' }, { id: d[1].id, nights: 2 }], startLocation: 'Colombo', customer, idempotencyKey: key() });
  assert.equal(full.status, 201, full.text); assert.equal(full.json.estimate_total, 500); assert.equal(full.json.items.length, 3);
  assert.deepEqual(full.json.details.unpriced, ['Accommodation (Comfortable)', 'Wildlife safari']);
  await update('services', { id: tier.id }, { price: 60, cost: 45 });
  const q = await pub('POST', 'quote', { type: 'custom', startDate: day(15), endDate: day(19), adults: 4, vehicleId: 3, accommodation: { mode: 'arrange', tierId: tier.id, rooms: 3 } });
  assert.equal(q.json.total, 500 + 3 * 4 * 60, 'accommodation is costed separately: rooms x nights x rate');
  await update('services', { id: tier.id }, { price: 0, cost: 0 });
  assert.equal((await pub('POST', 'bookings', { type: 'custom', startDate: day(15), endDate: day(14), adults: 2, customer, idempotencyKey: key() })).status, 400);
});

test('quotation lifecycle: revise, send, customer approves, payments move the status', async () => {
  const b = await pub('POST', 'bookings', vehicleBody()), ref = b.json.reference, id = await bookingId(ref);
  let l = await pub('POST', 'bookings/lookup', { reference: ref, email: customer.email });
  assert.equal(l.json.quotation, null, 'a draft is not visible to the customer');
  const items = [{ kind: 'vehicle', description: 'Hatchback, 3 days', qty: 3, unit_price: 65, unit_cost: 40 }, { kind: 'charge', description: 'Late pick-up', qty: 1, unit_price: 15, unit_cost: 0 }, { kind: 'discount', description: 'Returning guest', qty: 1, unit_price: 10 }];
  let a = await adm('POST', `bookings/${id}/quotations`, { items, customer_note: 'See you soon', internal_note: 'margin ok' });
  assert.equal(a.status, 201, a.text); const q = a.json.quotations[0]; assert.equal(q.version, 2); assert.equal(q.total, 200); assert.equal(q.profit, 80);
  assert.equal((await pub('POST', 'bookings/respond', { reference: ref, email: customer.email, quotationId: q.id, action: 'accept' })).status, 409, 'cannot accept a draft');
  a = await adm('POST', `quotations/${q.id}/send`); assert.equal(a.json.status, 'quote_sent');
  assert.equal((await adm('PUT', `quotations/${q.id}`, { items })).status, 409, 'sent quotations are immutable');
  l = await pub('POST', 'bookings/lookup', { reference: ref, email: customer.email });
  assert.equal(l.json.quotation.total, 200); assert.equal(l.json.quotation.note, 'See you soon'); assert.doesNotMatch(l.text, /margin ok|unit_cost/);
  assert.equal((await pub('POST', 'bookings/lookup', { reference: ref, email: 'other@test.local' })).status, 404);
  const ok = await pub('POST', 'bookings/respond', { reference: ref, email: customer.email, quotationId: q.id, action: 'accept' });
  assert.equal(ok.status, 200, ok.text); assert.equal(ok.json.status, 'confirmed'); assert.equal(ok.json.quotation.status, 'accepted');
  a = await adm('POST', `bookings/${id}/payments`, { amount: 50, method: 'Bank transfer', paid_at: day(0) }); assert.equal(a.json.status, 'partially_paid');
  a = await adm('POST', `bookings/${id}/payments`, { amount: 150, method: 'Card', paid_at: day(0) }); assert.equal(a.json.status, 'fully_paid'); assert.equal(a.json.paid, 200);
  a = await adm('DELETE', `payments/${a.json.payments[1].id}`); assert.equal(a.json.status, 'partially_paid');
  assert.equal((await adm('POST', `bookings/${id}/payments`, { amount: 10, paid_at: day(3) })).status, 400, 'future payment date');
  assert.ok(a.json.history.length >= 5, 'status history recorded');
});

test('customer can ask for changes to a quotation', async () => {
  const b = await pub('POST', 'bookings', vehicleBody()), ref = b.json.reference, id = await bookingId(ref);
  const q = (await adm('GET', `bookings/${id}`)).json.quotations[0]; await adm('POST', `quotations/${q.id}/send`);
  const r = await pub('POST', 'bookings/respond', { reference: ref, email: customer.email, quotationId: q.id, action: 'changes', message: 'Can we add a day?' });
  assert.equal(r.json.status, 'under_review');
  const a = (await adm('GET', `bookings/${id}`)).json; assert.equal(a.notes[0].from_customer, 1); assert.equal(a.notes[0].body, 'Can we add a day?');
});

test('uploads: type, signature and size are checked on the server; files attach to the right booking', async () => {
  const token = key(), up = (name, data, t = token) => { const fd = new FormData(); fd.append('file', new Blob([data]), name); return pub('POST', 'uploads', fd, { 'X-Draft-Token': t }); };
  const good = await up('plan.txt', 'Day 1 Sigiriya Rock Fortress on 2030-01-05, Day 2 Yala safari until 2030-01-09');
  assert.equal(good.status, 201, good.text);
  assert.equal((await up('evil.exe', 'MZ')).status, 400, 'extension not allowed');
  assert.equal((await up('fake.pdf', 'MZ not a pdf')).status, 400, 'signature mismatch');
  assert.equal((await up('fake.png', '<script>alert(1)</script>')).status, 400);
  assert.equal((await up('empty.txt', '')).status, 400);
  assert.equal((await up('big.txt', 'a'.repeat(11 * 1024 * 1024))).status, 413, 'over the size limit');
  assert.equal((await up('../../escape.txt', 'hello')).json.name, 'escape.txt', 'path stripped from the filename');
  assert.equal((await call('POST', '/api/uploads', null)).status, 400, 'no draft token');
  const an = await pub('POST', `uploads/${good.json.id}/analyze`, null, { 'X-Draft-Token': token });
  assert.equal(an.status, 200, an.text); assert.deepEqual(an.json.destinations.map(d => d.name), ['Sigiriya Rock Fortress', 'Yala National Park']); assert.equal(an.json.arrival, '2030-01-05'); assert.equal(an.json.departure, '2030-01-09');
  assert.equal((await pub('POST', `uploads/${good.json.id}/analyze`, null, { 'X-Draft-Token': key() })).status, 404, 'another visitor cannot read it');
  const b = await pub('POST', 'bookings', { type: 'custom', startDate: day(15), endDate: day(19), adults: 2, customer, idempotencyKey: token });
  assert.equal(b.json.documents.length, 2);
  const id = await bookingId(b.json.reference), docs = (await adm('GET', `bookings/${id}`)).json.documents;
  assert.equal(docs.length, 2);
  assert.equal((await call('GET', `/api/admin/documents/${docs[0].id}/download`)).status, 401, 'downloads need a signed-in administrator');
  const dl = await adm('GET', `documents/${docs[0].id}/download`); assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /attachment/); assert.match(dl.text, /Sigiriya/);
  assert.equal((await up('late.txt', 'x')).status, 409, 'no uploads to an already-submitted request');
  const stored = (await one('documents', { id: docs[0].id })).stored_name;
  assert.equal((await call('GET', '/storage/uploads/' + stored)).status, 404, 'upload folder is not web-accessible');
});

test('itinerary analysis only suggests catalogue places', async () => {
  const r = await analyzeText('We fly in on 3 June 2031. First Kandy then Atlantis and Narnia Beach, then the Nine Arch Bridge in Ella and Adam\'s Peak. Home on June 12, 2031.');
  assert.deepEqual(r.destinations.map(d => d.name), ['Nine Arch Bridge', 'Ella', "Adam's Peak (Sri Pada)"]);
  assert.equal(r.arrival, '2031-06-03'); assert.equal(r.departure, '2031-06-12');
});

test('admin API: authentication, CSRF header and roles', async () => {
  assert.equal((await call('GET', '/api/admin/bookings')).status, 401);
  assert.equal((await login('owner@test.local', 'wrong-password')).r.status, 401);
  assert.equal((await call('POST', '/api/admin/vehicles', { code: 'x', name: 'X', capacity_max: 2 }, { Cookie: cookie })).status, 403, 'missing X-Requested-With');
  for (const role of ['agent', 'viewer']) assert.equal((await adm('POST', 'users', { email: `${role}@test.local`, name: role, role, password: 'password-12345' })).status, 201);
  const agent = (await login('agent@test.local', 'password-12345')).cookie, viewer = (await login('viewer@test.local', 'password-12345')).cookie;
  const id = (await one('bookings', {})).id;
  assert.equal((await adm('GET', 'bookings', null, viewer)).status, 200);
  assert.equal((await adm('POST', `bookings/${id}/notes`, { body: 'hi' }, viewer)).status, 403);
  assert.equal((await adm('POST', `bookings/${id}/notes`, { body: 'hi' }, agent)).status, 201);
  assert.equal((await adm('PUT', 'vehicle-rates/1', { daily_rate: 1 }, agent)).status, 403, 'agents cannot change rates');
  assert.equal((await adm('POST', `bookings/${id}/payments`, { amount: 5, paid_at: day(0) }, agent)).status, 403);
  assert.equal((await adm('GET', 'settings', null, agent)).status, 403);
  assert.equal((await adm('GET', 'users', null, agent)).status, 403);
  assert.equal((await adm('DELETE', `bookings/${id}`, null, agent)).status, 403);
  assert.equal((await adm('PUT', 'users/1', { role: 'viewer' })).status, 409, 'the last owner cannot be demoted');
  assert.equal((await adm('PUT', `users/${(await one('users', { email: 'agent@test.local' })).id}`, { active: false })).status, 200);
  assert.equal((await adm('GET', 'bookings', null, agent)).status, 401, 'deactivating a user ends their session');
});

test('admin edits flow through to customer prices and content', async () => {
  const r = await one('vehicle_rates', { vehicle_id: 4 });
  assert.equal((await adm('PUT', `vehicle-rates/${r.id}`, { daily_rate: 125 })).status, 200);
  assert.equal((await pub('GET', 'vehicles')).json.find(v => v.id === 4).daily_rate, 125);
  assert.equal((await pub('POST', 'quote', { type: 'vehicle', vehicleId: 4, pickupDate: day(20), dropoffDate: day(21), passengers: 6 })).json.total, 250);
  await adm('PUT', `vehicle-rates/${r.id}`, { daily_rate: 110 });
  const s = await adm('PUT', 'settings', { vehicle_inclusions: ['Fuel', 'Driver'], currency: { code: 'eur', symbol: '€' } });
  assert.equal(s.status, 200, s.text);
  const c = (await pub('GET', 'config')).json; assert.deepEqual(c.vehicle_inclusions, ['Fuel', 'Driver']); assert.equal(c.currency.code, 'EUR');
  assert.equal((await adm('PUT', 'settings', { currency: { code: 'DOLLARS', symbol: '$' } })).status, 400);
  await adm('PUT', 'settings', { currency: { code: 'USD', symbol: '$' } });
  const pkg = (await adm('POST', 'packages', { slug: 'Test Pack!', title: 'Test pack', days: 2, price_adult: 100, itinerary: [{ title: 'Day one' }, { title: 'Day two' }], options: [{ kind: 'transport', label: 'Car', price: 0 }], dates: [] })).json;
  assert.equal(pkg.slug, 'test-pack'); assert.equal(pkg.status, 'draft'); assert.equal(pkg.nights, 1);
  assert.equal((await pub('GET', 'packages/test-pack')).status, 404, 'drafts are not public');
  assert.equal((await adm('POST', `packages/${pkg.id}/status`, { status: 'published' })).status, 200);
  assert.equal((await pub('GET', 'packages/test-pack')).json.itinerary.length, 2);
  assert.equal((await adm('DELETE', `packages/${pkg.id}`)).status, 200);
  assert.equal((await pub('GET', 'packages/test-pack')).status, 404);
});

test('reports and dashboard add up', async () => {
  const d = (await adm('GET', 'dashboard')).json, r = (await adm('GET', 'reports')).json;
  const n = await count('bookings');
  assert.equal(Object.values(d.by_status).reduce((a, b) => a + b, 0), n);
  assert.equal(r.totals.requests, n);
  assert.equal(r.totals.received, (await find('payments')).reduce((s, p) => s + p.amount, 0));
  assert.equal(r.totals.profit, Math.round((r.totals.value - r.totals.cost) * 100) / 100);
  const csv = await adm('GET', 'bookings/export.csv'); assert.equal(csv.status, 200); assert.match(csv.text, /Reference,Type,Status/);
  const pr = await adm('GET', `print/quotation/${(await one('quotations', {})).id}`); assert.equal(pr.status, 200); assert.doesNotMatch(pr.text, /Supplier cost|Gross profit/);
});

test('two administrators confirming at the same moment cannot oversell a departure', async () => {
  const p = await one('packages', { slug: 'south-coast-surf-wildlife' }), d = [...p.dates].sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  await dbm.db.collection('packages').updateOne({ 'dates.id': d.id }, { $set: { 'dates.$.capacity': 4 } });
  const refs = [];
  for (let i = 0; i < 3; i++) refs.push((await pub('POST', 'bookings', { type: 'package', packageId: p.id, dateId: d.id, adults: 3, children: 0, customer, idempotencyKey: key() })).json.reference);
  const ids = await Promise.all(refs.map(bookingId));
  const results = await Promise.all(ids.map(id => adm('POST', `bookings/${id}/status`, { status: 'confirmed' })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409, 409], 'exactly one confirmation wins');
  assert.equal((await pub('GET', 'packages/south-coast-surf-wildlife')).json.dates.find(x => x.id === d.id).seats_left, 1);
});

test('custom tour: an activity must be available at one of the chosen destinations', async () => {
  const yala = await one('destinations', { slug: 'yala' }), weligama = await one('destinations', { slug: 'weligama' });
  const surf = await one('activities', { code: 'surfing' }), safari = await one('activities', { code: 'safari' }), other = await one('activities', { code: 'other' });
  const send = (destinations, activities) => pub('POST', 'bookings', { type: 'custom', startDate: day(15), endDate: day(19), adults: 2, destinations, activities, customer, idempotencyKey: key() });
  const no = await send([{ id: yala.id, nights: 2 }], [safari.id, surf.id]);
  assert.equal(no.status, 400, 'surfing on a wildlife-only route is refused'); assert.match(no.json.error, /Surfing is not available/); assert.ok(no.json.fields.activities);
  assert.equal((await send([{ id: yala.id, nights: 2 }], [safari.id, other.id])).status, 201, 'safari and "other" fit a wildlife route');
  assert.equal((await send([{ id: yala.id, nights: 2 }, { id: weligama.id, nights: 2 }], [safari.id, surf.id])).status, 201, 'adding a surf destination opens surfing');
  assert.equal((await send([], [surf.id])).status, 201, 'no destinations chosen: the route is left to us, any activity may be requested');
  assert.ok((await pub('GET', 'activities')).json.every(a => Array.isArray(a.keywords)), 'the booking site receives the keywords it needs for the same rule');
});

test('custom tour: the vehicle must seat every traveller', async () => {
  const q = o => pub('POST', 'quote', { type: 'custom', startDate: day(15), endDate: day(17), adults: 4, ...o });
  for (const id of [1, 2]) { const r = await q({ vehicleId: id }); assert.equal(r.status, 400, 'hatchback and sedan carry 2'); assert.match(r.json.error, /carries up to 2 passengers/); assert.ok(r.json.fields.vehicleId); }
  assert.equal((await q({ vehicleId: 3 })).json.total, 300, 'mini van takes 4');
  assert.equal((await q({ vehicleId: 3, adults: 4, children: 2 })).status, 400, 'children count as travellers: 6 do not fit a mini van');
  assert.equal((await q({ vehicleId: 4, adults: 4, children: 2 })).json.total, 330);
  assert.equal((await q({ adults: 20 })).status, 200, 'no vehicle chosen: we recommend one');
  assert.equal((await pub('POST', 'bookings', { type: 'custom', startDate: day(15), endDate: day(17), adults: 4, vehicleId: 2, customer, idempotencyKey: key() })).status, 400, 'cannot be submitted either');
});

test('custom tour: the travel pace is saved and shown to the customer', async () => {
  const send = o => pub('POST', 'bookings', { type: 'custom', startDate: day(15), endDate: day(22), adults: 2, customer, idempotencyKey: key(), ...o });
  assert.match((await send({ pace: 'full' })).json.details.pace, /^See a lot/);
  assert.match((await send({ pace: 'relaxed' })).json.details.pace, /^Relaxed/);
  assert.match((await send({})).json.details.pace, /^Balanced/, 'balanced when nothing was chosen');
  assert.equal((await send({ pace: 'warp speed' })).status, 400);
});

test('package editor: seasons, group discount, extras, single supplement, booking rules, duplicate', async () => {
  const body = { slug: 'custom-pack', title: 'Custom pack', days: 3, price_adult: 200, price_child: 100, cost_adult: 120, cost_child: 60, max_travellers: 10, lead_days: 2,
    category: 'Surf and beach', difficulty: 'moderate', badge: 'Best seller', featured: 1, highlights: ['Sunrise surf', 'Whale watching'], gallery: ['media/a.jpg', 'media/b.jpg'],
    start_location: 'Colombo', end_location: 'Galle', languages: ['English'], what_to_bring: ['Sunscreen'], good_to_know: 'Bring a passport copy.', cancellation_policy: 'Free cancellation up to 14 days before arrival.',
    faqs: [{ q: 'Is it suitable for beginners?', a: 'Yes.' }], child_ages: '2 to 11 years', single_supplement: 50, single_cost: 20, deposit_percent: 20,
    seasons: [{ label: 'Peak', from: day(40), to: day(60), price_adult: 250, price_child: 120, cost_adult: 150, cost_child: 70 }],
    group_discounts: [{ min_people: 4, percent: 10 }], blackouts: [{ from: day(80), to: day(85), reason: 'Supplier closed' }],
    itinerary: [{ title: 'Arrive', activities: 'Beach walk', transfer: '2.5 hours by road', image: 'media/day1.jpg' }, { title: 'Surf' }, { title: 'Leave' }],
    options: [{ kind: 'extra', label: 'Surf lesson', price_mode: 'per_person', price: 30, cost: 10 }, { kind: 'extra', label: 'Airport pickup', price_mode: 'per_booking', price: 0 }], dates: [] };
  const made = await adm('POST', 'packages', body);
  assert.equal(made.status, 201, made.text);
  const pkg = made.json, surf = pkg.options.find(o => o.label === 'Surf lesson'), pickup = pkg.options.find(o => o.label === 'Airport pickup');
  assert.equal(pkg.seasons[0].cost_adult, 150); assert.equal(pkg.single_cost, 20); assert.equal(pkg.blackouts[0].reason, 'Supplier closed');
  assert.equal((await adm('POST', `packages/${pkg.id}/status`, { status: 'published' })).status, 200);

  const seen = (await pub('GET', 'packages/custom-pack')).json, text = JSON.stringify(seen);
  assert.deepEqual([seen.category, seen.difficulty, seen.badge, seen.highlights.length, seen.gallery.length, seen.faqs[0].q, seen.deposit_percent, seen.itinerary[0].transfer], ['Surf and beach', 'moderate', 'Best seller', 2, 2, 'Is it suitable for beginners?', 20, '2.5 hours by road']);
  assert.equal(seen.seasons[0].price_adult, 250); assert.equal(seen.price_from, 200);
  for (const hidden of ['cost_adult', 'cost_child', 'single_cost', 'Supplier closed', '"cost"']) assert.equal(text.includes(hidden), false, `customer view leaks ${hidden}`);
  assert.equal((await pub('GET', 'packages')).json[0].id, pkg.id, 'featured package is listed first');

  const q = o => pub('POST', 'quote', { type: 'package', packageId: pkg.id, adults: 2, ...o });
  assert.equal((await q({ startDate: day(30) })).json.total, 400, 'standard price outside the season');
  const peak = await q({ startDate: day(45), adults: 3, children: 1, extraOptionIds: [surf.id, pickup.id] });
  assert.equal(peak.status, 200, peak.text);
  assert.equal(peak.json.total, 903, '3 x 250 + 120 = 870, less 10% group discount (87), plus 4 surf lessons (120)');
  assert.equal(peak.json.discount_total, 87); assert.deepEqual(peak.json.unpriced, ['Airport pickup']); assert.equal(peak.json.meta.season, 'Peak');
  assert.equal((await q({ startDate: day(30), adults: 1 })).json.total, 250, 'single traveller supplement');
  assert.equal((await q({ startDate: day(30), extraOptionIds: [999999] })).status, 400, 'unknown extra');
  assert.equal((await q({ startDate: day(79) })).status, 400, 'trip runs into a closed period');
  assert.equal((await q({ startDate: day(86) })).status, 200, 'after the closed period');

  const booked = await pub('POST', 'bookings', { type: 'package', packageId: pkg.id, startDate: day(45), adults: 2, extraOptionIds: [surf.id], customer, idempotencyKey: key() });
  assert.equal(booked.status, 201, booked.text);
  assert.deepEqual(booked.json.details.extras.map(x => x.label), ['Surf lesson']); assert.equal(booked.json.estimate_total, 560);

  const wd = new Date(day(30) + 'T00:00:00Z').getUTCDay();
  assert.equal((await adm('PUT', `packages/${pkg.id}`, { ...body, options: pkg.options, min_travellers: 2, start_weekdays: [wd] })).status, 200);
  assert.equal((await q({ startDate: day(30) })).status, 200, 'allowed starting day');
  assert.equal((await q({ startDate: day(31) })).status, 400, 'not a starting day');
  assert.equal((await q({ startDate: day(30), adults: 1 })).status, 400, 'below minimum travellers');

  assert.equal((await adm('PUT', `packages/${pkg.id}`, { ...body, seasons: [...body.seasons, { label: 'Clash', from: day(55), to: day(70), price_adult: 300 }] })).status, 400, 'overlapping seasons');
  assert.equal((await adm('PUT', `packages/${pkg.id}`, { ...body, min_travellers: 11 })).status, 400, 'minimum above maximum');

  const copy = await adm('POST', `packages/${pkg.id}/duplicate`);
  assert.equal(copy.status, 201, copy.text);
  assert.deepEqual([copy.json.slug, copy.json.status, copy.json.title, copy.json.dates.length, copy.json.featured], ['custom-pack-copy', 'draft', 'Custom pack (copy)', 0, 0]);
  assert.notEqual(copy.json.options[0].id, pkg.options[0].id);
  for (const id of [copy.json.id, pkg.id]) assert.equal((await adm('DELETE', `packages/${id}`)).status, 200);
});

test('guide service: general setting, per-package choice, fee in the price, apply to all', async () => {
  const p = await one('packages', { slug: 'hill-country-tea-trails' });
  const q = o => pub('POST', 'quote', { type: 'package', packageId: p.id, startDate: day(30), adults: 2, ...o });
  const view = async () => (await pub('GET', 'packages/hill-country-tea-trails')).json;
  const base = (await q()).json.total;
  assert.equal((await view()).guide, null, 'no guide until the service is switched on');
  assert.equal((await q({ guide: true })).status, 400, 'cannot add a guide that is not offered');

  const guide = { enabled: 1, default_mode: 'optional', fee: 40, cost: 25, unit: 'per_day', max_group: 4, languages: ['English', 'German'], description: 'A licensed national guide.' };
  assert.equal((await adm('PUT', 'settings', { guide })).status, 200);
  const g = (await view()).guide;
  assert.deepEqual([g.mode, g.fee, g.unit, g.languages.length], ['optional', 40, 'per_day', 2]); assert.equal('cost' in g, false, 'cost is not shown to customers');
  assert.equal((await q()).json.total, base, 'optional guide is not charged unless chosen');
  const with1 = await q({ guide: true, guideLanguage: 'German' });
  assert.equal(with1.json.total, base + 40 * p.days, 'one guide, every day'); assert.deepEqual(with1.json.meta.guide, { language: 'German', guides: 1, included: false, total: 40 * p.days });
  assert.equal((await q({ guide: true, adults: 5 })).json.items.find(i => /Tour guide/.test(i.description)).qty, 2 * p.days, 'five travellers need two guides');
  assert.equal((await q({ guide: true, guideLanguage: 'Klingon' })).status, 400, 'unknown language');

  assert.equal((await adm('PUT', 'settings', { guide: { ...guide, default_mode: 'included' } })).status, 200);
  assert.equal((await q()).json.total, base + 40 * p.days, 'always included: charged without asking');

  // this package gets its own fee; another one switches the guide off
  const full = (await adm('GET', `packages/${p.id}`)).json, other = await one('packages', { slug: 'classic-sri-lanka' }), otherFull = (await adm('GET', `packages/${other.id}`)).json;
  const save = (x, extra) => { const { id, status, updated_at, price_from, guide: _g, guide_general, ...body } = x; return adm('PUT', `packages/${x.id}`, { ...body, dates: body.dates.map(({ seats_left, ...d }) => d), ...extra }); };
  assert.equal((await save(full, { guide_mode: 'optional', guide_fee: 60 })).status, 200);
  assert.equal((await q()).json.total, base); assert.equal((await q({ guide: true })).json.total, base + 60 * p.days, 'own fee');
  assert.equal((await save(otherFull, { guide_mode: 'none' })).status, 200);
  assert.equal((await pub('GET', 'packages/classic-sri-lanka')).json.guide, null);
  assert.equal((await save(full, { guide_mode: 'in_price' })).status, 200);
  const inPrice = await q();
  assert.equal(inPrice.json.total, base, 'guide in the package price costs nothing extra'); assert.equal(inPrice.json.meta.guide.included, true);

  const booked = await pub('POST', 'bookings', { type: 'package', packageId: p.id, startDate: day(30), adults: 2, customer, idempotencyKey: key() });
  assert.equal(booked.status, 201, booked.text); assert.equal(booked.json.details.guide.language, 'English');

  const all = await adm('POST', 'settings/guide/apply-all');
  assert.equal(all.status, 200); assert.equal((await pub('GET', 'packages/classic-sri-lanka')).json.guide.mode, 'included', 'every package follows the general setting again');
  assert.equal((await q()).json.total, base + 40 * p.days);
  assert.equal((await adm('PUT', 'settings', { guide: { ...guide, default_mode: 'included', fee: 0 } })).status, 400, 'an always-added fee must be set');
  assert.equal((await adm('PUT', 'settings', { guide: { ...guide, enabled: 0 } })).status, 200);
  assert.equal((await q()).json.total, base, 'switched off again');
});

test('trip planner inquiry becomes a booking; the team writes a plan and emails it', async () => {
  const mailFile = path.join(tmp, 'mail.jsonl'); process.env.MAIL_TEST_FILE = mailFile; process.env.MAIL_FROM = 'Test Sender <sender@test.local>';
  const mails = () => fs.existsSync(mailFile) ? fs.readFileSync(mailFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const who = { name: 'Planner Guest', email: 'planner@test.local', phone: '+94 77 000 0000', country: 'Germany' };
  const body = { days: 7, startDate: day(30), adults: 2, children: 1, accommodation: 'arrange', message: 'We love wildlife.', planText: 'Trip plan: 7 days in Sri Lanka\nDays 1 to 2: Sigiriya (2 nights)',
    stops: [{ slug: 'sigiriya', name: 'Sigiriya', nights: 2, when: 'Days 1 to 2' }, { slug: 'yala', name: 'Yala', nights: 1.5, when: 'Day 3' }, { slug: 'mirissa', name: 'Mirissa', nights: 0.5, when: 'Day 5, half-day stop' }, { slug: 'no-such-place', name: 'Hidden Beach', nights: 1 }],
    customer: who, idempotencyKey: key() };

  // the main website may call this endpoint from its own address; other sites may not
  const pre = await call('OPTIONS', '/api/inquiries', null, { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'POST' });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  assert.equal((await call('OPTIONS', '/api/inquiries', null, { Origin: 'https://evil.example' })).headers.get('access-control-allow-origin'), null);
  assert.equal((await call('GET', '/api/packages', null, { Origin: 'http://localhost:3000' })).headers.get('access-control-allow-origin'), null, 'nothing else is opened');
  assert.equal((await pub('GET', 'inquiries')).json.reply_hours, 24);

  assert.equal((await pub('POST', 'inquiries', { ...body, stops: [] })).status, 400, 'needs at least one stop');
  assert.equal((await pub('POST', 'inquiries', { ...body, customer: { ...who, email: 'nope' } })).status, 400, 'needs a real email');
  const sent = await pub('POST', 'inquiries', body);
  assert.equal(sent.status, 201, sent.text);
  assert.deepEqual(Object.keys(sent.json).sort(), ['duplicate', 'reference', 'reply_hours'], 'the main website gets only a reference back');
  assert.match(sent.json.reference, /^TSL-C-/);
  assert.equal((await pub('POST', 'inquiries', body)).json.reference, sent.json.reference, 'sending twice does not create two bookings');

  const id = await bookingId(sent.json.reference), b = (await adm('GET', `bookings/${id}`)).json;
  assert.deepEqual([b.type, b.status, b.adults, b.children, b.start_date, b.end_date], ['custom', 'new', 2, 1, day(30), day(36)]);
  assert.equal(b.details.source, 'Trip planner on the main website'); assert.match(b.details.plan_request, /Sigiriya/); assert.equal(b.details.pace, undefined);
  assert.deepEqual(b.items.filter(i => i.kind === 'destination').map(i => [i.nights, i.notes]), [[2, 'Days 1 to 2'], [1, 'Day 3'], [0, 'Day 5, half-day stop']]);
  assert.match(b.special_requests, /We love wildlife\.\nAlso asked for: Hidden Beach/);
  assert.equal((await adm('GET', 'bookings?status=new&q=' + sent.json.reference)).json.total, 1, 'shows in the admin list as a new request');
  await new Promise(r => setTimeout(r, 300));
  const ack = mails().find(m => /We received your trip inquiry/.test(m.subject));
  assert.ok(ack && ack.to[0].address === who.email && /within 24 hours/.test(ack.text), 'acknowledgement email');

  // the team writes the plan
  assert.equal((await adm('GET', `bookings/${id}/plan/email`)).status, 400, 'nothing to send before a plan is written');
  const plan = { intro: 'Here is the route we suggest.', closing: 'Tell us what you would like to change.', days: [{ label: 'Day 1', title: 'Airport to Sigiriya', text: 'Private transfer.\nEvening at leisure.' }, { label: 'Day 2', title: 'Sigiriya Rock', text: '' }, { label: '', title: '', text: '' }] };
  assert.equal((await adm('PUT', `bookings/${id}/plan`, plan)).json.plan.days.length, 3);
  assert.equal((await pub('POST', 'bookings/lookup', { reference: sent.json.reference, email: who.email })).json.plan, null, 'a draft plan is not shown to the customer');
  const preview = (await adm('GET', `bookings/${id}/plan/email`)).json;
  assert.equal(preview.to, who.email); assert.match(preview.subject, new RegExp(sent.json.reference));
  assert.match(preview.text, /Dear Planner Guest,[\s\S]*Day 1: Airport to Sigiriya\n  Private transfer\.\n  Evening at leisure\.[\s\S]*Day 2: Sigiriya Rock[\s\S]*Tell us what you would like to change/);

  const viewer = await adm('POST', 'users', { email: 'planviewer@test.local', name: 'Plan Viewer', role: 'viewer', password: 'viewer-password-1' });
  assert.equal(viewer.status, 201, viewer.text);
  const vc = (await login('planviewer@test.local', 'viewer-password-1')).cookie;
  assert.equal((await adm('POST', `bookings/${id}/plan/send`, { via: 'server' }, vc)).status, 403, 'view-only staff cannot send');

  const out = await adm('POST', `bookings/${id}/plan/send`, { via: 'server' });
  assert.equal(out.status, 200, out.text);
  assert.deepEqual([out.json.plan.sent_to, out.json.plan.sent_via, !!out.json.plan.sent_at], [who.email, 'server', true]);
  assert.match(out.json.notes[0].body, /Trip plan emailed to planner@test\.local/);
  const mail = mails().find(m => /Your Sri Lanka trip plan/.test(m.subject));
  assert.ok(mail && mail.to[0].address === who.email && mail.text === preview.text, 'the plan email was handed to the mail server');
  const seen = (await pub('POST', 'bookings/lookup', { reference: sent.json.reference, email: who.email })).json.plan;
  assert.deepEqual([seen.days.length, seen.days[0].title, seen.intro], [2, 'Airport to Sigiriya', 'Here is the route we suggest.']);

  // without a mail server nothing is sent and nothing is recorded as sent by the server
  delete process.env.MAIL_TEST_FILE;
  const before = mails().length, saved = process.env.SMTP_HOST; delete process.env.SMTP_HOST;
  assert.equal((await adm('GET', `bookings/${id}`)).json.mail_ready, false);
  assert.equal((await adm('POST', `bookings/${id}/plan/send`, { via: 'server' })).status, 409);
  const manual = await adm('POST', `bookings/${id}/plan/send`, { via: 'manual' });
  assert.equal(manual.json.plan.sent_via, 'manual'); assert.match(manual.json.notes[0].body, /from our own email app/); assert.equal(mails().length, before);
  if (saved) process.env.SMTP_HOST = saved;
  assert.equal((await adm('PUT', 'settings', { inquiry_reply_hours: 48 })).status, 200);
  assert.equal((await pub('GET', 'inquiries')).json.reply_hours, 48);
  assert.equal((await adm('PUT', 'settings', { inquiry_reply_hours: 24 })).status, 200);
});

test('tour calendar: bookings on a timeline; moving a booking respects departures and seats', async () => {
  // a vehicle hire keeps its length and its pick-up and drop-off days move with it
  const who = { name: 'Calendar Guest', email: 'calendar@test.local', phone: '', country: '' };
  const v = await pub('POST', 'bookings', vehicleBody({ pickupDate: day(60), dropoffDate: day(62), customer: who }));
  assert.equal(v.status, 201, v.text);
  const vid = await bookingId(v.json.reference);
  const cal = await adm('GET', `calendar?from=${day(58)}&to=${day(70)}`);
  assert.equal(cal.status, 200, cal.text);
  const row = cal.json.bookings.find(b => b.id === vid);
  assert.deepEqual([row.start_date, row.end_date, row.customer_name, row.type, row.vehicle_id], [day(60), day(62), 'Calendar Guest', 'vehicle', 1]);
  assert.ok(cal.json.packages.length && cal.json.vehicles.length && Array.isArray(cal.json.departures));
  assert.ok(!JSON.stringify(cal.json).includes('idempotency'), 'no request keys in the calendar');
  assert.equal((await adm('GET', `calendar?from=${day(70)}&to=${day(58)}`)).status, 400);
  assert.equal((await adm('GET', `calendar?from=${day(0)}&to=${day(200)}`)).status, 400);
  assert.equal((await adm('GET', `calendar?from=${day(63)}&to=${day(70)}`)).json.bookings.some(b => b.id === vid), false, 'outside the range');

  const moved = await adm('POST', `bookings/${vid}/reschedule`, { start_date: day(65) });
  assert.equal(moved.status, 200, moved.text);
  assert.deepEqual([moved.json.start_date, moved.json.end_date, moved.json.details.pickup.date, moved.json.details.dropoff.date], [day(65), day(67), day(65), day(67)]);
  assert.match(moved.json.notes[0].body, /Dates moved in the tour calendar/);
  assert.equal(moved.json.estimate_total, v.json.estimate_total, 'the price is not changed');
  const seen = (await pub('POST', 'bookings/lookup', { reference: v.json.reference, email: who.email })).json;
  assert.deepEqual([seen.start_date, seen.end_date], [day(65), day(67)]);
  assert.equal((await adm('POST', `bookings/${vid}/reschedule`, { start_date: 'tomorrow' })).status, 400);

  const viewer = await adm('POST', 'users', { email: 'calviewer@test.local', name: 'Cal Viewer', role: 'viewer', password: 'viewer-password-1' });
  assert.equal(viewer.status, 201, viewer.text);
  const vc = (await login('calviewer@test.local', 'viewer-password-1')).cookie;
  assert.equal((await adm('GET', `calendar?from=${day(58)}&to=${day(70)}`, null, vc)).status, 200, 'view-only staff can read the calendar');
  assert.equal((await adm('POST', `bookings/${vid}/reschedule`, { start_date: day(66) }, vc)).status, 403, 'but cannot move bookings');

  // a booking on a fixed departure can only move to another open departure of the same package, and only into free seats
  const p = await one('packages', { slug: 'classic-sri-lanka' }), dates = [...p.dates].filter(d => d.status === 'open').sort((a, b) => a.start_date.localeCompare(b.start_date));
  assert.ok(dates.length >= 2, 'the seeded package has two departures');
  const dA = dates[dates.length - 2], dB = dates[dates.length - 1];
  await dbm.db.collection('packages').updateOne({ 'dates.id': dB.id }, { $set: { 'dates.$.capacity': 20 } });
  const mk = dateId => pub('POST', 'bookings', { type: 'package', packageId: p.id, dateId, adults: 2, children: 0, customer: who, idempotencyKey: key() });
  const a = await mk(dA.id), b = await mk(dB.id);
  assert.equal(a.status, 201, a.text); assert.equal(b.status, 201, b.text);
  const aid = await bookingId(a.json.reference), bid = await bookingId(b.json.reference);
  const off = await adm('POST', `bookings/${aid}/reschedule`, { start_date: addDay(dA.start_date, 1) });
  assert.equal(off.status, 409); assert.match(off.json.error, /fixed departure/);
  assert.equal((await one('bookings', { id: aid })).start_date, dA.start_date, 'a refused move changes nothing');

  assert.equal((await adm('POST', `bookings/${bid}/status`, { status: 'confirmed' })).status, 200);
  assert.equal((await adm('POST', `bookings/${aid}/status`, { status: 'confirmed' })).status, 200);
  await dbm.db.collection('packages').updateOne({ 'dates.id': dB.id }, { $set: { 'dates.$.capacity': 3 } });
  const full = await adm('POST', `bookings/${aid}/reschedule`, { start_date: dB.start_date });
  assert.equal(full.status, 409, full.text); assert.match(full.json.error, /only 1 of 3 places/);
  await dbm.db.collection('packages').updateOne({ 'dates.id': dB.id }, { $set: { 'dates.$.capacity': 20 } });
  const ok = await adm('POST', `bookings/${aid}/reschedule`, { start_date: dB.start_date });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual([ok.json.start_date, ok.json.departure.id, ok.json.status], [dB.start_date, dB.id, 'confirmed']);
  const dep = (await adm('GET', `calendar?from=${dB.start_date}&to=${dB.start_date}`)).json.departures.find(d => d.id === dB.id);
  assert.deepEqual([dep.held, dep.capacity], [4, 20], 'both bookings now hold seats on the second departure');

  await adm('POST', `bookings/${vid}/status`, { status: 'cancelled' });
  const dead = await adm('POST', `bookings/${vid}/reschedule`, { start_date: day(70) });
  assert.equal(dead.status, 400); assert.match(dead.json.error, /cancelled booking cannot be moved/);
});

test('travel guides: directory, pricing, availability, assignment and reports', async () => {
  const p = await one('packages', { slug: 'hill-country-tea-trails' }), who = { name: 'Guide Guest', email: 'guideguest@test.local', phone: '', country: '' };
  const q = o => pub('POST', 'quote', { type: 'package', packageId: p.id, startDate: day(40), adults: 2, ...o });
  const view = async () => (await pub('GET', 'packages/hill-country-tea-trails')).json.guide;
  const base = (await q()).json.total;
  assert.equal(await view(), null, 'no guide option while there are no guides');

  const nimal = { name: 'Nimal Perera', phone: '+94 77 000 0000', email: 'nimal@test.local', experience: '12 years', description: 'Hill country specialist.', languages: ['English', 'German'], types: ['private', 'group'], active: 1, pay_percent: 80,
    pricing: { method: 'per_day', private: { per_day: 50, per_trip: 200, per_person: 30 }, group: { per_day: 30, per_trip: 120, per_person: 15 }, extras: [{ label: 'Guide accommodation', amount: 20 }] } };
  const sunil = { name: 'Sunil Silva', languages: ['English'], types: ['private'], active: 1, pricing: { method: 'per_trip', private: { per_trip: 180 }, group: {}, extras: [] } };
  const a = await adm('POST', 'guides', nimal), b = await adm('POST', 'guides', sunil);
  assert.equal(a.status, 201, a.text); assert.equal(b.status, 201, b.text);
  const g1 = a.json, g2 = b.json;
  assert.equal(g2.pay_percent, 100); assert.deepEqual(g2.pricing.group, { per_day: 0, per_trip: 0, per_person: 0 });
  assert.equal((await adm('POST', 'guides', { ...sunil, languages: [] })).status, 400, 'a guide needs a language');
  assert.equal((await adm('POST', 'guides', { ...sunil, types: ['solo'] })).status, 400, 'a guide needs a type');
  const viewer = await adm('POST', 'users', { email: 'guideviewer@test.local', name: 'Guide Viewer', role: 'viewer', password: 'viewer-password-1' });
  assert.equal(viewer.status, 201, viewer.text);
  const vc = (await login('guideviewer@test.local', 'viewer-password-1')).cookie;
  assert.equal((await adm('GET', 'guides', null, vc)).status, 200); assert.equal((await adm('POST', 'guides', sunil, vc)).status, 403, 'view-only staff cannot add guides');

  // the package now offers a guide, and nothing changes for a customer who does not want one
  const v = await view();
  assert.deepEqual([v.mode, v.choose, v.general, v.types, [...v.languages].sort()], ['optional', true, false, ['private', 'group'], ['English', 'German']]);
  assert.equal((await q()).json.total, base, 'price without a guide is unchanged');

  const avail = o => pub('POST', 'guides/available', { packageId: p.id, startDate: day(40), adults: 2, guideType: 'private', guideLanguage: 'English', ...o });
  const av = await avail();
  assert.equal(av.status, 200, av.text);
  assert.deepEqual(av.json.guides.map(g => [g.name, g.price.total]), [['Sunil Silva', 180], ['Nimal Perera', 50 * p.days + 20]]);
  assert.ok(!/nimal@test|77 000|pay_percent|unavailable/.test(av.text), 'no contact details or earning share for customers');
  assert.deepEqual((await avail({ guideLanguage: 'German' })).json.guides.map(g => g.name), ['Nimal Perera']);
  assert.deepEqual((await avail({ guideType: 'group' })).json.guides.map(g => [g.name, g.price.total]), [['Nimal Perera', 30 * p.days + 20]]);

  // price of a chosen guide, calculated on the server
  const priced = await q({ guide: true, guideType: 'private', guideLanguage: 'German', guideId: g1.id });
  assert.equal(priced.status, 200, priced.text); assert.equal(priced.json.total, base + 50 * p.days + 20);
  assert.deepEqual(priced.json.meta.guide, { language: 'German', guides: 1, included: false, type: 'private', guide_id: g1.id, guide_name: 'Nimal Perera', total: 50 * p.days + 20 });
  assert.ok(!/unit_cost/.test(priced.text));
  assert.equal((await q({ guide: true, guideType: 'private', guideId: g2.id })).json.total, base + 180, 'price per trip');
  assert.equal((await q({ guide: true })).status, 400, 'a guide must be chosen');
  assert.equal((await q({ guide: true, guideType: 'group', guideId: g2.id })).status, 400, 'wrong guide type');
  assert.equal((await q({ guide: true, guideType: 'private', guideLanguage: 'German', guideId: g2.id })).status, 400, 'wrong language');
  assert.equal((await q({ guide: true, guideType: 'private', guideId: 99999 })).status, 400, 'unknown guide');
  assert.equal((await q({ guide: false, guideType: 'private', guideId: g1.id })).json.total, base, 'no guide wanted, no guide charged');

  const book = o => pub('POST', 'bookings', { type: 'package', packageId: p.id, startDate: day(40), adults: 2, children: 0, guide: true, guideType: 'private', guideLanguage: 'English', guideId: g1.id, customer: who, idempotencyKey: key(), ...o });
  const b1 = await book();
  assert.equal(b1.status, 201, b1.text);
  assert.deepEqual([b1.json.details.guide.guide_name, b1.json.details.guide.type, b1.json.estimate_total, b1.json.assigned_guide], ['Nimal Perera', 'private', base + 50 * p.days + 20, null]);
  const id1 = await bookingId(b1.json.reference);

  // a request does not take the guide; confirming the booking does
  assert.ok((await avail()).json.guides.some(g => g.id === g1.id), 'still free while the booking is only a request');
  let rows = (await adm('GET', 'guide-assignments')).json, row = rows.find(r => r.id === id1);
  assert.deepEqual([row.state, row.requested.name, row.assigned, row.free[0].requested, row.free[0].name], ['unassigned', 'Nimal Perera', null, true, 'Nimal Perera']);
  const conf = await adm('POST', `bookings/${id1}/status`, { status: 'confirmed' });
  assert.equal(conf.status, 200, conf.text); assert.equal(conf.json.assigned_guide.name, 'Nimal Perera');
  assert.ok(conf.json.notes.some(n => /assigned automatically/.test(n.body)));
  assert.equal((await avail()).json.guides.some(g => g.id === g1.id), false, 'not offered on those dates any more');
  assert.ok((await avail({ startDate: day(70) })).json.guides.some(g => g.id === g1.id), 'free on other dates');
  assert.equal((await book()).status, 409, 'the same guide cannot be booked twice');
  assert.equal((await q({ guide: true, guideType: 'private', guideId: g1.id })).status, 409);
  const seen = (await pub('POST', 'bookings/lookup', { reference: b1.json.reference, email: who.email }));
  assert.equal(seen.json.assigned_guide.name, 'Nimal Perera'); assert.ok(!/77 000|nimal@test/.test(seen.text), 'the customer does not get the guide\'s contact details');

  // manual assignment: suggestions, double booking refused, change and remove
  const b2 = await book({ startDate: day(42), guideId: g2.id });
  assert.equal(b2.status, 201, b2.text);
  const id2 = await bookingId(b2.json.reference);
  const clash = await adm('POST', `bookings/${id2}/guide`, { guide_id: g1.id });
  assert.equal(clash.status, 409); assert.match(clash.json.error, /already assigned/);
  assert.equal((await adm('POST', `bookings/${id2}/guide`, { guide_id: g2.id }, vc)).status, 403);
  const set = await adm('POST', `bookings/${id2}/guide`, { guide_id: g2.id });
  assert.equal(set.status, 200, set.text); assert.equal(set.json.assigned_guide.name, 'Sunil Silva');
  rows = (await adm('GET', 'guide-assignments')).json;
  assert.deepEqual(rows.filter(r => [id1, id2].includes(r.id)).map(r => r.state), ['assigned', 'assigned']);
  assert.equal((await adm('POST', `bookings/${id2}/guide`, { guide_id: null })).json.assigned_guide, null);

  // unavailable dates
  const off = await adm('POST', `guides/${g2.id}/unavailable`, { from: day(41), to: day(45), note: 'Family event' });
  assert.equal(off.status, 201, off.text); assert.equal(off.json.unavailable.length, 1);
  const blocked = await adm('POST', `bookings/${id2}/guide`, { guide_id: g2.id });
  assert.equal(blocked.status, 409); assert.match(blocked.json.error, /marked unavailable/);
  assert.equal((await avail({ startDate: day(42) })).json.guides.some(g => g.id === g2.id), false);
  assert.equal((await adm('GET', 'guide-assignments')).json.find(r => r.id === id2).state, 'requested_busy');
  assert.equal((await adm('POST', `guides/${g1.id}/unavailable`, { from: day(40), to: day(40) })).status, 409, 'cannot block days the guide is working');
  assert.equal((await adm('POST', `guides/${g2.id}/unavailable`, { from: day(45), to: day(41) })).status, 400);
  assert.equal((await adm('DELETE', `guides/${g2.id}/unavailable/${off.json.unavailable[0].id}`)).json.unavailable.length, 0);
  assert.equal((await adm('POST', `bookings/${id2}/guide`, { guide_id: g2.id })).status, 200);
  const cal = (await adm('GET', `guide-calendar?from=${day(35)}&to=${day(60)}`)).json;
  assert.deepEqual(cal.guides.find(g => g.id === g1.id).bookings.map(x => x.reference), [b1.json.reference]);

  // reports: confirmed bookings are revenue, the guide's share is the earning
  const rep = (await adm('GET', `guide-reports?from=${day(0)}&to=${day(90)}`)).json, fee1 = 50 * p.days + 20;
  const mine = rep.guides.find(g => g.id === g1.id), other = rep.guides.find(g => g.id === g2.id);
  assert.deepEqual([mine.bookings, mine.revenue, mine.earnings, mine.days, mine.history.length], [1, fee1, fee1 * 0.8, p.days, 1]);
  assert.deepEqual([other.bookings, other.revenue, other.pending], [1, 0, 180]);
  assert.ok(rep.revenue >= fee1 && rep.pending_revenue >= 180 && rep.earnings >= fee1 * 0.8);

  assert.equal((await adm('DELETE', `guides/${g1.id}`)).status, 409, 'a guide with bookings is kept');
  const spare = (await adm('POST', 'guides', { ...sunil, name: 'Spare Guide' })).json;
  assert.equal((await adm('DELETE', `guides/${spare.id}`)).status, 200);

  // with every guide inactive the packages are exactly as before
  for (const [g, body] of [[g1, nimal], [g2, sunil]]) assert.equal((await adm('PUT', `guides/${g.id}`, { ...body, active: 0 })).status, 200);
  assert.equal(await view(), null); assert.equal((await q()).json.total, base);
  assert.equal((await adm('GET', `bookings/${id1}`)).json.assigned_guide.name, 'Nimal Perera', 'existing assignments stay');
});

test('custom tour: an optional travel guide can be chosen, is priced on the server and saved with the request', async () => {
  const who = { name: 'Custom Guide Guest', email: 'customguide@test.local', phone: '', country: '' };
  const trip = { type: 'custom', startDate: day(100), endDate: day(104), adults: 3, vehicleId: 3 };
  const q = o => pub('POST', 'quote', { ...trip, ...o }), avail = o => pub('POST', 'guides/available', { tour: 'custom', startDate: trip.startDate, endDate: trip.endDate, adults: 3, ...o });
  const base = (await q()).json.total;
  assert.deepEqual((await avail()).json, { guides: [], languages: [], types: [] }, 'nothing offered while no guide is active');
  assert.equal((await q({ guide: true })).status, 400);

  const made = await adm('POST', 'guides', { name: 'Kamala Fernando', phone: '+94 71 111 1111', languages: ['Japanese'], types: ['private'], active: 1, pay_percent: 70, pricing: { method: 'per_day', private: { per_day: 40 }, group: {}, extras: [{ label: 'Meals', amount: 25 }] } });
  assert.equal(made.status, 201, made.text);
  const g = made.json, fee = 40 * 5 + 25;
  const av = await avail();
  assert.deepEqual([av.json.languages, av.json.types, av.json.guides.map(x => [x.name, x.price.total])], [['Japanese'], ['private'], [['Kamala Fernando', fee]]]);
  assert.ok(!/71 111|pay_percent/.test(av.text));
  assert.equal((await q()).json.total, base, 'no guide wanted, nothing changes');

  const priced = await q({ guide: true, guideType: 'private', guideLanguage: 'Japanese', guideId: g.id });
  assert.equal(priced.status, 200, priced.text); assert.equal(priced.json.total, base + fee);
  assert.deepEqual(priced.json.meta.guide, { language: 'Japanese', guides: 1, included: false, type: 'private', guide_id: g.id, guide_name: 'Kamala Fernando', total: fee });
  const open = await q({ guide: true, guideLanguage: 'Japanese' });
  assert.equal(open.json.total, base, 'no preference: priced by the team in the quotation');
  assert.deepEqual(open.json.unpriced, ['Travel guide (private guide, Japanese)']);
  assert.equal((await q({ guide: true, guideLanguage: 'Klingon' })).status, 400);
  assert.equal((await q({ guide: true, guideType: 'group', guideId: g.id })).status, 400);

  const b = await pub('POST', 'bookings', { ...trip, guide: true, guideType: 'private', guideLanguage: 'Japanese', guideId: g.id, customer: who, idempotencyKey: key() });
  assert.equal(b.status, 201, b.text);
  assert.deepEqual([b.json.details.guide.guide_name, b.json.estimate_total], ['Kamala Fernando', base + fee]);
  const id = await bookingId(b.json.reference);
  const row = (await adm('GET', 'guide-assignments')).json.find(r => r.id === id);
  assert.deepEqual([row.title, row.state, row.requested.name], ['Custom tour', 'unassigned', 'Kamala Fernando']);
  const conf = await adm('POST', `bookings/${id}/status`, { status: 'confirmed' });
  assert.equal(conf.status, 200, conf.text); assert.equal(conf.json.assigned_guide.name, 'Kamala Fernando');
  assert.deepEqual((await avail()).json.guides, [], 'the guide is taken on those dates');
  assert.equal((await q({ guide: true, guideType: 'private', guideId: g.id })).status, 409);
  assert.equal((await avail({ startDate: day(110), endDate: day(111) })).json.guides[0].price.total, 40 * 2 + 25);
  assert.equal((await adm('PUT', `guides/${g.id}`, { ...g, active: 0 })).status, 200);
});

test('synchronisation: every admin change moves the content version and reaches customers', async () => {
  const v = async () => (await pub('GET', 'sync')).json.v;
  const moved = async (what, fn) => { const before = await v(); const r = await fn(); assert.notEqual(await v(), before, what + ' moves the content version'); return r; };
  const still = await v(); await pub('GET', 'packages'); await pub('POST', 'quote', vehicleBody()); assert.equal(await v(), still, 'reading changes nothing');

  // packages: create (draft, hidden), publish (visible), price change (new price at once), unpublish (not bookable), delete
  const src = (await adm('GET', 'packages')).json.find(p => p.slug === 'cultural-triangle-explorer');
  const copy = await moved('creating a package', () => adm('POST', `packages/${src.id}/duplicate`, {}));
  assert.equal(copy.status, 201, copy.text);
  const listed = async () => (await pub('GET', 'packages')).json.find(p => p.id === copy.json.id);
  assert.equal(await listed(), undefined, 'a draft is not public');
  assert.equal((await moved('publishing', () => adm('POST', `packages/${copy.json.id}/status`, { status: 'published' }))).status, 200);
  assert.equal((await listed()).price_adult, copy.json.price_adult);
  const q = () => pub('POST', 'quote', { type: 'package', packageId: copy.json.id, startDate: day(50), adults: 2 });
  const old = (await q()).json.total;
  await moved('a price change', () => adm('PUT', `packages/${copy.json.id}`, { ...copy.json, title: 'Sync Test Tour', price_adult: copy.json.price_adult + 25, cover_image: 'media/uploads/new-cover.jpg' }));
  const seen = await listed();
  assert.deepEqual([seen.title, seen.price_adult, seen.cover_image], ['Sync Test Tour', copy.json.price_adult + 25, 'media/uploads/new-cover.jpg']);
  assert.equal((await q()).json.total, old + 50, 'the booking engine prices with the new amount straight away');

  // a customer who still sees the old total cannot book at it; with the current total the booking goes through
  const order = t => pub('POST', 'bookings', { type: 'package', packageId: copy.json.id, startDate: day(50), adults: 2, customer, idempotencyKey: key(), expectedTotal: t });
  const late = await order(old);
  assert.equal(late.status, 409); assert.match(late.json.error, /changed/); assert.ok(late.json.fields.expectedTotal);
  const ok = await order(old + 50);
  assert.equal(ok.status, 201, ok.text);
  assert.equal((await pub('POST', 'bookings', { type: 'package', packageId: copy.json.id, startDate: day(50), adults: 2, customer, idempotencyKey: key() })).status, 201, 'older pages that send no total still work');

  await moved('unpublishing', () => adm('POST', `packages/${copy.json.id}/status`, { status: 'draft' }));
  assert.equal(await listed(), undefined); assert.equal((await q()).status, 404); assert.equal((await order(old + 50)).status, 404, 'an unpublished package cannot be booked');
  await moved('deleting', () => adm('DELETE', `packages/${copy.json.id}`));
  const kept = await pub('POST', 'bookings/lookup', { reference: ok.json.reference, email: customer.email });
  assert.deepEqual([kept.json.details.package.title, kept.json.estimate_total], ['Sync Test Tour', old + 50], 'the booking keeps its own copy of the package name and price');

  // the other admin-managed lists and the settings
  const veh = (await adm('GET', 'vehicle-rates')).json[0];
  await moved('a vehicle rate', () => adm('PUT', `vehicle-rates/${veh.id}`, { daily_rate: veh.daily_rate + 5 }));
  assert.equal((await pub('GET', 'vehicles')).json.find(x => x.id === veh.vehicle_id).daily_rate, veh.daily_rate + 5);
  await adm('PUT', `vehicle-rates/${veh.id}`, { daily_rate: veh.daily_rate });
  const act = (await adm('GET', 'activities')).json[0];
  await moved('switching an activity off', () => adm('PUT', `activities/${act.id}`, { active: 0 }));
  assert.equal((await pub('GET', 'activities')).json.some(a => a.id === act.id), false);
  await adm('PUT', `activities/${act.id}`, { active: 1 });
  await moved('settings', () => adm('PUT', 'settings', { contact_phone: '+94 11 222 3333' }));
  assert.equal((await pub('GET', 'config')).json.contact_phone, '+94 11 222 3333');
  await moved('a guide', () => adm('POST', 'guides', { name: 'Sync Guide', languages: ['English'], types: ['private'], active: 0, pricing: { method: 'per_day', private: { per_day: 10 }, group: {}, extras: [] } }));
});

test('synchronisation: destinations and contact details are published for the main website', async () => {
  const { siteData, publishSite, watchSite } = await import('../src/site.mjs');
  const file = process.env.SITE_DATA_FILE, read = () => { const w = {}; new Function('window', fs.readFileSync(file, 'utf8'))(w); return w.TSL_SITE; };
  await watchSite();
  const first = read();
  assert.deepEqual([first.places.hidden, first.places.changed, first.places.added], [[], {}, []], 'nothing differs from the catalogue before anyone edits it');
  const all = (await adm('GET', 'destinations')).json, a = all.find(d => d.slug === 'mirissa'), b = all.find(d => d.slug === 'bundala'), c = all.find(d => d.slug === 'hiriketiya');
  assert.equal((await adm('PUT', `destinations/${a.id}`, { name: 'Mirissa Bay', summary: 'Edited in the dashboard.', image_url: 'media/uploads/mirissa-new.jpg' })).status, 200);
  assert.equal((await adm('PUT', `destinations/${b.id}`, { active: 0 })).status, 200);
  assert.equal((await adm('DELETE', `destinations/${c.id}`)).status, 200);
  const made = await adm('POST', 'destinations', { slug: 'sync-test-cove', name: 'Sync Test Cove', category: 'beach', region: 'South', lat: 5.95, lon: 80.5, summary: 'A new place.', active: 1 });
  assert.equal(made.status, 201, made.text);
  const d = await publishSite(), f = read();
  assert.deepEqual(d.places.hidden, ['bundala', 'hiriketiya']);
  assert.deepEqual(d.places.changed, { mirissa: { name: 'Mirissa Bay', intro: 'Edited in the dashboard.', image: 'media/uploads/mirissa-new.jpg' } });
  assert.deepEqual([d.places.added.length, d.places.added[0].slug, d.places.added[0].cat, d.places.added[0].lat], [1, 'sync-test-cove', 'beach', 5.95]);
  assert.equal(d.contact_phone, '+94 11 222 3333');
  assert.equal(f.version, d.version); assert.ok(f.at > 0); assert.notEqual(f.version, first.version);
  const api = await pub('GET', 'site'); assert.equal(api.json.version, d.version);
  assert.ok(!/cost|pay_percent/.test(api.text));
  // the booking engine's own destination list follows the same edits
  const pubD = (await pub('GET', 'destinations')).json;
  assert.deepEqual([pubD.find(x => x.slug === 'mirissa').name, pubD.some(x => x.slug === 'bundala'), pubD.some(x => x.slug === 'hiriketiya'), pubD.some(x => x.slug === 'sync-test-cove')], ['Mirissa Bay', false, false, true]);
  // a deleted catalogue place stays hidden until the catalogue is synced again, which restores it
  assert.equal((await adm('POST', 'destinations-sync', {})).json.added, 1);
  assert.deepEqual((await siteData()).places.hidden, ['bundala']);
  // the file follows later changes by itself
  await adm('PUT', `destinations/${b.id}`, { active: 1 });
  await new Promise(ok => setTimeout(ok, 1500));
  assert.deepEqual(read().places.hidden, []);
});
