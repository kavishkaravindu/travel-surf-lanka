// MongoDB data layer: connection, collections, indexes, numeric ids, transactions and a few small query helpers.
// Every document carries a numeric `id` (from the `counters` collection) which is what the API and both
// front ends use; MongoDB's own `_id` never leaves this file.
import { MongoClient } from 'mongodb';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Private settings (the database connection string above all) live in backend/.env, which is never committed.
// Values already present in the environment win over the file.
if (fs.existsSync(path.join(ROOT, '.env'))) process.loadEnvFile(path.join(ROOT, '.env'));

function readBasePath() {
  const p = (process.env.BASE_PATH || '').trim().replace(/\/+$/, '');
  if (p && !/^(\/[A-Za-z0-9._~-]+)+$/.test(p)) throw new Error(`BASE_PATH must look like /travel-booking (got "${p}").`);
  return p;
}
const dir = (env, ...fallback) => path.resolve(process.env[env] || path.join(ROOT, ...fallback));
export const config = {
  root: ROOT,
  port: Number(process.env.PORT || 4100),
  basePath: readBasePath(),
  mongoUri: process.env.MONGODB_URI || '',
  mongoDb: process.env.MONGODB_DB || 'travel_booking',
  storageDir: dir('STORAGE_DIR', 'storage'),
  // The customer booking site and the admin dashboard are plain static folders served by this backend.
  frontendDir: dir('FRONTEND_DIR', '..', 'frontend', 'travel-booking', 'public'),
  adminDir: dir('ADMIN_DIR', '..', 'admin'),
  // Read-only link to the main website's catalogue (destinations data and photographs).
  catalogueDir: dir('CATALOGUE_DIR', '..', 'frontend'),
  // Where admin changes that the main website shows are published (see src/site.mjs). "off" switches it off.
  siteDataFile: process.env.SITE_DATA_FILE === 'off' ? '' : path.resolve(process.env.SITE_DATA_FILE || path.join(ROOT, '..', 'frontend', 'data', 'site.js')),
  secureCookies: process.env.SECURE_COOKIES === '1',
  trustProxy: process.env.TRUST_PROXY === '1',
};

// Collections and their indexes. A unique index on `id` is added to every collection.
const INDEXES = {
  settings: [[{ key: 1 }, { unique: true }]],
  users: [[{ email: 1 }, { unique: true }]],
  sessions: [[{ token_hash: 1 }, { unique: true }], [{ expires_at: 1 }, { expireAfterSeconds: 0 }], [{ user_id: 1 }]],
  destinations: [[{ slug: 1 }, { unique: true }]],
  activities: [[{ code: 1 }, { unique: true }]],
  vehicles: [[{ code: 1 }, { unique: true }]],
  vehicle_rates: [[{ vehicle_id: 1 }]],
  services: [[{ code: 1 }, { unique: true }]],
  packages: [[{ slug: 1 }, { unique: true }], [{ 'dates.id': 1 }]],
  customers: [[{ email: 1 }, { unique: true }]],
  bookings: [[{ reference: 1 }, { unique: true }], [{ idempotency_key: 1 }, { unique: true }], [{ status: 1 }], [{ customer_id: 1 }], [{ package_date_id: 1 }], [{ created_at: 1 }], [{ guide_id: 1 }]],
  documents: [[{ stored_name: 1 }, { unique: true }], [{ booking_id: 1 }], [{ draft_token: 1 }]],
  quotations: [[{ booking_id: 1, version: 1 }, { unique: true }], [{ status: 1 }]],
  payments: [[{ booking_id: 1 }], [{ paid_at: 1 }]],
  status_history: [[{ booking_id: 1 }]],
  notes: [[{ booking_id: 1 }]],
  // Travel guides. The guide assigned to a booking is bookings.guide_id (see the bookings indexes above).
  guides: [[{ active: 1 }]],
};
const NO_ID = ['settings', 'sessions'];

export let client, db;
export async function openDb({ uri = config.mongoUri, dbName = config.mongoDb } = {}) {
  if (!uri) throw new Error('MONGODB_URI is not set. Copy backend/.env.example to backend/.env and add your MongoDB connection string.');
  client = new MongoClient(uri, { appName: 'tsl-travel-booking', serverSelectionTimeoutMS: 20000 });
  await client.connect();
  db = client.db(dbName);
  settingsCache = null; lists.clear();
  await Promise.all(Object.entries(INDEXES).map(([name, list]) => db.collection(name).createIndexes(
    [...(NO_ID.includes(name) ? [] : [[{ id: 1 }, { unique: true }]]), ...list].map(([key, o = {}]) => ({ key, ...o })))));
  return db;
}
export async function closeDb() { await client?.close(); client = db = undefined; }

