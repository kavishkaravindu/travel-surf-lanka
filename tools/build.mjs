// Assembles data/destinations.js (the destination database the site loads) and validates it.
//   node tools/build.mjs
// Inputs: tools/master.mjs (names, categories, provinces), tools/coords.mjs (verified pins),
//         data/content/*.json (written descriptions), tools/cache/manifest.json (photographs and credits),
//         tools/cache/research.json (source links).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MASTER, ALIASES } from './master.mjs';
import { COORDS } from './coords.mjs';
const DIR = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(DIR);
const readJ = (f, d) => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d;
const research = readJ(path.join(DIR, 'cache', 'research.json'), {}), manifest = readJ(path.join(DIR, 'cache', 'manifest.json'), {});
const content = {}; const cdir = path.join(ROOT, 'data', 'content');
for (const f of fs.readdirSync(cdir).filter(f => f.endsWith('.json')).sort()) Object.assign(content, readJ(path.join(cdir, f), {}));

const CATS = ['beach', 'wildlife', 'hiking', 'waterfall', 'culture', 'adventure', 'tea', 'lakes', 'islands', 'gardens'];
const PROVINCES = ['Western', 'Central', 'Southern', 'Northern', 'Eastern', 'North Central', 'North Western', 'Uva', 'Sabaragamuwa'];
const TAGS = ['Surfing', 'Swimming', 'Snorkelling', 'Diving', 'Whale watching', 'Dolphin watching', 'Kitesurfing', 'Boating', 'Kayaking', 'White-water rafting', 'Canyoning', 'Ziplining', 'Trekking', 'Hiking', 'Camping', 'Cycling', 'Safari', 'Birdwatching', 'Turtle watching', 'Wildlife watching', 'Photography', 'Temple visit', 'Heritage walk', 'Tea tasting', 'Train journey', 'Fishing', 'Picnicking', 'Sunset viewing', 'Waterfall bathing', 'Rock climbing'];
// The 16 featured places keep their own long-form pages in index.html; the database adds what those pages lack.
const FEATURED = {
  negombo: ['West Coast', ['Boating', 'Swimming', 'Fishing', 'Cycling']], tangalle: ['South Coast', ['Swimming', 'Turtle watching', 'Kayaking', 'Birdwatching']], hiriketiya: ['South Coast', ['Surfing', 'Swimming', 'Snorkelling']],
  mirissa: ['South Coast', ['Whale watching', 'Dolphin watching', 'Surfing', 'Snorkelling', 'Swimming', 'Sunset viewing']], weligama: ['South Coast', ['Surfing', 'Swimming']], unawatuna: ['South Coast', ['Swimming', 'Snorkelling', 'Diving']],
  hikkaduwa: ['South Coast', ['Snorkelling', 'Surfing', 'Diving', 'Turtle watching']], 'madu-river': ['South Coast', ['Boating', 'Birdwatching', 'Wildlife watching']], yala: ['South East', ['Safari', 'Wildlife watching', 'Birdwatching', 'Photography']],
  wilpattu: ['North West', ['Safari', 'Wildlife watching', 'Birdwatching', 'Photography']], minneriya: ['Cultural Triangle', ['Safari', 'Wildlife watching', 'Birdwatching', 'Photography']], kaudulla: ['Cultural Triangle', ['Safari', 'Wildlife watching', 'Birdwatching', 'Photography']],
  udawalawe: ['Sabaragamuwa', ['Safari', 'Wildlife watching', 'Birdwatching', 'Photography']], sigiriya: ['Cultural Triangle', ['Hiking', 'Heritage walk', 'Photography']], ambuluwawa: ['Kandy and surrounds', ['Hiking', 'Photography']], 'nine-arch': ['Hill Country', ['Hiking', 'Train journey', 'Photography']],
};
const AKA = { 'adams-peak': 'Sri Pada Samanala Kanda', 'delft-island': 'Neduntheevu Neduntivu', 'swami-rock': "Koneswaram temple Lover's Leap", 'temple-of-the-tooth': 'Sri Dalada Maligawa Kandy', 'bible-rock': 'Bathalegala', 'charty-beach': 'Chatty Beach Chaddy Saddi Velanai', 'kankesanthurai-beach': 'KKS', 'st-clairs-tea-estate': 'Tea Castle Mlesna', 'gartmore-falls': 'Sri Pada Falls', 'madu-river': 'Madu Ganga Balapitiya boat safari', 'batticaloa-lagoon': 'Kallady bridge singing fish', 'kudawella-beach': 'Hummanaya blowhole', 'nagadeepa-temple': 'Nagadipa Nainativu', 'anuradhapura': 'Sri Maha Bodhi', 'gregory-lake': 'Lake Gregory', 'aukana-buddha': 'Avukana', 'diyasaru-park': 'Thalawathugoda wetland', 'dickwella-beach': 'Dikwella', 'kanneliya': 'KDN rainforest' };
for (const [name, slug] of Object.entries(ALIASES)) AKA[slug] = ((AKA[slug] || '') + ' ' + name).trim();

