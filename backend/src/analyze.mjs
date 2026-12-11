// Itinerary analysis: reads the text of an uploaded itinerary and matches it against the destination
// catalogue, the activity list and recognisable dates. It only ever returns suggestions for the customer
// to review; nothing is applied or confirmed automatically, and nothing outside the catalogue is suggested.
import fs from 'node:fs';
import { find } from './db.mjs';
import { HttpError, isDate } from './util.mjs';
import { documentPath } from './uploads.mjs';

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms).unref())]);

export async function extractText(doc) {
  const file = documentPath(doc);
  try {
    if (doc.mime === 'application/pdf') {
      const { PDFParse } = await import('pdf-parse');
      const parser = new PDFParse({ data: fs.readFileSync(file), isEvalSupported: false });
      try { return (await withTimeout(parser.getText({ first: 40 }), 20000)).text || ''; } finally { await parser.destroy().catch(() => {}); }
    }
    if (doc.mime.includes('wordprocessingml')) {
      const mammoth = (await import('mammoth')).default;
      return (await mammoth.extractRawText({ path: file })).value || '';
    }
    if (doc.mime === 'text/plain') return fs.readFileSync(file, 'utf8');
  } catch { throw new HttpError(422, 'We could not read the text in this file. You can still attach it for our team to review.'); }
  throw new HttpError(422, 'Automatic analysis works with PDF, DOCX and TXT itineraries. This file will still be sent to our team.');
}

const norm = s => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’'`]/g, '').replace(/[^a-z0-9/:.,-]+/g, ' ').replace(/\s+/g, ' ').trim();
const GENERIC = / (national park|forest reserve|rock fortress|ancient city|cave temple|beach|falls|island|rock temple|botanical gardens?|royal botanical gardens|tea estate|temple|lake)$/;
const GENERIC2 = / (rock|tower|mountain range|mountain|village)$/;
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthIdx = m => MONTHS.findIndex(x => x.startsWith(m.slice(0, 3))) + 1;
const iso = (y, m, d) => { const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return isDate(s) && y >= 2020 && y <= 2100 ? s : null; };

export async function analyzeText(raw) {
  const text = norm(raw.slice(0, 400000));
  if (text.length < 20) throw new HttpError(422, 'This file has no readable text (it may be a scan). It will still be sent to our team.');

  // Destinations: full names first, then a shorter alias ("Yala" for "Yala National Park") when it is unambiguous.
  const dests = await find('destinations', { active: 1 }, { fields: ['id', 'name', 'region', 'image_url'] });
  const terms = [], aliasCount = {};
  for (const d of dests) {
    const full = norm(d.name.replace(/\(.*?\)/g, ''));
    let alias = full.replace(GENERIC, '');
    // Longer, distinctive names may also drop a trailing "Rock", "Tower" and similar ("Pidurangala" for "Pidurangala Rock").
    if (alias === full && full.replace(GENERIC2, '').length >= 7) alias = full.replace(GENERIC2, '');
    terms.push({ d, term: full });
    if (alias !== full && alias.length >= 4) { aliasCount[alias] = (aliasCount[alias] || 0) + 1; terms.push({ d, term: alias, alias: true }); }
  }
  const fullNames = new Set(terms.filter(t => !t.alias).map(t => t.term));
  const usable = terms.filter(t => !t.alias || (aliasCount[t.term] === 1 && !fullNames.has(t.term))).sort((a, b) => b.term.length - a.term.length);
  const taken = [], found = new Map();
  for (const { d, term } of usable) {
    const re = new RegExp(`(?<![a-z0-9])${reEsc(term)}(?![a-z0-9])`, 'g'); let m;
    while ((m = re.exec(text))) {
      const s = m.index, e = s + term.length;
      if (taken.some(([a, b]) => s < b && e > a)) continue;
      taken.push([s, e]);
      const f = found.get(d.id) || { id: d.id, name: d.name, region: d.region, image_url: d.image_url, mentions: 0, first: s };
      f.mentions++; f.first = Math.min(f.first, s); found.set(d.id, f);
    }
  }
  const destinations = [...found.values()].sort((a, b) => a.first - b.first).slice(0, 30).map(({ first, ...f }) => f);

  // Dates: only complete dates (with a year) are used.
  const dates = new Set(); let m;
  const mon = MONTHS.map(x => x.slice(0, 3) + '[a-z]*').join('|');
  for (const re of [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g]) while ((m = re.exec(text))) { const d = iso(+m[1], +m[2], +m[3]); if (d) dates.add(d); }
  const dmy = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${mon}),? (\\d{4})\\b`, 'g');
  while ((m = dmy.exec(text))) { const d = iso(+m[3], monthIdx(m[2]), +m[1]); if (d) dates.add(d); }
  const mdy = new RegExp(`\\b(${mon}) (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})\\b`, 'g');
  while ((m = mdy.exec(text))) { const d = iso(+m[3], monthIdx(m[1]), +m[2]); if (d) dates.add(d); }
  const num = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/g;
  while ((m = num.exec(text))) { const d = +m[2] > 12 ? iso(+m[3], +m[1], +m[2]) : iso(+m[3], +m[2], +m[1]); if (d) dates.add(d); }
  const sorted = [...dates].sort();

  const activities = [];
  for (const a of await find('activities', { active: 1 }, { sort: { sort: 1, id: 1 }, fields: ['id', 'name', 'keywords'] })) {
    const hits = (a.keywords || []).filter(k => new RegExp(`(?<![a-z])${reEsc(norm(k))}`).test(text));
    if (hits.length) activities.push({ id: a.id, name: a.name, matched: hits.slice(0, 4) });
  }
  return { destinations, activities, dates: sorted.slice(0, 20), arrival: sorted[0] || null, departure: sorted.length > 1 ? sorted[sorted.length - 1] : null, characters: text.length };
}
