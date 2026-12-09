// Builds data/roads.js: Sri Lanka's main road network (expressways, A roads and B roads) from OpenStreetMap,
// simplified for the 3D trip planner. Run:  node tools/roads.mjs path/to/sri-lanka-latest.osm.pbf
// The extract comes from https://download.geofabrik.de/asia/sri-lanka.html (data © OpenStreetMap contributors, ODbL).
import fs from 'fs';
import zlib from 'zlib';
import path from 'path';
import { fileURLToPath } from 'url';

const src = process.argv[2];
if (!src) { console.error('Give the path of the .osm.pbf extract.'); process.exit(1); }
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'roads.js');
const CLS = { motorway: 0, trunk: 1, primary: 2, secondary: 3 };
const TOL = +process.argv[3] || .0025, MAXSEG = .012, Q = 1e4; // simplify to about 280 m, no straight longer than about 1.3 km

/* ---- a very small protobuf reader, enough for the OSM PBF format ---- */
function fields(buf, cb) { let p = 0; const n = buf.length;
  const vint = () => { let r = 0, m = 1, b; do { b = buf[p++]; r += (b & 127) * m; m *= 128; } while (b & 128); return r; };
  while (p < n) { const tag = vint(), f = Math.floor(tag / 8), wt = tag & 7;
    if (wt === 0) cb(f, vint()); else if (wt === 2) { const l = vint(); cb(f, buf.subarray(p, p + l)); p += l; } else if (wt === 5) p += 4; else if (wt === 1) p += 8; else throw new Error('wire type ' + wt); } }
function packed(buf, signed) { const out = []; let p = 0; const n = buf.length;
  while (p < n) { let r = 0, m = 1, b; do { b = buf[p++]; r += (b & 127) * m; m *= 128; } while (b & 128); out.push(signed ? (r % 2 ? -(r + 1) / 2 : r / 2) : r); } return out; }
function* blocks(file) { const fd = fs.openSync(file, 'r'), head = Buffer.alloc(4); let pos = 0;
  while (fs.readSync(fd, head, 0, 4, pos) === 4) { pos += 4; const hl = head.readUInt32BE(0), hb = Buffer.alloc(hl); fs.readSync(fd, hb, 0, hl, pos); pos += hl;
    let type = '', size = 0; fields(hb, (f, v) => { if (f === 1) type = v.toString(); else if (f === 3) size = v; });
    const bb = Buffer.alloc(size); fs.readSync(fd, bb, 0, size, pos); pos += size; if (type !== 'OSMData') continue;
    let data = null; fields(bb, (f, v) => { if (f === 1) data = v; else if (f === 3) data = zlib.inflateSync(v); }); if (data) yield data; }
  fs.closeSync(fd); }

/* ---- pass 1: the road ways ---- */
const ways = [], need = new Set();
for (const blk of blocks(src)) { const strs = [], groups = [];
  fields(blk, (f, v) => { if (f === 1) fields(v, (g, s) => { if (g === 1) strs.push(s.toString()); }); else if (f === 2) groups.push(v); });
  for (const g of groups) fields(g, (f, v) => { if (f !== 3) return; let keys, vals, refs;
    fields(v, (k, x) => { if (k === 2) keys = x; else if (k === 3) vals = x; else if (k === 8) refs = x; }); if (!keys || !refs) return;
    const ks = packed(keys), vs = packed(vals); let hw = null, area = false;
    ks.forEach((k, i) => { const key = strs[k]; if (key === 'highway') hw = strs[vs[i]]; else if (key === 'area' && strs[vs[i]] === 'yes') area = true; });
    if (!hw || area) return; const cls = CLS[hw.replace(/_link$/, '')]; if (cls === undefined) return;
    const ids = []; let id = 0; for (const d of packed(refs, true)) { id += d; ids.push(id); need.add(id); } if (ids.length > 1) ways.push({ cls, ids }); }); }
console.log('road ways', ways.length, 'nodes needed', need.size);

/* ---- pass 2: where those nodes are ---- */
const at = new Map();
for (const blk of blocks(src)) { const groups = []; let gran = 100, lat0 = 0, lon0 = 0;
  fields(blk, (f, v) => { if (f === 2) groups.push(v); else if (f === 17) gran = v; else if (f === 19) lat0 = v; else if (f === 20) lon0 = v; });
  for (const g of groups) fields(g, (f, v) => { if (f !== 2) return; let ids, lats, lons;
    fields(v, (k, x) => { if (k === 1) ids = x; else if (k === 8) lats = x; else if (k === 9) lons = x; }); if (!ids) return;
    const I = packed(ids, true), A = packed(lats, true), O = packed(lons, true); let id = 0, la = 0, lo = 0;
    for (let i = 0; i < I.length; i++) { id += I[i]; la += A[i]; lo += O[i]; if (need.has(id)) at.set(id, [1e-9 * (lon0 + gran * lo), 1e-9 * (lat0 + gran * la)]); } }); }
