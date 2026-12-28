import express from 'express';
import crypto from 'node:crypto';
import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import config from '../config.js';

// Nothing is stored here: bookings live in the visitor's browser (public/store.js).
// So slot capacity can only be checked in the browser.

// ---------- dates (all handled as YYYY-MM-DD strings in the configured time zone) ----------

function localStamp(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const addDays = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const earliestStamp = () => localStamp(new Date(Date.now() + config.noticeHours * 36e5));
const hasNotice = (date, slot) => `${date}T${config.slots[slot].start}` >= earliestStamp();

// ---------- validation and pricing ----------

const text = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function readItems(body, errors) {
  const items = {};
  let count = 0;
  for (const key of Object.keys(config.items)) {
    const q = body.items?.[key] ?? 0;
    if (!Number.isInteger(q) || q < 0 || q > config.maxQuantityPerItem) {
      errors.items = `Quantities must be whole numbers from 0 to ${config.maxQuantityPerItem}.`;
    } else if (q > 0) {
      items[key] = q;
      count += q;
    }
  }
  if (!count) errors.items ||= 'Add at least one item.';
  return items;
}

function price(items, collectionDate, returnDate) {
  const months = collectionDate && returnDate
    ? Math.max(1, Math.ceil(daysBetween(collectionDate, returnDate) / config.daysPerMonth))
    : null;
  const lines = Object.entries(items).map(([key, quantity]) => {
    const { label, pricePerMonth } = config.items[key];
    return { key, label, quantity, pricePerMonth, total: quantity * pricePerMonth * (months || 1) };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.total, 0);
  const total = months && lines.length ? Math.max(subtotal, config.minimumCharge) : subtotal;
  return { months, lines, subtotal, total, minimumApplied: total > subtotal };
}

// Checks steps 1..upTo, so the browser can validate each screen with the same rules.
function validate(body, upTo = 4) {
  const errors = {};
  const b = {
    name: text(body.name, 100),
    email: text(body.email, 150).toLowerCase(),
    phone: text(body.phone, 30),
    university: text(body.university, 100),
    address: text(body.address, 300),
  };
  if (b.name.length < 2) errors.name = 'Enter your name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) || !b.email.endsWith(config.studentEmailSuffix)) {
    errors.email = config.studentEmailSuffix
      ? `Enter your student email (ending ${config.studentEmailSuffix}).`
      : 'Enter a valid email address.';
  }
  if (!/^\+?[\d ()-]{7,20}$/.test(b.phone) || b.phone.replace(/\D/g, '').length < 7) errors.phone = 'Enter a valid phone number.';
  if (b.university.length < 2) errors.university = 'Enter your university.';
  if (b.address.length < 5) errors.address = 'Enter your hall or flat address.';

  if (upTo >= 2) {
    b.items = readItems(body, errors);
    b.otherDescription = b.items.other ? text(body.otherDescription, 300) : '';
    if (b.items.other && b.otherDescription.length < 3) errors.otherDescription = 'Describe your other item(s).';
  }
  if (upTo >= 3) {
    b.collectionDate = body.collectionDate;
    b.slot = body.slot;
    if (!isDate(b.collectionDate)) errors.collectionDate = 'Choose a collection date.';
    else if (!Object.hasOwn(config.slots, b.slot)) errors.slot = 'Choose a time slot.';
    else if (!hasNotice(b.collectionDate, b.slot)) errors.collectionDate = `Collection needs ${config.noticeHours} hours' notice.`;
  }
  if (upTo >= 4) {
    b.returnDate = body.returnDate;
    b.returnAddress = body.sameAddress === true ? b.address : text(body.returnAddress, 300);
    if (!isDate(b.returnDate)) errors.returnDate = 'Choose a return date.';
    else if (isDate(b.collectionDate) && b.returnDate <= b.collectionDate) errors.returnDate = 'Return must be after collection.';
    if (b.returnAddress.length < 5) errors.returnAddress = 'Enter a return address.';
  }
  return { errors, booking: b };
}

// ---------- public API ----------

const app = express();
app.use(express.json({ limit: '20kb' }));

app.get('/api/config', (req, res) => {
  const { siteName, items, slots, minimumCharge, maxQuantityPerItem, noticeHours, daysPerMonth } = config;
  res.json({ siteName, items, slots, minimumCharge, maxQuantityPerItem, noticeHours, daysPerMonth });
});

// Dates and slots that are too soon to book. Full slots are added by the browser.
app.get('/api/availability', (req, res) => {
  const today = localStamp(new Date()).slice(0, 10);
  const earliest = earliestStamp().slice(0, 10);
  const unavailable = {};
  for (let d = today; d <= earliest; d = addDays(d, 1)) {
    for (const slot of Object.keys(config.slots)) {
      if (!hasNotice(d, slot)) (unavailable[d] ||= []).push(slot);
    }
  }
  res.json({ today, unavailable });
});

// Running price summary. Ignores incomplete or invalid parts.
app.post('/api/quote', (req, res) => {
  const body = req.body || {};
  const items = readItems(body, {});
  const c = isDate(body.collectionDate) ? body.collectionDate : null;
  const r = c && isDate(body.returnDate) && body.returnDate > c ? body.returnDate : null;
  res.json(price(items, c, r));
});

app.post('/api/validate/:step', (req, res) => {
  const step = Number(req.params.step);
  if (![1, 2, 3, 4].includes(step)) return res.status(404).end();
  const { errors } = validate(req.body || {}, step);
  res.status(Object.keys(errors).length ? 400 : 200).json({ errors });
});

// Validates and prices the booking, then hands it back for the browser to save.
app.post('/api/bookings', (req, res) => {
  const { errors, booking: b } = validate(req.body || {});
  if (Object.keys(errors).length) return res.status(400).json({ errors });
  const quote = price(b.items, b.collectionDate, b.returnDate);
  const reference = `SSD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  console.log([
    '', '----- SIMULATED EMAIL (not sent) -----',
    `To: ${b.email}`,
    `Subject: Your ${config.siteName} booking ${reference}`,
    '',
    `Hi ${b.name}, your booking is confirmed.`,
    `Items: ${quote.lines.map((l) => `${l.quantity} x ${l.label}`).join(', ')}`,
    `Collection: ${b.collectionDate}, ${config.slots[b.slot].label}, ${b.address}`,
    `Return: ${b.returnDate}, ${b.returnAddress}`,
    `Total: £${(quote.total / 100).toFixed(2)} (${quote.months} month(s))`,
    '--------------------------------------', '',
  ].join('\n'));

  res.status(201).json({
    reference, created_at: new Date().toISOString(), status: 'booked', paid: false,
    name: b.name, email: b.email, phone: b.phone, university: b.university, address: b.address,
    items: quote.lines.map((l) => `${l.quantity} x ${l.label}`).join(', '), other_description: b.otherDescription,
    collection_date: b.collectionDate, slot: b.slot, return_date: b.returnDate, return_address: b.returnAddress,
    months: quote.months, total_pence: quote.total,
  });
});

// Simulated payment: no card details, no money.
app.post('/api/bookings/:reference/pay', (req, res) => {
  console.log(`SIMULATED PAYMENT for ${String(req.params.reference).slice(0, 20)} (no money taken)`);
  res.json({ paid: true });
});

// ---------- admin ----------

const sha = (s) => crypto.createHash('sha256').update(s).digest();

function requireAdmin(req, res, next) {
  const expected = env.ADMIN_PASSWORD;
  if (!expected) return res.status(503).send('Admin is disabled. Set the ADMIN_PASSWORD secret.');
  const decoded = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
  const given = decoded.slice(decoded.indexOf(':') + 1);
  if (decoded.includes(':') && crypto.timingSafeEqual(sha(given), sha(expected))) return next();
  res.set('WWW-Authenticate', 'Basic realm="Admin"').status(401).send('Password required.');
}

const admin = express.Router();
admin.use(requireAdmin);
const asset = async (req, res) => {
  const pathname = req.baseUrl === '/admin' && req.path === '/' ? '/admin/' : req.originalUrl;
  const found = await env.ASSETS.fetch(new URL(pathname, 'https://assets.local'));
  res.status(found.status).type(found.headers.get('content-type') || 'text/plain').send(Buffer.from(await found.arrayBuffer()));
};
admin.get(['/', '/admin.js'], asset);
app.use('/admin', admin);

app.get('/{*path}', asset);

app.listen(3000);
export default httpServerHandler({ port: 3000 });
