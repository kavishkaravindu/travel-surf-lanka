// Outgoing email. Nothing is sent, and nothing is reported as sent, unless an SMTP server is configured in .env:
//   SMTP_HOST, SMTP_PORT (587 by default), SMTP_USER, SMTP_PASS, MAIL_FROM (optional, e.g. "Travel Surf Lanka <info@example.com>")
// MAIL_TEST_FILE is for the automated tests only: messages are written to that file instead of being sent.
import fs from 'node:fs';
import nodemailer from 'nodemailer';
import { allSettings } from './db.mjs';
import { HttpError } from './util.mjs';

let transport = null;
export const mailReady = () => !!(process.env.SMTP_HOST || process.env.MAIL_TEST_FILE);

function getTransport() {
  if (transport) return transport;
  if (process.env.MAIL_TEST_FILE) return transport = nodemailer.createTransport({ jsonTransport: true });
  const port = Number(process.env.SMTP_PORT) || 587;
  return transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined });
}

/** Sends one plain-text email. Throws when email is not set up or the mail server refuses the message. */
export async function sendMail({ to, subject, text }) {
  if (!mailReady()) throw new HttpError(409, 'Email sending is not set up on this server yet. Add the SMTP settings to backend/.env, or send the message from your own email app.');
  const s = await allSettings();
  const from = process.env.MAIL_FROM || (process.env.SMTP_USER ? `"${String(s.company_name).replace(/["\\]/g, '')}" <${process.env.SMTP_USER}>` : s.contact_email);
  if (!from) throw new HttpError(409, 'No sender address is set. Add MAIL_FROM to backend/.env or a contact email in Settings.');
  try {
    const info = await getTransport().sendMail({ from, to, subject, text, replyTo: s.contact_email || undefined });
    if (process.env.MAIL_TEST_FILE) fs.appendFileSync(process.env.MAIL_TEST_FILE, info.message + '\n');
  } catch (e) {
    console.error('Email could not be sent:', e.message);
    throw new HttpError(502, 'The mail server did not accept the message. Check the SMTP settings in backend/.env and try again.');
  }
}
