import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { requireUser } from '../auth.mjs';
import { lockBooking, markPaid, transition } from '../bookings.mjs';
import { mockGatewaySecret, paymentsMode } from '../env.mjs';
import { query, transaction } from '../db.mjs';
import {
  badRequest, conflict, forbidden, HttpError, notFound, objectKey, oneOf, rateLimit, readForm, readJson, text,
  uploadedFiles, uuidParam
} from '../http.mjs';
import * as ledger from '../ledger.mjs';
import { notify } from '../notify.mjs';
import { getSettings } from '../settings.mjs';
import { signedUrl, uploads } from '../storage.mjs';

export const payments = new Hono();

/**
 * Payment providers. Card payments go through a hosted checkout so card numbers never reach Lendly's
 * own records. The MVP ships `mockpay`, a test gateway that is enabled only when PAYMENTS_MODE=sandbox.
 * A real Pakistani gateway (Safepay, PayFast, a bank gateway) plugs in as another provider with the same
 * shape: createCheckout() and a signed webhook handled by processGatewayEvent().
 */
const providers = {
  mockpay: {
    enabled: () => paymentsMode === 'sandbox',
    checkoutUrl: (payment) => `#/checkout/${payment.id}`
  }
};

const paymentReference = () => `LND-PAY-${randomUUID().slice(0, 8).toUpperCase()}`;

async function adminIds(db) {
  return (await db.query('SELECT user_id FROM profiles WHERE is_admin AND NOT suspended')).rows.map((row) => row.user_id);
}

// ---------- start a payment ----------
payments.post('/bookings/:id/pay', async (c) => {
  const user = await requireUser(c);
  rateLimit(`pay:${user.user_id}`, 20, 3_600_000);
  const { method } = await readJson(c);
  oneOf(method, ['card', 'bank_transfer'], 'payment method');
  if (method === 'card' && !providers.mockpay.enabled()) throw badRequest('Card payments are not available yet. Use bank transfer.');
  const payment = await transaction(async (client) => {
    const booking = await lockBooking(client, uuidParam(c.req.param('id')));
    if (booking.renter_id !== user.user_id) throw forbidden('Only the renter can pay for this booking.');
    if (booking.status !== 'accepted') throw conflict('This booking is not waiting for payment.');
    await client.query(`UPDATE payments SET status = 'cancelled', updated_at = now() WHERE booking_id = $1 AND status = 'initiated'`, [booking.id]);
    const { rows: [row] } = await client.query(
      `INSERT INTO payments (booking_id, payer_id, method, status, amount, reference, provider)
       VALUES ($1, $2, $3, 'initiated', $4, $5, $6) RETURNING id, method, status, amount, reference`,
      [booking.id, user.user_id, method, booking.renter_total, paymentReference(), method === 'card' ? 'mockpay' : 'bank_transfer']);
    return row;
  });
  const settings = await getSettings();
  return c.json({
    payment,
    checkoutUrl: method === 'card' ? providers.mockpay.checkoutUrl(payment) : null,
    bank: method === 'bank_transfer' ? settings.bank_details : null
  }, 201);
});

// ---------- payment page / receipt ----------
payments.get('/payments/:id', async (c) => {
  const user = await requireUser(c);
  const { rows: [payment] } = await query(
    `SELECT pm.*, b.code, b.listing_title, b.starts_at, b.ends_at, b.subtotal, b.delivery_fee, b.service_fee, b.tax,
       b.premium, b.premium_payer, b.deposit, b.renter_total, b.unit, b.amount AS units, p.full_name AS payer_name
     FROM payments pm JOIN bookings b ON b.id = pm.booking_id JOIN profiles p ON p.user_id = pm.payer_id WHERE pm.id = $1`,
    [uuidParam(c.req.param('id'))]);
  if (!payment) throw notFound('Payment not found.');
  if (payment.payer_id !== user.user_id && !user.is_admin) throw forbidden('This is not your payment.');
  const settings = await getSettings();
  return c.json({
    payment: {
      id: payment.id, bookingId: payment.booking_id, method: payment.method, status: payment.status, amount: payment.amount,
      reference: payment.reference, cardLast4: payment.card_last4, senderName: payment.sender_name,
      transferTxnId: payment.transfer_txn_id, reason: payment.review_reason, at: payment.created_at.getTime(),
      updatedAt: payment.updated_at.getTime(), payerName: payment.payer_name, testMode: payment.provider === 'mockpay',
      receiptUrl: payment.receipt_key ? await signedUrl(uploads, payment.receipt_key, 900) : null,
      booking: {
        code: payment.code, title: payment.listing_title, start: payment.starts_at.getTime(), end: payment.ends_at.getTime(),
        unit: payment.unit, amount: payment.units, subtotal: payment.subtotal, deliveryFee: payment.delivery_fee,
        serviceFee: payment.service_fee, tax: payment.tax, premium: payment.premium_payer === 'renter' ? payment.premium : 0,
        deposit: payment.deposit, total: payment.renter_total
      },
      bank: payment.method === 'bank_transfer' ? settings.bank_details : null
    }
  });
});

