// Customer document uploads: validated by extension, size and file signature, stored outside the web root
// under random names, and only ever served back to signed-in administrators as downloads.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { find, one, count, insert, remove, config, allSettings } from './db.mjs';
import { HttpError, bad, nowIso } from './util.mjs';

export const uploadDir = () => { const d = path.join(config.storageDir, 'uploads'); fs.mkdirSync(d, { recursive: true }); return d; };
export const mediaDir = () => { const d = path.join(config.storageDir, 'media'); fs.mkdirSync(d, { recursive: true }); return d; };

const starts = (buf, ...bytes) => bytes.every((b, i) => buf[i] === b);
const isText = buf => !buf.includes(0);
// extension -> [mime to store, signature check on the first bytes]
export const DOC_TYPES = {
  pdf: ['application/pdf', b => b.subarray(0, 1024).includes('%PDF-')],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', b => starts(b, 0x50, 0x4b, 0x03, 0x04)],
  doc: ['application/msword', b => starts(b, 0xd0, 0xcf, 0x11, 0xe0)],
  jpg: ['image/jpeg', b => starts(b, 0xff, 0xd8, 0xff)],
  jpeg: ['image/jpeg', b => starts(b, 0xff, 0xd8, 0xff)],
  png: ['image/png', b => starts(b, 0x89, 0x50, 0x4e, 0x47)],
  webp: ['image/webp', b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'],
  txt: ['text/plain', isText],
  rtf: ['application/rtf', b => b.subarray(0, 5).toString('latin1') === '{\\rtf'],
};
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp'];
export const allowedExtensions = () => Object.keys(DOC_TYPES);

const extOf = name => path.extname(String(name)).slice(1).toLowerCase();
function cleanName(name) {
  // multer decodes multipart filenames as latin1; recover UTF-8, then drop any path and control characters.
  let n = Buffer.from(String(name), 'latin1').toString('utf8');
  if (n.includes('�')) n = String(name);
  return path.basename(n.replace(/\\/g, '/')).replace(/[\u0000-\u001f<>:"|?*]/g, '').slice(-120) || 'document';
}

function receive(req, res, { dir, maxMb, exts }) {
  const upload = multer({
    storage: multer.diskStorage({ destination: dir, filename: (rq, f, cb) => cb(null, crypto.randomBytes(16).toString('hex') + '.' + extOf(f.originalname)) }),
    limits: { fileSize: maxMb * 1024 * 1024, files: 1, fields: 5 },
    fileFilter: (rq, f, cb) => exts.includes(extOf(f.originalname)) ? cb(null, true) : cb(bad(`"${cleanName(f.originalname)}" is not an accepted file type. Accepted: ${exts.map(e => e.toUpperCase()).join(', ')}.`)),
  }).single('file');
  return new Promise((resolve, reject) => upload(req, res, err => {
    if (err) return reject(err.code === 'LIMIT_FILE_SIZE' ? new HttpError(413, `That file is larger than the ${maxMb} MB limit.`) : err instanceof HttpError ? err : bad('The upload could not be read. Please try again.'));
    if (!req.file) return reject(bad('No file was received.'));
    const ext = extOf(req.file.originalname), fd = fs.openSync(req.file.path, 'r'), head = Buffer.alloc(4096);
    const n = fs.readSync(fd, head, 0, 4096, 0); fs.closeSync(fd);
    if (req.file.size === 0 || !DOC_TYPES[ext][1](head.subarray(0, n))) {
      fs.rmSync(req.file.path, { force: true });
      return reject(bad(`"${cleanName(req.file.originalname)}" does not look like a valid ${ext.toUpperCase()} file.`));
    }
    resolve({ stored: req.file.filename, original: cleanName(req.file.originalname), mime: DOC_TYPES[ext][0], size: req.file.size });
  }));
}

const tokenOk = t => typeof t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(t);

/** Customer upload during a booking form. The file belongs to the form's draft token until the booking is submitted. */
export async function customerUpload(req, res) {
  const token = req.headers['x-draft-token'];
  if (!tokenOk(token)) throw bad('Missing upload session. Please reload the page.');
  if (await one('bookings', { idempotency_key: token }, { fields: ['id'] })) throw new HttpError(409, 'This request has already been submitted.');
  const s = await allSettings(), maxFiles = Number(s.upload_max_files) || 8;
  if (await count('documents', { draft_token: token }) >= maxFiles) throw bad(`You can attach up to ${maxFiles} files.`);
  const f = await receive(req, res, { dir: uploadDir(), maxMb: Number(s.upload_max_mb) || 10, exts: allowedExtensions() });
  const { id } = await saveDocument(f, { booking_id: null, draft_token: token, uploaded_by: 'customer' });
  return { id, name: f.original, size: f.size, mime: f.mime };
}
// The file is already on disk when its record is written; if the record cannot be saved the file is removed again.
async function saveDocument(f, extra) {
  try { return await insert('documents', { ...extra, original_name: f.original, stored_name: f.stored, mime: f.mime, size: f.size, created_at: nowIso() }); }
  catch (e) { fs.rmSync(path.join(uploadDir(), f.stored), { force: true }); throw e; }
}
export async function draftDocument(req) {
  const token = req.headers['x-draft-token'], id = Number(req.params.id);
  const d = tokenOk(token) && Number.isInteger(id) && await one('documents', { id, draft_token: token, booking_id: null });
  if (!d) throw new HttpError(404, 'File not found.');
  return d;
}
export async function removeDocument(d) {
  await remove('documents', { id: d.id });
  fs.rmSync(path.join(uploadDir(), path.basename(d.stored_name)), { force: true });
}
export const documentPath = d => path.join(uploadDir(), path.basename(d.stored_name));

export async function adminUpload(req, res, bookingId, user) {
  const f = await receive(req, res, { dir: uploadDir(), maxMb: 25, exts: allowedExtensions() });
  const { id } = await saveDocument(f, { booking_id: bookingId, draft_token: null, uploaded_by: user.name });
  return { id, name: f.original, size: f.size };
}
/** Administrator image upload for package covers, destinations and vehicles. Served publicly from media/uploads/. */
export async function adminImage(req, res) {
  const f = await receive(req, res, { dir: mediaDir(), maxMb: 8, exts: IMAGE_EXT });
  return { url: 'media/uploads/' + f.stored };
}

/** Deletes uploads from booking forms that were abandoned more than two days ago. */
export async function sweepDrafts() {
  const cutoff = new Date(Date.now() - 48 * 3600e3).toISOString();
  for (const d of await find('documents', { booking_id: null, created_at: { $lt: cutoff } })) await removeDocument(d);
}
