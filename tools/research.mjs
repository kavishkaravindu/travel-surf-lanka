// Looks up every destination on Wikipedia, Wikidata and OpenStreetMap (Nominatim) and caches the result.
// Run: node tools/research.mjs            (only fetches what is missing from tools/cache/research.json)
import fs from 'node:fs';
import { MASTER } from './master.mjs';
const UA = { 'User-Agent': 'TravelSiteBuild/1.0 (static site build script)' };
const OUT = new URL('./cache/research.json', import.meta.url);
fs.mkdirSync(new URL('./cache/', import.meta.url), { recursive: true });
const db = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async url => { for (let i = 0; i < 4; i++) { try { const r = await fetch(url, { headers: UA }); if (r.ok) return await r.json(); if (r.status === 429) await sleep(5000); } catch (e) {} await sleep(1500); } return null; };
const only = process.argv.slice(2);

for (const m of MASTER) {
  if (only.length ? !only.includes(m.slug) : db[m.slug]) continue;
  const rec = { wiki: null, wd: null, osm: [] };
  if (m.wiki) {
    const j = await get('https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=coordinates|pageimages|pageprops|extracts&piprop=name&exintro=0&explaintext=1&exchars=2400&titles=' + encodeURIComponent(m.wiki));
    const p = j && Object.values(j.query.pages)[0];
    if (p && !p.missing) { rec.wiki = { title: p.title, coord: p.coordinates ? [p.coordinates[0].lat, p.coordinates[0].lon] : null, image: p.pageimage || null, item: p.pageprops && p.pageprops.wikibase_item || null, extract: p.extract || '' }; }
    if (rec.wiki && rec.wiki.item) {
      const w = await get('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids=' + rec.wiki.item);
      const c = w && w.entities[rec.wiki.item].claims, v = (k) => c && c[k] && c[k][0].mainsnak.datavalue && c[k][0].mainsnak.datavalue.value;
      if (c) rec.wd = { id: rec.wiki.item, coord: v('P625') ? [v('P625').latitude, v('P625').longitude] : null, commons: v('P373') || null, image: v('P18') || null };
    }
  }
  const o = await get('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=4&countrycodes=lk&q=' + encodeURIComponent(m.osm));
  rec.osm = (o || []).map(x => ({ name: x.display_name, lat: +x.lat, lon: +x.lon, type: x.category + '/' + x.type, district: x.address && (x.address.state_district || x.address.county) || '', province: x.address && x.address.state || '', id: x.osm_type + '/' + x.osm_id }));
  db[m.slug] = rec; fs.writeFileSync(OUT, JSON.stringify(db, null, 1));
  const km = (a, b) => a && b ? (Math.hypot((a[0] - b[0]) * 111, (a[1] - b[1]) * 110)).toFixed(1) : '-';
  const o0 = rec.osm[0] && [rec.osm[0].lat, rec.osm[0].lon];
  console.log(m.slug.padEnd(30), rec.wiki ? 'W' : '-', rec.wiki && rec.wiki.coord ? rec.wiki.coord.map(n => n.toFixed(4)).join(',') : '        -       ', '| osm', o0 ? o0.map(n => n.toFixed(4)).join(',') : '-', rec.osm[0] ? rec.osm[0].type : '', '| d', km(rec.wiki && rec.wiki.coord, o0));
  await sleep(1100);
}
