const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1'; // localhost only
const STATUSES = ['booked', 'collected', 'in storage', 'returned'];

const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, 'bookings.db'));
db.exec(`CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked',
  paid INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  university TEXT NOT NULL,
  address TEXT NOT NULL,
  items TEXT NOT NULL,
  other_description TEXT NOT NULL,
  collection_date TEXT NOT NULL,
  slot TEXT NOT NULL,
  return_date TEXT NOT NULL,
  return_address TEXT NOT NULL,
  months INTEGER NOT NULL,
  total_pence INTEGER NOT NULL
)`);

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

const countSlot = db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE collection_date = ? AND slot = ?');
const slotFull = (date, slot) => countSlot.get(date, slot).n >= config.slots[slot].capacity;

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
    errors.email = `Enter your student email (ending ${config.studentEmailSuffix}).`;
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
    else if (slotFull(b.collectionDate, b.slot)) errors.slot = 'That slot is now full. Choose another.';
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
app.use('/vendor/flatpickr', express.static(path.join(__dirname, 'node_modules/flatpickr/dist')));

app.get('/api/config', (req, res) => {
  const { siteName, items, slots, minimumCharge, maxQuantityPerItem, noticeHours, daysPerMonth } = config;
  res.json({ siteName, items, slots, minimumCharge, maxQuantityPerItem, noticeHours, daysPerMonth });
});

// Which dates and slots can be collected on, for the next year.
app.get('/api/availability', (req, res) => {
  const today = localStamp(new Date()).slice(0, 10);
  const full = db.prepare('SELECT collection_date AS date, slot, COUNT(*) AS n FROM bookings WHERE collection_date >= ? GROUP BY date, slot')
    .all(today)
    .filter((r) => r.n >= (config.slots[r.slot]?.capacity ?? 0));
  const unavailable = {}; // date -> slots that cannot be booked
  for (const { date, slot } of full) (unavailable[date] ||= []).push(slot);
  const earliest = earliestStamp().slice(0, 10);
  for (let d = today; d <= earliest; d = addDays(d, 1)) {
    for (const slot of Object.keys(config.slots)) {
      if (!hasNotice(d, slot) && !unavailable[d]?.includes(slot)) (unavailable[d] ||= []).push(slot);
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

// Everything from the check to the insert is synchronous, so one server process cannot overbook a slot.
app.post('/api/bookings', (req, res) => {
  const { errors, booking: b } = validate(req.body || {});
  if (Object.keys(errors).length) return res.status(400).json({ errors });
  const quote = price(b.items, b.collectionDate, b.returnDate);
  const reference = `SSD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  db.prepare(`INSERT INTO bookings (reference, created_at, name, email, phone, university, address, items,
    other_description, collection_date, slot, return_date, return_address, months, total_pence)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    reference, new Date().toISOString(), b.name, b.email, b.phone, b.university, b.address, JSON.stringify(b.items),
    b.otherDescription, b.collectionDate, b.slot, b.returnDate, b.returnAddress, quote.months, quote.total);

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

  res.status(201).json({ reference, total: quote.total });
});

// Simulated payment: no card details, no money.
app.post('/api/bookings/:reference/pay', (req, res) => {
  const r = db.prepare('UPDATE bookings SET paid = 1 WHERE reference = ?').run(req.params.reference);
  if (!r.changes) return res.status(404).json({ error: 'Booking not found.' });
  console.log(`SIMULATED PAYMENT for ${req.params.reference} (no money taken)`);
  res.json({ paid: true });
});

// ---------- admin ----------

const sha = (s) => crypto.createHash('sha256').update(s).digest();

function requireAdmin(req, res, next) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return res.status(503).send('Admin is disabled. Set ADMIN_PASSWORD and restart.');
  const decoded = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
  const given = decoded.slice(decoded.indexOf(':') + 1);
  if (decoded.includes(':') && crypto.timingSafeEqual(sha(given), sha(expected))) return next();
  res.set('WWW-Authenticate', 'Basic realm="Admin"').status(401).send('Password required.');
}

function listBookings(date) {
  const where = isDate(date) ? 'WHERE collection_date = ?' : '';
  return db.prepare(`SELECT * FROM bookings ${where} ORDER BY collection_date, slot DESC, id`)
    .all(...(where ? [date] : []))
    .map((row) => ({
      ...row,
      items: Object.entries(JSON.parse(row.items)).map(([k, q]) => `${q} x ${config.items[k]?.label ?? k}`).join(', '),
    }));
}

// Quote every cell and stop spreadsheet programs treating user text as a formula.
function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^\+[\d ()-]+$/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
}

const admin = express.Router();
admin.use(requireAdmin);
admin.get('/', (req, res) => res.sendFile(path.join(__dirname, 'admin/admin.html')));
admin.get('/admin.js', (req, res) => res.sendFile(path.join(__dirname, 'admin/admin.js')));
admin.get('/api/bookings', (req, res) => res.json({ statuses: STATUSES, bookings: listBookings(req.query.date) }));
admin.patch('/api/bookings/:id', (req, res) => {
  // Requiring JSON blocks cross-site form posts that would reuse the saved password.
  if (!req.is('application/json') || !STATUSES.includes(req.body?.status)) return res.status(400).json({ error: 'Invalid status.' });
  const r = db.prepare('UPDATE bookings SET status = ? WHERE id = ?').run(req.body.status, Number(req.params.id) || 0);
  res.status(r.changes ? 200 : 404).json({ ok: Boolean(r.changes) });
});
admin.get('/export.csv', (req, res) => {
  const cols = ['reference', 'created_at', 'status', 'paid', 'name', 'email', 'phone', 'university', 'address', 'items',
    'other_description', 'collection_date', 'slot', 'return_date', 'return_address', 'months', 'total_gbp'];
  const rows = listBookings(req.query.date).map((b) => ({ ...b, paid: b.paid ? 'yes (simulated)' : 'no', total_gbp: (b.total_pence / 100).toFixed(2) }));
  const csv = [cols, ...rows.map((b) => cols.map((c) => b[c]))].map((r) => r.map(csvCell).join(',')).join('\r\n');
  res.attachment('bookings.csv').type('text/csv').send('\uFEFF' + csv);
});
app.use('/admin', admin);

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, HOST, (err) => {
  if (err) throw err;
  console.log(`${config.siteName}: http://localhost:${PORT}`);
  console.log(process.env.ADMIN_PASSWORD ? `Admin: http://localhost:${PORT}/admin` : 'Admin disabled: set ADMIN_PASSWORD to enable it.');
});
