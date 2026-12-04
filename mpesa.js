import { db } from './db.js';

export const MODE = process.env.MPESA_MODE || 'mock';

// ---- MOCK MODE: pretend the customer paid after N ms ----
export function mockAutoComplete(checkoutRequestId, ms = 6000) {
  setTimeout(() => {
    db.markPaymentPaid(checkoutRequestId, 'MOCK' + Math.random().toString(36).slice(2, 10).toUpperCase());
  }, ms);
}

async function getAccessToken() {
  const base = process.env.MPESA_BASE_URL || 'https://sandbox.safaricom.co.ke';
  const auth = Buffer.from(
    `${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`
  ).toString('base64');

  const res = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` }
  });
  if (!res.ok) throw new Error('Could not get M-Pesa access token');
  return (await res.json()).access_token;
}

export async function stkPush({ phone, amount, accountRef, description, callbackUrl }) {
  if (MODE === 'mock') {
    return {
      checkoutRequestId: 'ws_CO_' + Date.now() + Math.floor(Math.random() * 1000),
      customerMessage: 'STK push sent. Enter your M-Pesa PIN (mock mode).'
    };
  }

  const base = process.env.MPESA_BASE_URL || 'https://sandbox.safaricom.co.ke';
  const shortcode = process.env.MPESA_SHORTCODE;
  const passkey = process.env.MPESA_PASSKEY;
  const timestamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const password = Buffer.from(shortcode + passkey + timestamp).toString('base64');
  const token = await getAccessToken();

  const res = await fetch(`${base}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: amount,
      PartyA: phone,
      PartyB: shortcode,
      PhoneNumber: phone,
      CallBackURL: callbackUrl,
      AccountReference: accountRef,
      TransactionDesc: description
    })
  });

  const json = await res.json();
  if (json.ResponseCode !== '0') {
    throw new Error(json.errorMessage || json.ResponseDescription || 'STK push failed');
  }
  return {
    checkoutRequestId: json.CheckoutRequestID,
    customerMessage: json.CustomerMessage
  };
}