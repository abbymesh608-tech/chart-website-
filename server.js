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

/* ---------------- LOGIN (Now uses Phone) ---------------- */
app.post('/api/login', async (req, res) => {
  const { phone, password } = req.body || {};
  const normalized = normalizePhone(phone);
  
  const user = db.findUserByPhone(normalized);
  const ok = user && await bcrypt.compare(String(password || ''), user.passwordHash);
  
  if (!ok) return res.status(401).json({ ok: false, errors: ['Wrong phone number or password.'] });

  req.session.userId = user.id;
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
    tier: req.user.tier || 0,
    fee: FEE
  });
});

/* ---------------- INITIAL REGISTRATION PAYMENT ---------------- */
app.post('/api/verify-payment', requireUser, (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (code.length < 8) return res.status(400).json({ ok: false, error: 'Invalid M-Pesa code.' });

  const checkoutId = 'MANUAL-' + code;
  db.createPayment({ userId: req.user.id, phone: req.user.phone, amount: FEE, checkoutRequestId: checkoutId });
  db.markPaymentPaid(checkoutId, code);

  res.json({ ok: true, redirect: '/dashboard.html' });
});

/* ---------------- UNLOCK TIERS ---------------- */
app.post('/api/unlock-tier', requireUser, (req, res) => {
  const { tier, code } = req.body || {};
  const cleanCode = String(code || '').trim().toUpperCase();
  
  if (cleanCode.length < 8) return res.status(400).json({ ok: false, error: 'Invalid M-Pesa code.' });
  if (![1, 2, 3, 4].includes(Number(tier))) return res.status(400).json({ ok: false, error: 'Invalid tier.' });

  // Save the payment
  const checkoutId = `TIER-${tier}-${cleanCode}`;
  db.createPayment({
    userId: req.user.id,
    phone: req.user.phone,
    amount: 0, // Ideally you set the actual amount here based on the tier
    checkoutRequestId: checkoutId
  });
  db.markPaymentPaid(checkoutId, cleanCode);

  // Upgrade the user
  db.updateUserTier(req.user.id, Number(tier));

  res.json({ ok: true, message: 'Tier unlocked!' });
});

app.listen(PORT, () => {
  console.log(`\n  CHART WITH FOREIGNERS AND EARN`);
  console.log(`  http://localhost:${PORT}`);
});