// ----- transactions -----
// tx(fn) runs fn inside a MongoDB transaction; every helper below joins it automatically. Calls nest.
// The driver may run fn again after a transient conflict, so fn must only do database work.
// Inside a transaction, run queries one after another (no Promise.all).
const als = new AsyncLocalStorage();
const sess = () => { const session = als.getStore(); return session ? { session } : {}; };
export async function tx(fn) {
  if (als.getStore()) return fn();
  const session = client.startSession();
  let out, done = [];
  try { await session.withTransaction(async () => { session.afterCommit = []; out = await als.run(session, fn); done = session.afterCommit; }); }
  finally { await session.endSession(); }
  for (const hook of done) hook();
  return out;
}
/** Runs fn once the surrounding transaction has been saved, or at once when there is none. Other requests cannot
 *  see a transaction's changes before that, so copies kept in memory are dropped (again) only then. */
function afterCommit(fn) { const session = als.getStore(); if (session) session.afterCommit.push(fn); else fn(); }
export const isDuplicate = e => e?.code === 11000;

// ----- numeric ids -----
/** Reserves n consecutive ids for a collection and returns the first. Gaps are harmless. */
export async function nextIds(name, n = 1) {
  for (let attempt = 0; ; attempt++) {
    try { return (await db.collection('counters').findOneAndUpdate({ _id: name }, { $inc: { seq: n } }, { upsert: true, returnDocument: 'after' })).seq - n + 1; }
    catch (e) { if (!isDuplicate(e) || attempt > 2) throw e; }
  }
}

// ----- query helpers (all results come back without _id) -----
const proj = fields => fields ? Object.fromEntries([['_id', 0], ...fields.map(f => [f, 1])]) : { _id: 0 };
export const col = name => db.collection(name);
export function find(name, filter = {}, { sort, limit, skip, fields } = {}) {
  let c = col(name).find(filter, { projection: proj(fields), ...sess() });
  if (sort) c = c.sort(sort);
  if (skip) c = c.skip(skip);
  if (limit) c = c.limit(limit);
  return c.toArray();
}
export const one = (name, filter, { sort, fields } = {}) => col(name).findOne(filter, { projection: proj(fields), ...(sort ? { sort } : {}), ...sess() });
export const count = (name, filter = {}) => col(name).countDocuments(filter, sess());
export const aggregate = (name, pipeline) => col(name).aggregate(pipeline, sess()).toArray();
export async function insert(name, doc) {
  const d = { id: doc.id ?? await nextIds(name), ...doc };
  await col(name).insertOne({ ...d }, sess());
  changed(name);
  return d;
}
export async function insertMany(name, docs) {
  if (!docs.length) return [];
  const first = await nextIds(name, docs.length), out = docs.map((d, i) => ({ id: first + i, ...d }));
  await col(name).insertMany(out.map(d => ({ ...d })), sess());
  changed(name);
  return out;
}
/** $set on every match. Returns the number of matching documents. */
export const update = async (name, filter, set) => changed(name, (await col(name).updateMany(filter, { $set: set }, sess())).matchedCount);
/** Any update operators, with options such as arrayFilters. */
export const mutate = async (name, filter, ops, options = {}) => changed(name, (await col(name).updateMany(filter, ops, { ...options, ...sess() })).matchedCount);
export const remove = async (name, filter) => changed(name, (await col(name).deleteMany(filter, sess())).deletedCount);

// ----- price lists kept in memory -----
// Vehicles, daily rates, services and activities are small lists that every live price needs, so a copy is kept
// in memory. Every write through the helpers above drops the copy at once; the time limit only matters when
// something else changes the database directly (for example an edit made in MongoDB Atlas).
const LIST_TTL_MS = 20000, lists = new Map(), versions = new Map();
function changed(name, result) {
  const drop = () => { versions.set(name, (versions.get(name) || 0) + 1); lists.delete(name); };
  drop(); afterCommit(() => { drop(); if (PUBLIC_CONTENT.has(name)) touchContent(name); });
  return result;
}
/** Every document of a small catalogue collection. Treat the result as read-only. */
export async function list(name) {
  const hit = lists.get(name);
  if (hit && Date.now() - hit.at < LIST_TTL_MS) return hit.rows;
  const version = versions.get(name) || 0, rows = await col(name).find({}, { projection: { _id: 0 } }).toArray();
  if ((versions.get(name) || 0) === version) lists.set(name, { at: Date.now(), rows });
  return rows;
}

