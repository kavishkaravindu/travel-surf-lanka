// Customer-facing API. Nothing here returns supplier costs, margins or internal notes.
import express from 'express';
import { find, one, allSettings, contentVersion } from './db.mjs';
import { siteData } from './site.mjs';
import { publicQuote, guideOffer, customGuideOffer, billableDays } from './pricing.mjs';
import { activeGuides, availableGuides, GUIDE_TYPES } from './guides.mjs';
import { prepare, createBooking, createInquiry, packageViews, vehicleList, customerView, findForCustomer, respondToQuotation, STATUSES } from './bookings.mjs';
import { customerUpload, draftDocument, removeDocument, allowedExtensions } from './uploads.mjs';
import { extractText, analyzeText } from './analyze.mjs';
import { HttpError, limiter, int, str, oneOf, isDate, addDays } from './util.mjs';

export const router = express.Router();
const limit = (opts, msg) => { const ok = limiter(opts); return (req, res, next) => process.env.DISABLE_RATE_LIMITS === '1' || ok(req.ip) ? next() : next(new HttpError(429, msg || 'Too many requests. Please wait a minute and try again.')); };

router.get('/config', async (req, res) => {
  const s = await allSettings();
  res.json({
    company_name: s.company_name, contact_email: s.contact_email, contact_phone: s.contact_phone, whatsapp: s.whatsapp, main_site_url: s.main_site_url,
    currency: s.currency, display_currencies: s.display_currencies, min_lead_days: s.min_lead_days, max_travellers_custom: s.max_travellers_custom, inquiry_reply_hours: s.inquiry_reply_hours,
    child_policy: s.child_policy, terms: s.terms, payment_gateway: s.payment_gateway, payment_instructions: s.payment_instructions,
    vehicle_inclusions: s.vehicle_inclusions, vehicle_exclusions: s.vehicle_exclusions,
    upload: { max_mb: s.upload_max_mb, max_files: s.upload_max_files, extensions: allowedExtensions() }, statuses: STATUSES,
  });
});

// Open pages ask this every few seconds; when the version has moved they fetch their content again.
router.get('/sync', (req, res) => res.json({ v: contentVersion() }));
// Destinations and contact details edited in the admin dashboard, as the main website applies them.
router.get('/site', async (req, res) => res.json({ ...await siteData(), at: Date.now() }));

router.get('/packages', async (req, res) => res.json(await packageViews(await find('packages', { status: 'published' }, { sort: { featured: -1, sort: 1, id: 1 } }))));
router.get('/packages/:slug', async (req, res) => {
  const p = await one('packages', { slug: String(req.params.slug), status: 'published' });
  if (!p) throw new HttpError(404, 'This package is not available.');
  res.json((await packageViews([p]))[0]);
});

// Only the customer-safe fields are read from the database: prices yes, supplier costs never.
router.get('/destinations', async (req, res) => res.json(await find('destinations', { active: 1 }, { sort: { sort: 1, name: 1 }, fields: ['id', 'slug', 'name', 'category', 'region', 'district', 'summary', 'image_url', 'activities', 'typical_duration', 'best_time'] })));
router.get('/activities', async (req, res) => res.json(await find('activities', { active: 1 }, { sort: { sort: 1, id: 1 }, fields: ['id', 'code', 'name', 'description', 'keywords', 'unit', 'price'] })));
router.get('/vehicles', async (req, res) => res.json(await vehicleList()));
router.get('/services', async (req, res) => res.json(await find('services', { active: 1 }, { sort: { category: 1, sort: 1, id: 1 }, fields: ['id', 'code', 'name', 'description', 'category', 'unit', 'price', 'applies_to'] })));

// Live price for any of the three booking types. Same validation and pricing code as the final submission.
router.post('/quote', limit({ windowMs: 60000, max: 120 }), async (req, res) => {
  const p = await prepare(req.body || {});
  res.json({ ...publicQuote(p.priced, (await allSettings()).currency.code), start_date: p.startDate, end_date: p.endDate });
});

