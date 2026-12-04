// intasend.js
const MODE = process.env.INTASEND_MODE || 'sandbox';
const BASE = MODE === 'sandbox' 
  ? 'https://sandbox.intasend.com/api/v1' 
  : 'https://api.intasend.com/api/v1';

const SECRET = process.env.INTASEND_SECRET_KEY;

if (!SECRET) {
  console.warn('⚠️ INTASEND_SECRET_KEY is missing. Payments will fail.');
}

export async function stkPush({ phone, amount, accountRef }) {
  const res = await fetch(`${BASE}/payment/mpesa-stk-push/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SECRET}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      amount: String(amount),
      phone_number: phone, // Must be 2547XXXXXXXX
      api_ref: accountRef,
      mobile_tarrif: 'BUSINESS-PAYS'
    })
  });

  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.detail || json.message || 'STK push failed');
  }

  return {
    checkoutRequestId: json.invoice.invoice_id,
    customerMessage: 'Check your phone and enter your M-Pesa PIN.'
  };
}

export async function checkStatus(invoiceId) {
  const res = await fetch(
    `${BASE}/payment/status/?invoice_id=${encodeURIComponent(invoiceId)}`,
    { headers: { Authorization: `Bearer ${SECRET}` } }
  );
  if (!res.ok) return { status: 'PENDING' };
  return res.json();
}