// ---------- bank transfer: upload proof ----------
payments.post('/payments/:id/receipt', async (c) => {
  const user = await requireUser(c);
  rateLimit(`upload:${user.user_id}`, 60, 3_600_000);
  const form = await readForm(c, 4 * 1024 * 1024);
  const senderName = text(form.get('senderName'), { name: 'Sender name', min: 2, max: 120 });
  const transferTxnId = text(form.get('transferTxnId'), { name: 'Transaction ID', min: 3, max: 80 });
  const [receipt] = await uploadedFiles(form, 'receipt', { min: 1, max: 1, maxBytes: 3 * 1024 * 1024, documents: true, name: 'receipt' });
  const id = uuidParam(c.req.param('id'));
  const key = objectKey(`receipts/${id}`, receipt.extension);
  await uploads.upload(key, receipt.bytes, { contentType: receipt.contentType });
  await transaction(async (client) => {
    const { rows: [payment] } = await client.query('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [id]);
    if (!payment) throw notFound('Payment not found.');
    if (payment.payer_id !== user.user_id) throw forbidden('This is not your payment.');
    if (payment.method !== 'bank_transfer' || payment.status !== 'initiated') throw conflict('This payment is not waiting for a receipt.');
    const booking = await lockBooking(client, payment.booking_id);
    await client.query(`UPDATE payments SET status = 'pending_verification', sender_name = $2, transfer_txn_id = $3,
      receipt_key = $4, updated_at = now() WHERE id = $1`, [id, senderName, transferTxnId, key]);
    await transition(client, booking, 'payment_pending', user.user_id, 'Bank transfer receipt submitted');
    for (const adminId of await adminIds(client)) {
      await notify(client, adminId, { kind: 'admin_payment', link: '#/admin/payments',
        title: `Verify bank transfer ${payment.reference}`, body: `${booking.code} · ${booking.listing_title}` });
    }
  });
  return c.json({ ok: true });
});

// ---------- card: test gateway (sandbox only) ----------
function luhn(number) {
  let sum = 0;
  for (let index = 0; index < number.length; index += 1) {
    let digit = Number(number[number.length - 1 - index]);
    if (index % 2 === 1) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

const sign = (payload) => createHmac('sha256', mockGatewaySecret).update(payload).digest('hex');

/**
 * Plays the role of the hosted card page. It never stores the card number: only the last 4 digits
 * travel on to the payment record, exactly as a real gateway's webhook would report them.
 */
payments.post('/mock-gateway/:id/charge', async (c) => {
  if (!providers.mockpay.enabled()) throw notFound();
  const user = await requireUser(c);
  rateLimit(`card:${user.user_id}`, 10, 600_000);
  const body = await readJson(c, 4096);
  const number = String(body.cardNumber || '').replace(/\D/g, '');
  const expiry = String(body.expiry || '').match(/^(\d{2})\s*\/\s*(\d{2})$/);
  if (number.length < 13 || number.length > 19 || !luhn(number)) throw badRequest('Enter a valid card number.');
  if (!expiry || Number(expiry[1]) < 1 || Number(expiry[1]) > 12) throw badRequest('Enter the expiry as MM/YY.');
  const expiresAt = Date.UTC(2000 + Number(expiry[2]), Number(expiry[1]), 1);
  if (expiresAt <= Date.now()) throw badRequest('This card has expired.');
  if (!/^\d{3,4}$/.test(String(body.cvc || ''))) throw badRequest('Enter the 3 or 4 digit security code.');
  const { rows: [payment] } = await query('SELECT id, payer_id, method, status FROM payments WHERE id = $1', [uuidParam(c.req.param('id'))]);
  if (!payment || payment.payer_id !== user.user_id || payment.method !== 'card') throw notFound('Payment not found.');
  const event = JSON.stringify({
    type: 'charge.completed', paymentId: payment.id, providerRef: `mock_${randomUUID()}`,
    status: number === '4000000000000002' ? 'failed' : 'succeeded',
    failureReason: number === '4000000000000002' ? 'Card declined by the issuing bank (test card).' : null,
    cardLast4: number.slice(-4)
  });
  // Delivered the same way a provider webhook is: signed payload, verified, idempotent.
  const result = await processGatewayEvent(event, sign(event));
  return c.json(result);
});

payments.post('/webhooks/mockpay', async (c) => {
  if (!providers.mockpay.enabled()) throw notFound();
  const raw = await c.req.text();
  return c.json(await processGatewayEvent(raw, c.req.header('x-mockpay-signature') || ''));
});

export async function processGatewayEvent(raw, signature) {
  const expected = Buffer.from(sign(raw));
  const given = Buffer.from(String(signature));
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new HttpError(401, 'Invalid signature.');
  const event = JSON.parse(raw);
  return transaction(async (client) => {
    const { rows: [payment] } = await client.query('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [uuidParam(event.paymentId)]);
    if (!payment) throw notFound('Payment not found.');
    if (['succeeded', 'failed'].includes(payment.status)) return { status: payment.status, duplicate: true };
    if (event.status !== 'succeeded') {
      await client.query(`UPDATE payments SET status = 'failed', provider_ref = $2, card_last4 = $3, review_reason = $4,
        raw = $5, updated_at = now() WHERE id = $1`, [payment.id, event.providerRef, event.cardLast4, event.failureReason, raw]);
      await notify(client, payment.payer_id, { kind: 'payment_failed', link: `#/bookings/${payment.booking_id}`,
        title: 'Card payment failed', body: event.failureReason || 'Try another card or pay by bank transfer.' });
      return { status: 'failed', reason: event.failureReason };
    }
    await client.query(`UPDATE payments SET status = 'succeeded', provider_ref = $2, card_last4 = $3, raw = $4, updated_at = now()
      WHERE id = $1`, [payment.id, event.providerRef, event.cardLast4, raw]);
    const booking = await lockBooking(client, payment.booking_id);
    if (booking.status === 'accepted') {
      await markPaid(client, booking, payment.payer_id);
      return { status: 'succeeded', bookingId: booking.id };
    }
    // Paid after the booking expired or was cancelled: record the money and refund it in full.
    await ledger.post(client, booking.id, `Late payment ${payment.reference} to refund`, [['cash', payment.amount], ['refunds_payable', -payment.amount]]);
    await client.query('INSERT INTO refunds (booking_id, renter_id, amount, reason) VALUES ($1, $2, $3, $4)',
      [booking.id, payment.payer_id, payment.amount, 'Payment arrived after the booking closed']);
    return { status: 'succeeded', refunded: true, bookingId: booking.id };
  });
}

/** Admin decision on a bank transfer (used by the admin routes). */
export async function reviewBankTransfer(client, paymentId, admin, decision, reason) {
  const { rows: [payment] } = await client.query('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [paymentId]);
  if (!payment) throw notFound('Payment not found.');
  if (payment.status !== 'pending_verification') throw conflict('This payment is not waiting for review.');
  const booking = await lockBooking(client, payment.booking_id);
  if (decision === 'approve') {
    await client.query(`UPDATE payments SET status = 'succeeded', reviewed_by = $2, updated_at = now() WHERE id = $1`, [payment.id, admin.user_id]);
    await markPaid(client, booking, admin.user_id);
  } else {
    await client.query(`UPDATE payments SET status = 'failed', reviewed_by = $2, review_reason = $3, updated_at = now() WHERE id = $1`,
      [payment.id, admin.user_id, reason]);
    // Restart the 48-hour payment window so the renter has time to pay again.
    await transition(client, booking, 'accepted', admin.user_id, `Transfer not verified: ${reason}`, { accepted_at: new Date() });
    await notify(client, payment.payer_id, { kind: 'payment_rejected', link: `#/bookings/${booking.id}`,
      title: `We could not verify your transfer for ${booking.code}`, body: `${reason} Pay again to keep your booking.` });
  }
  return payment;
}
