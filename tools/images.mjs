// Destination photographs from Wikimedia Commons, with licence and author recorded for each one.
//   node tools/images.mjs candidates   find candidate photos for every destination (cache/images.json)
//   node tools/images.mjs thumbs       download small previews of the candidates (cache/thumbs/)
//   node tools/images.mjs sheets       contact sheets for checking each photo by eye (cache/sheets/)
//   node tools/images.mjs final        download the chosen photos and write optimised WebP files to img/places/
// Choices live in tools/image-picks.json: { "slug": [candidate numbers] }. Without an entry the top three are used.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { MASTER } from './master.mjs';
const DIR = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(DIR), C = p => path.join(DIR, 'cache', p);
const UA = { 'User-Agent': 'TravelSiteBuild/1.0 (static site build script)' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJ = (f, d) => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d;
const research = readJ(C('research.json'), {}), IMG = C('images.json'), db = readJ(IMG, {}), picks = readJ(path.join(DIR, 'image-picks.json'), {});
const OK_LIC = /^(cc[ -]by(-sa)?[ -][1-4]\.\d|cc0|public domain|pd|cc by(-sa)? [1-4]\.\d)/i;
const BAD_NAME = /\b(map|logo|plan|diagram|sign|signboard|board|ticket|stamp|coat of arms|flag|locator|chart|graph|panorama|pano|notice|plaque|inscription|icon|banner)\b/i;
const strip = s => String(s || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
// Commons files are reachable through the Wikipedia API as a shared repository, which is far less rate-limited than commons.wikimedia.org itself.
const api = async q => { for (let i = 0; i < 6; i++) { try { const r = await fetch('https://en.wikipedia.org/w/api.php?format=json&' + q, { headers: UA }); if (r.ok) return await r.json(); await sleep(((+r.headers.get('retry-after') || 10) + 2) * 1000); } catch (e) { await sleep(4000); } } return null; };
const II = 'prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1280&iiextmetadatafilter=LicenseShortName|Artist|ImageDescription|Assessments';
const fromPages = (j, src) => Object.values((j && j.query && j.query.pages) || {}).filter(p => p.imageinfo).map(p => { const i = p.imageinfo[0], m = i.extmetadata || {}; return { file: p.title.replace(/^File:/, ''), src, w: i.width, h: i.height, mime: i.mime, thumb: i.thumburl, page: i.descriptionurl, license: strip(m.LicenseShortName && m.LicenseShortName.value), artist: strip(m.Artist && m.Artist.value).slice(0, 80), desc: strip(m.ImageDescription && m.ImageDescription.value).slice(0, 160), assess: m.Assessments ? m.Assessments.value : '' }; });
const usable = c => c.mime === 'image/jpeg' && c.w >= 900 && c.w / c.h >= 1.2 && c.w / c.h <= 2.1 && OK_LIC.test(c.license) && !BAD_NAME.test(c.file) && c.artist;
const score = (c, key) => ({ pageimage: 100, p18: 90, article: 70, search: 30 }[c.src]) + (key && c.file.toLowerCase().replace(/[^a-z]/g, '').includes(key) ? 25 : 0) + (c.assess ? 20 : 0) + Math.min(c.w, 4000) / 400 - Math.abs(c.w / c.h - 1.5) * 12;

async function candidates(only) {
  for (const m of MASTER) { if (only.length ? !only.includes(m.slug) : db[m.slug]) continue;
    const r = research[m.slug] || {}, list = [], seen = new Set(), add = cs => { for (const c of cs) if (!seen.has(c.file)) { seen.add(c.file); list.push(c); } };
    const lead = [...new Set([r.wiki && r.wiki.image, r.wd && r.wd.image].filter(Boolean))];
    if (lead.length) add(fromPages(await api(`action=query&titles=${encodeURIComponent(lead.map(f => 'File:' + f).join('|'))}&${II}`), 'pageimage'));
    if (r.wiki) add(fromPages(await api(`action=query&generator=images&gimlimit=50&titles=${encodeURIComponent(r.wiki.title)}&${II}`), 'article'));
    const q = m.search || m.name.replace(/(.*?)/g, '').replace(/,.*$/, '').trim(), key = q.toLowerCase().replace(/national park|forest reserve|beach|falls|temple|island|lake|rock|ancient city/g, '').replace(/[^a-z]/g, '');
    add(fromPages(await api(`action=query&generator=search&gsrnamespace=6&gsrlimit=40&gsrsearch=${encodeURIComponent(q + (/sri lanka/i.test(q) ? '' : ' Sri Lanka'))}&${II}`), 'search'));
    const good = list.filter(usable).map(c => ({ ...c, score: +score(c, key.length > 3 ? key : '').toFixed(1) })).sort((x, y) => y.score - x.score).slice(0, 8);
    db[m.slug] = good; fs.writeFileSync(IMG, JSON.stringify(db, null, 1));
    console.log(m.slug.padEnd(30), String(list.length).padStart(3), 'found', good.length, 'usable', good.map(c => c.src[0]).join('')); await sleep(400); }
}
async function dl(url, file) { if (fs.existsSync(file) && fs.statSync(file).size > 2000) return true;
  for (let i = 0; i < 6; i++) { try { const r = await fetch(url, { headers: UA }); if (r.ok) { fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); return true; } if (r.status === 404) return false; await sleep(r.status === 429 ? 20000 * (i + 1) : 3000); } catch (e) { await sleep(3000); } } return false; }
const small = c => c.thumb.includes('/1280px-') ? c.thumb.replace('/1280px-', '/500px-') : c.thumb;
async function thumbs(only) { fs.mkdirSync(C('thumbs'), { recursive: true });
  for (const m of MASTER) { if (only.length && !only.includes(m.slug)) continue; const cs = db[m.slug] || [];
    for (let i = 0; i < cs.length; i++) { const f = C(`thumbs/${m.slug}-${i}.jpg`); if (fs.existsSync(f)) continue; const ok = await dl(small(cs[i]), f); if (!ok) console.log('failed', m.slug, i); await sleep(350); } }
}
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
async function sheets(only) { fs.mkdirSync(C('sheets'), { recursive: true }); const TW = 240, TH = 160, ROWH = TH + 26, PER = 9, W = 8 * TW;
  const list = MASTER.filter(m => !only.length || only.includes(m.slug));
  for (let s = 0; s * PER < list.length; s++) { const rows = list.slice(s * PER, s * PER + PER), comp = [];
    for (let r = 0; r < rows.length; r++) { const m = rows[r], cs = db[m.slug] || [], pk = picks[m.slug];
      comp.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="24"><rect width="100%" height="100%" fill="#222"/><text x="6" y="17" font-family="Arial" font-size="15" fill="#fff">${esc(m.slug)} — ${esc(m.name)}  [${cs.map((c, i) => i + c.src[0]).join(' ')}]${pk ? '  picks: ' + pk.join(',') : ''}</text></svg>`), left: 0, top: r * ROWH });
      for (let i = 0; i < cs.length; i++) { const f = C(`thumbs/${m.slug}-${i}.jpg`); if (!fs.existsSync(f)) continue; try { comp.push({ input: await sharp(f).resize(TW - 4, TH, { fit: 'cover' }).jpeg().toBuffer(), left: i * TW, top: r * ROWH + 25 }); } catch (e) {} } }
    await sharp({ create: { width: W, height: rows.length * ROWH, channels: 3, background: '#555' } }).composite(comp).jpeg({ quality: 72 }).toFile(C(`sheets/sheet-${String(s + 1).padStart(2, '0')}.jpg`)); }
  console.log('sheets written');
}
async function final(only) { const out = path.join(ROOT, 'img', 'places'); fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(C('full'), { recursive: true }); const manifest = readJ(C('manifest.json'), {});
  for (const m of MASTER) { if (only.length && !only.includes(m.slug)) continue; const cs = db[m.slug] || [], pk = picks[m.slug] || cs.slice(0, 3).map((_, i) => i), res = [];
    for (let n = 0; n < pk.length; n++) { const c = typeof pk[n] === 'number' ? cs[pk[n]] : pk[n]; if (!c) continue; const key = c.file.replace(/[^\w.-]+/g, '_').slice(0, 120);
      const src = c.local ? path.join(ROOT, c.local) : C('full/' + key), base = `${m.slug}-${res.length + 1}`;
      if (!c.local && !(await dl(c.thumb, src))) { console.log('download failed', m.slug, c.file); continue; }
      try { const meta = await sharp(src).metadata(), big = await sharp(src).rotate().resize({ width: 1280, height: 860, fit: 'cover', withoutEnlargement: true }).webp({ quality: 74 }).toFile(path.join(out, base + '.webp'));
        await sharp(src).rotate().resize({ width: 520, height: 347, fit: 'cover' }).webp({ quality: 70 }).toFile(path.join(out, base + '-s.webp'));
        res.push({ file: base, w: big.width, h: big.height, credit: c.artist, license: c.license, source: c.page, title: c.file, desc: c.desc || '' }); if (!c.local) await sleep(400); } catch (e) { console.log('convert failed', m.slug, c.file, e.message); } }
    manifest[m.slug] = res; fs.writeFileSync(C('manifest.json'), JSON.stringify(manifest, null, 1)); console.log(m.slug.padEnd(30), res.length); }
}
const [cmd, ...only] = process.argv.slice(2);
await ({ candidates, thumbs, sheets, final }[cmd] || (() => console.log('usage: candidates | thumbs | sheets | final')))(only);