// ----- content version -----
// Everything customers see (packages, prices, guides, destinations, vehicles, services, settings) is read from this
// database by both front ends. Each change to that content moves the version on. Open pages ask for the version
// every few seconds (GET /api/sync) and fetch the content again when it has moved, so an edit in the admin
// dashboard reaches customers without a reload or a rebuild. A new collection that customers can see only needs
// its name added here.
const PUBLIC_CONTENT = new Set(['packages', 'destinations', 'activities', 'vehicles', 'vehicle_rates', 'services', 'guides']);
const BOOT = Date.now().toString(36), watchers = new Set();
let contentRev = 0;
export const contentVersion = () => `${BOOT}.${contentRev}`;
/** Marks customer-visible content as changed. Called by every write to the collections above and to settings;
 *  call it directly for anything else customers see (for example seats taken when a booking is confirmed). */
export function touchContent(what = '') { afterCommit(() => { contentRev++; for (const fn of watchers) { try { fn(what); } catch (e) { console.error(e); } } }); }
/** Runs fn(name) after each change to customer-visible content. */
export const onContentChange = fn => { watchers.add(fn); };

// ----- settings -----
export const SETTING_DEFAULTS = {
  company_name: 'Travel Surf Lanka',
  contact_email: '', contact_phone: '', whatsapp: '',
  main_site_url: '',
  // Destinations from the main website's catalogue that an administrator deleted: they stay hidden on the main website.
  removed_destinations: [],
  reference_prefix: 'TSL',
  currency: { code: 'USD', symbol: '$' },
  // Extra currencies shown to customers as an approximate conversion. rate = units of that currency per 1 base unit.
  display_currencies: [],
  min_lead_days: 2,
  // Shown to a customer after a Trip planner inquiry: "we will email your plan within N hours".
  inquiry_reply_hours: 24,
  quote_valid_days: 14,
  max_travellers_custom: 30,
  upload_max_mb: 10,
  upload_max_files: 8,
  child_policy: '',
  payment_gateway: 'none',
  payment_instructions: '',
  terms: 'A booking request is not a confirmed booking. We reply with availability and a final quotation; nothing is charged until you approve it.',
  vehicle_inclusions: ['Transport throughout the tour', 'Road taxes', 'Fully air-conditioned vehicle', 'Passenger insurance', 'Unlimited mileage', 'Gasoline', 'Parking fees', 'Highway tickets', 'Guiding fee', 'Driver/guide accommodation', 'A pack of water bottles'],
  vehicle_exclusions: ['Customer accommodation', 'Customer meals', 'Attraction entrance fees', 'Activity costs'],
  // Tour guide service for fixed packages. Off until an administrator sets a fee and switches it on.
  // default_mode is what packages set to "follow the general setting" do: none | optional | included.
  // unit: per_day | per_booking | per_person_per_day. max_group: travellers one guide looks after (0 = any group size).
  guide: { enabled: 0, default_mode: 'optional', fee: 0, cost: 0, unit: 'per_day', max_group: 0, languages: ['English'], description: '' },
};
// Settings are read on almost every request, so they are kept in memory for a few seconds.
let settingsCache = null, settingsAt = 0;
export async function allSettings() {
  if (settingsCache && Date.now() - settingsAt < 15000) return settingsCache;
  const out = structuredClone(SETTING_DEFAULTS);
  for (const r of await col('settings').find({}).toArray()) if (r.key in SETTING_DEFAULTS) out[r.key] = r.value;
  settingsCache = out; settingsAt = Date.now();
  return out;
}
export const setting = async key => (await allSettings())[key];
export async function setSetting(key, value) {
  await col('settings').updateOne({ key }, { $set: { value } }, { upsert: true, ...sess() });
  settingsCache = null;
  afterCommit(() => { settingsCache = null; touchContent('settings'); });
}

export const STATUSES = [
  ['new', 'New Request'], ['under_review', 'Under Review'], ['quote_preparing', 'Quotation Preparing'], ['quote_sent', 'Quotation Sent'],
  ['awaiting_approval', 'Awaiting Customer Approval'], ['confirmed', 'Confirmed'], ['payment_pending', 'Payment Pending'],
  ['partially_paid', 'Partially Paid'], ['fully_paid', 'Fully Paid'], ['cancelled', 'Cancelled'],
];
export const STATUS_LABEL = Object.fromEntries(STATUSES);
// Statuses in which a booking holds seats on a fixed departure.
export const HOLDING = ['confirmed', 'payment_pending', 'partially_paid', 'fully_paid'];
export const TYPE_LABEL = { package: 'Fixed Package', custom: 'Custom Tour', vehicle: 'Vehicle Only' };