const problems = [], out = [], seen = new Set();
const tidy = s => String(s).replace(/\s+/g, ' ').replace(/\s*—\s*/g, ', ').trim();
for (const m of MASTER) {
  if (seen.has(m.slug)) problems.push('duplicate slug ' + m.slug); seen.add(m.slug);
  if (!CATS.includes(m.cat) || m.cats.some(c => !CATS.includes(c))) problems.push('bad category ' + m.slug);
  if (!PROVINCES.includes(m.province)) problems.push('bad province ' + m.slug);
  const c = COORDS[m.slug], r = research[m.slug] || {}, f = FEATURED[m.slug], t = content[m.slug], rec = { slug: m.slug, name: m.name, cat: m.cat, cats: m.cats, province: m.province, district: m.district };
  if (AKA[m.slug]) rec.aka = AKA[m.slug];
  if (c) { const [lat, lon, pin, src, zoom] = c; if (!(lat > 5.85 && lat < 9.9 && lon > 79.45 && lon < 81.95)) problems.push('coordinate outside Sri Lanka ' + m.slug); Object.assign(rec, { lat, lon, pin, zoom, pinSource: src }); }
  if (f) { rec.region = f[0]; rec.activities = f[1]; }
  else if (t) { for (const k of ['intro', 'best', 'duration', 'travel', 'access', 'region']) if (t[k]) rec[k] = tidy(t[k]);
    rec.desc = (Array.isArray(t.desc) ? t.desc : [t.desc]).filter(Boolean).map(tidy); rec.highlights = (t.highlights || []).map(tidy); rec.todo = (t.todo || []).map(tidy); rec.tips = (t.tips || []).map(tidy);
    rec.activities = (t.activities || []).filter(a => TAGS.includes(a)); const bad = (t.activities || []).filter(a => !TAGS.includes(a)); if (bad.length) problems.push(`unknown activity tag ${m.slug}: ${bad.join(', ')}`);
    if (!rec.intro || !rec.desc.length) problems.push('no description ' + m.slug);
    if (/\b(Rs\.?|LKR|USD|\$\s?\d|rupees)\b/i.test(JSON.stringify(t))) problems.push('mentions a price ' + m.slug); }
  else problems.push('no content yet ' + m.slug);
  rec.images = (manifest[m.slug] || []).map((im, i) => ({ file: im.file, w: im.w, h: im.h, alt: `${m.name}, ${m.district} District, Sri Lanka${i ? ` (photograph ${i + 1})` : ''}`, credit: im.credit, license: im.license, source: im.source }));
  if (!rec.images.length) problems.push('no photograph ' + m.slug);
  rec.sources = [];
  if (r.wiki) rec.sources.push({ label: 'Wikipedia: ' + r.wiki.title, url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(r.wiki.title.replace(/ /g, '_')) });
  if (r.wd && r.wd.commons) rec.sources.push({ label: 'Wikimedia Commons: ' + r.wd.commons, url: 'https://commons.wikimedia.org/wiki/Category:' + encodeURIComponent(r.wd.commons.replace(/ /g, '_')) });
  if (c) rec.sources.push({ label: 'Map position: ' + ({ osm: 'OpenStreetMap', wiki: 'Wikipedia coordinates', both: 'OpenStreetMap and Wikipedia' }[c[3]]), url: `https://www.openstreetmap.org/?mlat=${c[0]}&mlon=${c[1]}#map=15/${c[0]}/${c[1]}` });
  out.push(rec);
}
fs.writeFileSync(path.join(ROOT, 'data', 'destinations.js'), '// Travel Surf Lanka destination database. Generated by tools/build.mjs: edit the sources there, then rebuild.\nwindow.TSL_PLACES = ' + JSON.stringify(out) + ';\n');
const by = k => Object.entries(out.reduce((a, r) => (a[r[k]] = (a[r[k]] || 0) + 1, a), {})).map(([a, b]) => `${a} ${b}`).join(', ');
console.log(`${out.length} destinations written (${out.filter(r => r.lat).length} pinned, ${out.filter(r => r.images.length).length} with photographs, ${out.reduce((n, r) => n + r.images.length, 0)} photographs)`);
console.log('by category:', by('cat')); console.log('by province:', by('province'));
console.log(problems.length ? 'PROBLEMS:\n  ' + problems.join('\n  ') : 'no problems found');