console.log('nodes found', at.size);

/* ---- split at junctions, keep the connected network, simplify ---- */
const uses = new Map(); for (const w of ways) { w.ids = w.ids.filter(id => at.has(id)); w.ids.forEach((id, i) => uses.set(id, (uses.get(id) || 0) + (i === 0 || i === w.ids.length - 1 ? 2 : 1))); }
let edges = [];
for (const w of ways) { let cur = [w.ids[0]]; for (let i = 1; i < w.ids.length; i++) { cur.push(w.ids[i]); if (uses.get(w.ids[i]) > 1 || i === w.ids.length - 1) { if (cur.length > 1) edges.push({ cls: w.cls, ids: cur }); cur = [w.ids[i]]; } } }
const par = new Map(), find = x => { let r = x; while (par.has(r) && par.get(r) !== r) r = par.get(r); let c = x; while (par.has(c) && par.get(c) !== r) { const n = par.get(c); par.set(c, r); c = n; } return r; };
for (const e of edges) { const a = e.ids[0], b = e.ids[e.ids.length - 1]; if (!par.has(a)) par.set(a, a); if (!par.has(b)) par.set(b, b); const ra = find(a), rb = find(b); if (ra !== rb) par.set(ra, rb); }
const km = e => { let s = 0; for (let i = 1; i < e.ids.length; i++) { const [x1, y1] = at.get(e.ids[i - 1]), [x2, y2] = at.get(e.ids[i]); s += Math.hypot((x2 - x1) * 110.5, (y2 - y1) * 111); } return s; };
const size = new Map(); for (const e of edges) { const r = find(e.ids[0]); size.set(r, (size.get(r) || 0) + km(e)); }
const main = [...size].sort((a, b) => b[1] - a[1])[0];
console.log('network pieces', size.size, '· main piece', Math.round(main[1]), 'km · left out', Math.round([...size.values()].reduce((a, b) => a + b, 0) - main[1]), 'km');
edges = edges.filter(e => find(e.ids[0]) === main[0]);
function simplify(P) { if (P.length < 3) return P; const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1; const st = [[0, P.length - 1]];
  while (st.length) { const [a, b] = st.pop(), [x1, y1] = P[a], [x2, y2] = P[b], dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy; let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { const u = l2 ? Math.max(0, Math.min(1, ((P[i][0] - x1) * dx + (P[i][1] - y1) * dy) / l2)) : 0, d = Math.hypot(P[i][0] - x1 - u * dx, P[i][1] - y1 - u * dy); if (d > md) { md = d; mi = i; } }
    if (md > TOL) { keep[mi] = 1; st.push([a, mi], [mi, b]); } }
  return P.filter((_, i) => keep[i]); }
const out = []; let pts = 0;
for (const e of edges) { const S = simplify(e.ids.map(id => at.get(id))), D = [S[0]];
  for (let i = 1; i < S.length; i++) { const [x1, y1] = S[i - 1], [x2, y2] = S[i], n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / MAXSEG)); for (let k = 1; k <= n; k++) D.push([x1 + (x2 - x1) * k / n, y1 + (y2 - y1) * k / n]); }
  const q = D.map(([x, y]) => [Math.round(x * Q), Math.round(y * Q)]).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]); if (q.length < 2) continue;
  const row = [e.cls, q[0][0], q[0][1]]; for (let i = 1; i < q.length; i++) row.push(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]); out.push(row); pts += q.length; }
const js = `// Sri Lanka main road network for the 3D trip planner. Generated by tools/roads.mjs from OpenStreetMap data (© OpenStreetMap contributors, ODbL).\n// Each row: road class (0 expressway, 1 trunk, 2 A road, 3 B road), first longitude and latitude times ${Q}, then steps to each next point.\nwindow.TSL_ROADS = ${JSON.stringify({ q: Q, e: out })};\n`;
fs.writeFileSync(OUT, js); console.log('roads', out.length, 'points', pts, '·', Math.round(js.length / 1024), 'KB ->', OUT);
