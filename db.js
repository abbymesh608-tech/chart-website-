import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const FILE = path.join(process.cwd(), 'data.json');

function read() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return { users: [], payments: [] };
  }
}

const state = read();

function persist() {
  fs.writeFileSync(FILE, JSON.stringify(state, null, 2));
}

export const db = {
  findUserById: (id) => state.users.find(u => u.id === id),
  
  findUserByEmail: (email) =>
    state.users.find(u => u.email === String(email).toLowerCase()),
    
  findUserByPhone: (phone) => state.users.find(u => u.phone === phone),

  createUser({ name, phone, email, passwordHash }) {
    const user = {
      id: crypto.randomUUID(),
      name,
      phone,
      email: String(email).toLowerCase(),
      passwordHash,
      status: 'pending_payment', // -> 'active' after payment
      tier: 0, // 0 = no tier unlocked, 1 = 350 unlock, 2 = 550 unlock, etc.
      createdAt: new Date().toISOString()
    };
    state.users.push(user);
    persist();
    return user;
  },

  // NEW FUNCTION: Updates the user's tier and activates them
  updateUserTier(userId, newTier) {
    const user = state.users.find(u => u.id === userId);
    if (user) {
      user.tier = newTier;
      user.status = 'active'; // Ensure they are active
      persist();
    }
    return user;
  },

  createPayment({ userId, phone, amount, checkoutRequestId }) {
    const payment = {
      id: crypto.randomUUID(),
      userId,
      phone,
      amount,
      checkoutRequestId,
      status: 'pending',
      receipt: null,
      createdAt: new Date().toISOString()
    };
    state.payments.push(payment);
    persist();
    return payment;
  },

  findPaymentByCheckoutId: (id) =>
    state.payments.find(p => p.checkoutRequestId === id),

  markPaymentPaid(checkoutRequestId, receipt) {
    const p = state.payments.find(x => x.checkoutRequestId === checkoutRequestId);
    if (!p || p.status === 'paid') return p;
    
    p.status = 'paid';
    p.receipt = receipt || null;
    p.paidAt = new Date().toISOString();
    
    const u = state.users.find(x => x.id === p.userId);
    if (u) u.status = 'active';
    
    persist();
    return p;
  }
};