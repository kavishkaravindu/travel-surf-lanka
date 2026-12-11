// What the main website takes from the database. The main website is a static page whose places come from its own
// catalogue file (frontend/data/destinations.js). Destinations and contact settings edited in the admin dashboard
// are published here as the difference from that catalogue: places to hide, fields that changed, places that were
// added. The main website applies it when it loads, so it needs no rebuild and still works when this server is down.
// The same data is served at GET /api/site for a main website hosted somewhere this server cannot write to.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { find, allSettings, config, onContentChange } from './db.mjs';
import { readCatalogue } from './seed.mjs';

// database field -> what the catalogue calls it on the main website
const FIELDS = { name: 'name', category: 'cat', region: 'region', province: 'province', district: 'district', lat: 'lat', lon: 'lon', summary: 'intro', typical_duration: 'duration', best_time: 'best', activities: 'activities', image_url: 'image' };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export async function siteData() {
  const [rows, s] = await Promise.all([find('destinations', {}, { sort: { sort: 1, name: 1 } }), allSettings()]);
  const catalogue = new Map(readCatalogue().map(p => [p.slug, p]));
  const hidden = new Set((s.removed_destinations || []).filter(slug => catalogue.has(slug))), changed = {}, added = [];
  for (const d of rows) {
    const c = catalogue.get(d.slug);
    hidden.delete(d.slug);
    if (!d.active) { if (c) hidden.add(d.slug); continue; }
    const out = {};
    for (const [k, to] of Object.entries(FIELDS)) if (!c || !same(d[k], c[k])) out[to] = d[k] ?? (k === 'activities' ? [] : k === 'lat' || k === 'lon' ? null : '');
    if (!c) added.push({ slug: d.slug, ...out });
    else if (Object.keys(out).length) changed[d.slug] = out;
  }
  const body = { company_name: s.company_name, whatsapp: String(s.whatsapp || '').replace(/\D/g, ''), contact_email: s.contact_email, contact_phone: s.contact_phone,
    places: { hidden: [...hidden].sort(), changed, added } };
  return { version: crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 12), ...body };
}

/** Writes the published data next to the main website's catalogue. Does nothing when the content is unchanged. */
let queue = Promise.resolve();
// One at a time, so a slower earlier run can never overwrite a later one.
export function publishSite() { return queue = queue.then(writeSite, writeSite); }
async function writeSite() {
  const file = config.siteDataFile;
  if (!file || !fs.existsSync(path.dirname(file))) return null;
  const data = await siteData();
  // "at" is when this version was published; the main website uses it to tell which copy is newer.
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(`"version":"${data.version}"`)) return data;
  const text = `// Published by the booking backend from the admin dashboard's data. Do not edit: it is rewritten on every change.\nwindow.TSL_SITE = ${JSON.stringify({ ...data, at: Date.now() })};\n`;
  fs.writeFileSync(file + '.tmp', text); fs.renameSync(file + '.tmp', file);
  return data;
}

let timer = null, watching = false;
/** Publishes now and again after every change to destinations or settings. */
export function watchSite() {
  if (!watching) { watching = true; onContentChange(name => { if (name !== 'destinations' && name !== 'settings') return; clearTimeout(timer); timer = setTimeout(() => publishSite().catch(e => console.error('Could not publish main website data:', e.message)), 400); timer.unref?.(); }); }
  return publishSite().catch(e => { console.error('Could not publish main website data:', e.message); return null; });
}