// Guides a customer can choose for a package trip: right type and language, free on the dates, each with its price.
router.post('/guides/available', limit({ windowMs: 60000, max: 120 }), async (req, res) => {
  const b = req.body || {};
  // Build your own tour: no package, the trip runs from the arrival date to the departure date.
  if (b.tour === 'custom') {
    const offer = customGuideOffer(await activeGuides());
    if (!offer) return res.json({ guides: [], languages: [], types: [] });
    const type = oneOf(b, 'guideType', offer.types, { def: offer.types[0], label: 'Guide type' }), language = str(b, 'guideLanguage', { max: 40, label: 'Guide language' });
    const from = isDate(b.startDate) ? b.startDate : null, to = from && isDate(b.endDate) && b.endDate >= from ? b.endDate : from;
    const people = Math.min(60, Math.max(1, (Number(b.adults) || 1) + (Number(b.children) || 0)));
    return res.json({ type, from, to, languages: offer.languages, types: offer.types,
      guides: await availableGuides({ type, language, from, to, days: from ? billableDays(from, to) : 1, people }) });
  }
  const pkg = await one('packages', { id: int(b, 'packageId', { min: 1, label: 'Package' }), status: 'published' });
  if (!pkg) throw new HttpError(404, 'This package is not available any more.');
  const offer = guideOffer(pkg, await allSettings(), await activeGuides());
  if (!offer || !offer.choose) return res.json({ guides: [], languages: [], types: [] });
  const type = oneOf(b, 'guideType', Object.keys(GUIDE_TYPES), { def: offer.types[0], label: 'Guide type' }), language = str(b, 'guideLanguage', { max: 40, label: 'Guide language' });
  const from = b.dateId ? (pkg.dates || []).find(d => d.id === Number(b.dateId))?.start_date || null : isDate(b.startDate) ? b.startDate : null;
  const people = Math.min(60, Math.max(1, (Number(b.adults) || 1) + (Number(b.children) || 0)));
  res.json({ type, from, to: from ? addDays(from, pkg.days - 1) : null, languages: offer.languages, types: offer.types,
    guides: await availableGuides({ type, language, from, to: from ? addDays(from, pkg.days - 1) : null, days: pkg.days, people }) });
});

router.post('/uploads', limit({ windowMs: 600000, max: 40 }, 'Too many uploads. Please wait a few minutes.'), async (req, res) => res.status(201).json(await customerUpload(req, res)));
router.delete('/uploads/:id', async (req, res) => { await removeDocument(await draftDocument(req)); res.json({ ok: true }); });
router.post('/uploads/:id/analyze', limit({ windowMs: 600000, max: 20 }), async (req, res) => {
  const doc = await draftDocument(req);
  res.json({ file: doc.original_name, ...await analyzeText(await extractText(doc)) });
});

router.post('/bookings', limit({ windowMs: 3600000, max: 12 }, 'You have sent several requests in a short time. Please wait a while or contact us directly.'), async (req, res) => {
  const out = await createBooking(req.body || {});
  res.status(out.duplicate ? 200 : 201).json(out);
});
// Trip planner on the main website: what to promise the visitor, and the inquiry itself (saved as a custom tour request).
router.get('/inquiries', async (req, res) => res.json({ reply_hours: Number((await allSettings()).inquiry_reply_hours) || 24 }));
router.post('/inquiries', limit({ windowMs: 3600000, max: 12 }, 'You have sent several inquiries in a short time. Please wait a while or contact us directly.'), async (req, res) => {
  const out = await createInquiry(req.body || {});
  res.status(out.duplicate ? 200 : 201).json(out);
});
const lookupLimit = limit({ windowMs: 600000, max: 20 }, 'Too many attempts. Please wait ten minutes and try again.');
router.post('/bookings/lookup', lookupLimit, async (req, res) => res.json(await customerView(await findForCustomer(req.body || {}))));
router.post('/bookings/respond', lookupLimit, async (req, res) => res.json(await respondToQuotation(req.body || {})));
