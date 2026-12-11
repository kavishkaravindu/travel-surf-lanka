// Travel Surf Lanka: travel booking backend. One server provides the API (MongoDB behind it) and serves the two
// static front ends: the customer booking site (../frontend/travel-booking/public) and the admin dashboard (../admin).
// It shares nothing with the main website at runtime except a read-only link to the destination catalogue and photographs.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { openDb, closeDb, db, config, isDuplicate, allSettings } from './src/db.mjs';
import { seed } from './src/seed.mjs';
import { router as publicApi } from './src/public-api.mjs';
import { router as adminApi } from './src/admin-api.mjs';
import { mediaDir, sweepDrafts } from './src/uploads.mjs';
import { watchSite } from './src/site.mjs';
import { HttpError } from './src/util.mjs';

export function createApp() {
  const app = express(), r = express.Router();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  r.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
    next();
  });
  // The Trip planner on the main website runs on a different address, so browsers ask permission before posting an
  // inquiry. Only that one endpoint is opened, and only to the main website: MAIN_SITE_ORIGINS in .env (comma separated),
  // the "main website address" in Settings, and the local development address.
  // The main website also reads what was published for it from the admin dashboard (/api/site), read-only.
  r.use(['/api/inquiries', '/api/site'], async (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const fromSetting = await allSettings().then(s => { try { return new URL(s.main_site_url).origin; } catch { return ''; } });
      const allowed = [...String(process.env.MAIN_SITE_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000').split(',').map(x => x.trim()), fromSetting].filter(Boolean);
      // Development: the main site opened on this computer or the local network, on any port, or as a file ("null").
      const local = origin === 'null' || /^https?:\/\/(localhost|\[::1\]|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.:\/]+|[^:\/]+\.local)(:\d+)?$/.test(origin);
      if (allowed.includes(origin) || (local && process.env.NODE_ENV !== 'production')) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST'); res.setHeader('Access-Control-Max-Age', '600'); }
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });
  r.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); }, express.json({ limit: '200kb' }));
  r.get('/api/health', async (req, res) => { await db.command({ ping: 1 }); res.json({ ok: true, database: 'connected' }); });
  r.use('/api/admin', adminApi);
  r.use('/api', publicApi);
  r.use('/api', (req, res, next) => next(new HttpError(404, 'Not found.')));

  // Photographs: the main site's catalogue images (read-only) and images uploaded in the admin panel.
  const catImg = path.join(config.catalogueDir, 'img');
  if (fs.existsSync(catImg)) r.use('/media/catalogue', express.static(catImg, { maxAge: '7d', index: false, dotfiles: 'ignore' }));
  r.use('/media/uploads', express.static(mediaDir(), { maxAge: '7d', index: false, dotfiles: 'ignore' }));
  r.use('/admin', express.static(config.adminDir, { extensions: ['html'], dotfiles: 'ignore' }));
  r.use(express.static(config.frontendDir, { extensions: ['html'], dotfiles: 'ignore' }));

  r.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let status = err.status || err.statusCode || 500, message = err.message;
    if (err.type === 'entity.parse.failed') { status = 400; message = 'The request could not be read.'; }
    else if (err.type === 'entity.too.large') { status = 413; message = 'The request is too large.'; }
    else if (isDuplicate(err)) { status = 409; message = 'An entry with that code, slug, email or date already exists.'; }
    else if (!(err instanceof HttpError)) { if (status >= 500) { console.error(err); message = 'Something went wrong on our side. Please try again.'; } }
    if (req.path.startsWith('/api')) res.status(status).json({ error: message, fields: err.fields });
    else res.status(status).type('text').send(message);
  });

  if (config.basePath) app.get(config.basePath, (req, res, next) => req.originalUrl.split('?')[0] === config.basePath ? res.redirect(301, config.basePath + '/') : next());
  app.use(config.basePath || '/', r);
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(config.root, 'server.mjs')) {
  try { await openDb(); } catch (e) { console.error(`\nCould not connect to MongoDB: ${e.message}\nCheck MONGODB_URI in backend/.env and that this computer's IP address is allowed in Atlas (Network Access).\n`); process.exit(1); }
  await seed(); await sweepDrafts(); await watchSite();
  setInterval(() => sweepDrafts().catch(e => console.error(e)), 6 * 3600e3).unref();
  const server = createApp().listen(config.port, () => console.log(`Database:               MongoDB "${config.mongoDb}"\nTravel booking engine:  http://localhost:${config.port}${config.basePath}/\nTravel admin dashboard: http://localhost:${config.port}${config.basePath}/admin/`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => server.close(async () => { await closeDb(); process.exit(0); }));
}
