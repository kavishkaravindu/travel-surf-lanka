// Administrator authentication: scrypt password hashes, server-side sessions, role-based permissions.
import crypto from 'node:crypto';
import { aggregate, col, remove, config } from './db.mjs';
import { HttpError } from './util.mjs';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
export function verifyPassword(password, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const a = Buffer.from(hash, 'hex'), b = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// What each role may do. 'read' on an area is implied by 'write'.
//  catalogue: packages, destinations, activities, vehicles, rates, services
//  bookings:  bookings, customers, documents, quotations, notes, status
//  finance:   payments and reports
//  settings:  business settings      users: team accounts
export const ROLES = {
  owner:   { catalogue: 'write', bookings: 'write', finance: 'write', settings: 'write', users: 'write' },
  manager: { catalogue: 'write', bookings: 'write', finance: 'write', settings: 'write', users: 'none' },
  agent:   { catalogue: 'read',  bookings: 'write', finance: 'read',  settings: 'none',  users: 'none' },
  viewer:  { catalogue: 'read',  bookings: 'read',  finance: 'read',  settings: 'none',  users: 'none' },
};
export const can = (user, area, level = 'read') => { const p = ROLES[user?.role]?.[area] || 'none'; return level === 'read' ? p !== 'none' : p === 'write'; };

const COOKIE = 'tsl_travel_admin', TTL_H = 12;
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const cookiePath = () => (config.basePath || '') + '/';

// Sessions are stored by token hash; MongoDB removes them by itself once expires_at has passed (TTL index).
export async function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url'), t = new Date();
  await col('sessions').insertOne({ token_hash: sha(token), user_id: userId, created_at: t, expires_at: new Date(t.getTime() + TTL_H * 3600e3) });
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=${cookiePath()}; HttpOnly; SameSite=Strict; Max-Age=${TTL_H * 3600}${config.secureCookies ? '; Secure' : ''}`);
}
export async function destroySession(req, res) {
  const token = readCookie(req);
  if (token) await remove('sessions', { token_hash: sha(token) });
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=${cookiePath()}; HttpOnly; SameSite=Strict; Max-Age=0`);
}
function readCookie(req) {
  const m = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  return m ? m.slice(COOKIE.length + 1) : null;
}
export async function currentUser(req) {
  const token = readCookie(req);
  if (!token || token.length > 200) return null;
  const [s] = await aggregate('sessions', [
    { $match: { token_hash: sha(token), expires_at: { $gt: new Date() } } },
    { $lookup: { from: 'users', localField: 'user_id', foreignField: 'id', as: 'u' } },
  ]);
  const u = s?.u?.[0];
  return u && u.active ? { id: u.id, email: u.email, name: u.name, role: u.role } : null;
}

/** Express middleware: signed-in administrator required. State-changing requests must also carry the
 *  X-Requested-With header, which browsers will not attach to cross-site form posts (CSRF defence on top of SameSite=Strict). */
export async function requireUser(req, res, next) {
  const user = await currentUser(req);
  if (!user) throw new HttpError(401, 'Please sign in.');
  if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-requested-with'] !== 'tsl-admin') throw new HttpError(403, 'Request blocked.');
  req.user = user; next();
}
export const need = (area, level = 'read') => (req, res, next) => can(req.user, area, level) ? next() : next(new HttpError(403, 'Your role does not allow this action.'));
