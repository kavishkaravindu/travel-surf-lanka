// Shared helpers: errors, input validation, dates, money.

export class HttpError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields; }
}
export const bad = (message, fields) => new HttpError(400, message, fields);

export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const nowIso = () => new Date().toISOString();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}
export const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
export function addDays(dateStr, n) { const d = new Date(dateStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }

// Field readers. Each throws a 400 carrying the field name so the UI can point at the input.
export function str(obj, key, { max = 200, min = 0, label = key } = {}) {
  let v = obj?.[key];
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(`${label} must be text.`, { [key]: 'Must be text.' });
  v = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  if (v.length < min) throw bad(min === 1 ? `${label} is required.` : `${label} is too short.`, { [key]: 'Required.' });
  if (v.length > max) throw bad(`${label} is too long (max ${max} characters).`, { [key]: `Max ${max} characters.` });
  return v;
}
export function int(obj, key, { min = 0, max = 1e6, label = key, def } = {}) {
  let v = obj?.[key];
  if ((v === undefined || v === null || v === '') && def !== undefined) return def;
  v = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof v !== 'number' || !Number.isInteger(v)) throw bad(`${label} must be a whole number.`, { [key]: 'Whole number required.' });
  if (v < min || v > max) throw bad(`${label} must be between ${min} and ${max}.`, { [key]: `Between ${min} and ${max}.` });
  return v;
}
export function num(obj, key, { min = 0, max = 1e9, label = key, def } = {}) {
  let v = obj?.[key];
  if ((v === undefined || v === null || v === '') && def !== undefined) return def;
  v = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw bad(`${label} must be a number.`, { [key]: 'Number required.' });
  if (v < min || v > max) throw bad(`${label} must be between ${min} and ${max}.`, { [key]: `Between ${min} and ${max}.` });
  return round2(v);
}
export function date(obj, key, { label = key, optional = false } = {}) {
  const v = obj?.[key];
  if ((v === undefined || v === null || v === '') && optional) return null;
  if (!isDate(v)) throw bad(`${label} must be a valid date.`, { [key]: 'Choose a valid date.' });
  return v;
}
export function oneOf(obj, key, values, { label = key, def } = {}) {
  const v = obj?.[key];
  if ((v === undefined || v === null || v === '') && def !== undefined) return def;
  if (!values.includes(v)) throw bad(`${label} is not a valid choice.`, { [key]: 'Choose one of the options.' });
  return v;
}
const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;
export function email(obj, key, { label = 'Email' } = {}) {
  const v = str(obj, key, { max: 160, min: 1, label }).toLowerCase();
  if (!EMAIL_RE.test(v)) throw bad(`${label} does not look like a valid email address.`, { [key]: 'Enter a valid email address.' });
  return v;
}
export function time(obj, key, { label = key } = {}) {
  const v = obj?.[key];
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad(`${label} must be a time (HH:MM).`, { [key]: 'Choose a time.' });
  return v;
}
export function strList(obj, key, { maxItems = 60, max = 300 } = {}) {
  const v = obj?.[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw bad(`${key} must be a list.`);
  return v.slice(0, maxItems).map(x => String(x ?? '').trim().slice(0, max)).filter(Boolean);
}
export function idList(obj, key, { maxItems = 60 } = {}) {
  const v = obj?.[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw bad(`${key} must be a list.`);
  const out = [...new Set(v.map(Number))];
  if (out.length > maxItems || out.some(x => !Number.isInteger(x) || x < 1)) throw bad(`${key} contains an invalid entry.`);
  return out;
}

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Small in-memory sliding-window limiter (single process).
export function limiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, a] of hits) if (!a.length || a[a.length - 1] < t - windowMs) hits.delete(k); }, 60000).unref();
  return key => {
    const t = Date.now(), a = (hits.get(key) || []).filter(x => x > t - windowMs);
    a.push(t); hits.set(key, a);
    return a.length <= max;
  };
}
export const parseJson = (s, fallback) => { try { return s == null || s === '' ? fallback : JSON.parse(s); } catch { return fallback; } };

/** A copy of obj with only the listed keys. */
export const pick = (obj, keys) => Object.fromEntries(keys.map(k => [k, obj[k]]));
/** Case-insensitive "contains" filter for a search box, with the text taken literally. */
export const contains = text => ({ $regex: String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' });

/** Whether an activity is possible at any of the given destinations: one of the activity's keywords (edited in the
 *  admin panel) must appear in a destination's name, category or list of things to do. An activity without keywords
 *  ("Other custom activities") fits everywhere. The booking site applies the same rule in custom.js. */
export function activityFits(activity, destinations) {
  const words = (activity.keywords || []).map(k => String(k).toLowerCase().trim()).filter(Boolean);
  if (!words.length) return true;
  return destinations.some(d => { const text = [d.name, d.category, ...(d.activities || [])].join(' ').toLowerCase(); return words.some(w => text.includes(w)); });
}
