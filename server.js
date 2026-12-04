import express from 'express';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import { db } from './db.js';
import { stkPush, mockAutoComplete, MODE } from './mpesa.js';

const app = express();
const PORT = process.env.PORT || 3000;
const FEE = Number(process.env.REGISTRATION_FEE || 100);
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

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
  res.json({ ok: true, redirect: user.status === 'active' ? '/success.html' : '/pay.html' });
});

app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));

/* ---------------- ME ---------------- */
app.get('/api/me', requireUser, (req, res) => {
  res.json({
    name: req.user.name,
    phone: req.user.phone,
    email: req.user.email,
    status: req.user.status,
    fee: FEE,
    mock: MODE === 'mock'
  });
});

/* ---------------- PAYMENT ---------------- */
app.post('/api/pay', requireUser, async (req, res) => {
  try {
    if (req.user.status === 'active') return res.json({ ok: true, alreadyPaid: true });

    const phone = normalizePhone(req.body?.phone || req.user.phone);
    if (!/^254[71]\d{8}$/.test(phone)) {
      return res.status(400).json({ ok: false, error: 'Invalid M-Pesa phone number.' });
    }

    const result = await stkPush({
      phone,
      amount: FEE,
      accountRef: 'REG-' + req.user.id.slice(0, 8),
      description: 'Account registration fee',
      callbackUrl: `${BASE_URL}/api/mpesa/callback`
    });

    db.createPayment({
      userId: req.user.id,
      phone,
      amount: FEE,
      checkoutRequestId: result.checkoutRequestId
    });

    if (MODE === 'mock') mockAutoComplete(result.checkoutRequestId, 6000);

    res.json({
      ok: true,
      checkoutRequestId: result.checkoutRequestId,
      message: result.customerMessage || 'Check your phone and enter your M-Pesa PIN.'
    });
  } catch (err) {
    console.error('Payment error:', err.message);
    res.status(502).json({ ok: false, error: err.message || 'Could not start payment.' });
  }
});

app.get('/api/payment-status', requireUser, (req, res) => {
  const payment = db.findPaymentByCheckoutId(String(req.query.checkoutRequestId || ''));
  if (!payment || payment.userId !== req.user.id) {
    return res.status(404).json({ ok: false, error: 'Payment not found' });
  }
  res.json({ ok: true, status: payment.status, receipt: payment.receipt });
});

/* ---------------- Safaricom callback (real mode) ---------------- */
app.post('/api/mpesa/callback', (req, res) => {
  const cb = req.body?.Body?.stkCallback;
  if (cb?.ResultCode === 0) {
    const receipt = (cb.CallbackMetadata?.Item || [])
      .find(i => i.Name === 'MpesaReceiptNumber')?.Value;
    db.markPaymentPaid(cb.CheckoutRequestID, receipt);
  }
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

/* ---------------- Mock helper (dev only) ---------------- */
app.post('/api/mock/complete', requireUser, (req, res) => {
  if (MODE !== 'mock') return res.status(404).json({ ok: false });
  const p = db.findPaymentByCheckoutId(String(req.body?.checkoutRequestId || ''));
  if (!p || p.userId !== req.user.id) return res.status(404).json({ ok: false });
  db.markPaymentPaid(p.checkoutRequestId, 'MOCK' + Date.now());
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`\n  CHART WITH FOREIGNERS AND EARN`);
  console.log(`  http://localhost:${PORT}   (payment mode: ${MODE})\n`);
});