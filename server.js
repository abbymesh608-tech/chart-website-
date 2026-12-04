import express from 'express';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import { db } from './db.js';

const app = express();
const PORT = process.env.PORT || 3000;
const FEE = Number(process.env.REGISTRATION_FEE || 100);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 24 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(process.cwd(), 'public')));

function normalizePhone(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('254')) return d;
  if (d.startsWith('0')) return '254' + d.slice(1);
  if (/^[71]\d{8}$/.test(d)) return '254' + d;
  return d;
}

function requireUser(req, res, next) {
  const user = req.session.userId ? db.findUserById(req.session.userId) : null;
  if (!user) return res.status(401).json({ ok: false, error: 'Not signed in' });
  req.user = user;
  next();
}

/* ---------------- SIGNUP ---------------- */
app.post('/api/signup', async (req, res) => {
  try {
    const { name, phone, email, password } = req.body || {};
    const errors = [];

    if (!name || name.trim().length < 3) errors.push('Enter your full name.');
    const normalized = normalizePhone(phone);
    if (!/^254[71]\d{8}$/.test(normalized)) errors.push('Enter a valid Kenyan phone number.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || ''))) errors.push('Enter a valid email address.');
    if (!password || String(password).length < 8) errors.push('Password must be at least 8 characters.');

    if (errors.length) return res.status(400).json({ ok: false, errors });
    if (db.findUserByEmail(email)) return res.status(409).json({ ok: false, errors: ['That email is already registered.'] });
    if (db.findUserByPhone(normalized)) return res.status(409).json({ ok: false, errors: ['That phone number is already registered.'] });

    const passwordHash = await bcrypt.hash(String(password), 10);
    const user = db.createUser({ name: name.trim(), phone: normalized, email, passwordHash });

    req.session.userId = user.id;
    res.json({ ok: true, redirect: '/pay.html' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, errors: ['Something went wrong. Please try again.'] });
  }
});

/* ---------------- LOGIN ---------------- */
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body || {};
  const user = db.findUserByEmail(email || '');
  const ok = user && await bcrypt.compare(String(password || ''), user.passwordHash);
  if (!ok) return res.status(401).json({ ok: false, errors: ['Wrong email or password.'] });

  req.session.userId = user.id;
  
  // UPDATED: Redirect to dashboard if active, otherwise to pay page
  res.json({ ok: true, redirect: user.status === 'active' ? '/dashboard.html' : '/pay.html' });
});

app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));

/* ---------------- ME ---------------- */
app.get('/api/me', requireUser, (req, res) => {
  res.json({
    name: req.user.name,
    phone: req.user.phone,
    email: req.user.email,
    status: req.user.status,
    fee: FEE
  });
});

/* ---------------- MANUAL PAYMENT VERIFICATION ---------------- */
app.post('/api/verify-payment', requireUser, (req, res) => {
  // Clean up the code entered by the user (make it uppercase, remove spaces)
  const code = String(req.body?.code || '').trim().toUpperCase();
  
  // Basic check: M-Pesa transaction codes are usually 10 characters long
  if (code.length < 8) {
    return res.status(400).json({ ok: false, error: 'Please enter a valid M-Pesa transaction code.' });
  }

  // Create a fake transaction ID based on their code so it saves in the database
  const checkoutId = 'MANUAL-' + code;
  
  // Save the payment to the database
  db.createPayment({
    userId: req.user.id,
    phone: req.user.phone,
    amount: FEE,
    checkoutRequestId: checkoutId
  });

  // Mark it as paid, activate the user, and save to data.json
  db.markPaymentPaid(checkoutId, code);

  // Tell the frontend to redirect to the dashboard
  res.json({ ok: true, redirect: '/dashboard.html' });
});

/* ---------------- START SERVER ---------------- */
app.listen(PORT, () => {
  console.log(`\n  CHART WITH FOREIGNERS AND EARN`);
  console.log(`  http://localhost:${PORT}`);
});