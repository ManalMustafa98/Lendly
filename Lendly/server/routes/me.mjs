import { Hono } from 'hono';
import { categories, cities, cancellationPolicies, cityNames, formatPhone, isCnic, isIban, normalizePhone } from '../../shared/core.mjs';
import { requireUser } from '../auth.mjs';
import { paymentsMode } from '../env.mjs';
import { query, transaction } from '../db.mjs';
import { badRequest, conflict, objectKey, oneOf, rateLimit, readForm, readJson, text, uploadedFiles } from '../http.mjs';
import { notify } from '../notify.mjs';
import { getSettings } from '../settings.mjs';
import { kyc } from '../storage.mjs';

export const me = new Hono();

// ---------- public metadata ----------
me.get('/meta', async (c) => {
  const settings = await getSettings();
  return c.json({
    cities, categories, cancellationPolicies, paymentsMode,
    fees: {
      ownerCommissionBps: settings.owner_commission_bps, renterServiceFeeBps: settings.renter_service_fee_bps,
      taxOnFeesBps: settings.tax_on_fees_bps
    },
    protectionPlans: settings.protection_plans
  });
});

function profileJson(user, counts = {}) {
  return {
    id: user.user_id, email: user.email, name: user.full_name, phone: user.phone, phoneDisplay: formatPhone(user.phone),
    city: user.city, bio: user.bio, isAdmin: user.is_admin, verificationStatus: user.verification_status,
    cnicLast4: user.cnic_last4, memberSince: user.created_at.getTime(),
    payout: user.payout_method ? {
      method: user.payout_method, accountTitle: user.payout_account_title, bankName: user.payout_bank_name, account: user.payout_account
    } : null,
    ...counts
  };
}

me.get('/me', async (c) => {
  const user = await requireUser(c);
  const { rows: [counts] } = await query(
    `SELECT (SELECT count(*)::int FROM notifications WHERE user_id = $1 AND read_at IS NULL) AS unread,
       (SELECT count(*)::int FROM bookings WHERE owner_id = $1 AND status = 'requested') AS pending_requests,
       (SELECT reason FROM kyc_submissions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1) AS kyc_reason`, [user.user_id]);
  return c.json({ user: profileJson(user, { unread: counts.unread, pendingRequests: counts.pending_requests, kycReason: counts.kyc_reason }) });
});

me.put('/me', async (c) => {
  const user = await requireUser(c);
  const body = await readJson(c);
  const phone = body.phone ? normalizePhone(body.phone) : null;
  if (body.phone && !phone) throw badRequest('Enter a Pakistani mobile number, such as 0300 1234567.');
  const city = body.city ? oneOf(body.city, cityNames, 'city') : null;
  const { rows: [updated] } = await query(
    `UPDATE profiles SET full_name = $2, phone = $3, city = $4, bio = $5, updated_at = now() WHERE user_id = $1
     RETURNING *`,
    [user.user_id, text(body.name, { name: 'Full name', min: 2, max: 120 }), phone, city, text(body.bio, { name: 'Bio', max: 1000 })]);
  return c.json({ user: profileJson(updated) });
});

me.put('/me/payout', async (c) => {
  const user = await requireUser(c);
  const body = await readJson(c);
  const method = oneOf(body.method, ['bank', 'jazzcash', 'easypaisa'], 'payout method');
  const accountTitle = text(body.accountTitle, { name: 'Account title', min: 2, max: 120 });
  let account;
  let bankName = null;
  if (method === 'bank') {
    account = String(body.account || '').replace(/\s/g, '').toUpperCase();
    if (!isIban(account)) throw badRequest('Enter a valid Pakistani IBAN (PK followed by 22 characters).');
    bankName = text(body.bankName, { name: 'Bank name', min: 2, max: 120 });
  } else {
    account = normalizePhone(body.account);
    if (!account) throw badRequest(`Enter the mobile number of your ${method === 'jazzcash' ? 'JazzCash' : 'Easypaisa'} account.`);
  }
  await query(`UPDATE profiles SET payout_method = $2, payout_account_title = $3, payout_bank_name = $4, payout_account = $5,
    updated_at = now() WHERE user_id = $1`, [user.user_id, method, accountTitle, bankName, account]);
  return c.json({ ok: true });
});

me.post('/me/kyc', async (c) => {
  const user = await requireUser(c);
  rateLimit(`kyc:${user.user_id}`, 5, 3_600_000);
  if (user.verification_status === 'verified') throw conflict('You are already verified.');
  if (user.verification_status === 'pending') throw conflict('Your verification is already being reviewed.');
  const form = await readForm(c, 10 * 1024 * 1024);
  const cnic = String(form.get('cnic') || '').trim();
  if (!isCnic(cnic)) throw badRequest('Enter your CNIC as 12345-1234567-1.');
  const images = {};
  for (const field of ['front', 'back', 'selfie']) {
    const [file] = await uploadedFiles(form, field, { min: 1, max: 1, maxBytes: 3 * 1024 * 1024,
      name: field === 'selfie' ? 'selfie' : `CNIC ${field} photo` });
    images[field] = file;
  }
  const keys = {};
  for (const [field, file] of Object.entries(images)) {
    keys[field] = objectKey(`users/${user.user_id}/${field}`, file.extension);
    await kyc.upload(keys[field], file.bytes, { contentType: file.contentType });
  }
  await transaction(async (client) => {
    // Only the last 4 digits of the CNIC are stored; the full number is never saved.
    await client.query(`INSERT INTO kyc_submissions (user_id, cnic_last4, front_key, back_key, selfie_key) VALUES ($1, $2, $3, $4, $5)`,
      [user.user_id, cnic.replace(/\D/g, '').slice(-4), keys.front, keys.back, keys.selfie]);
    await client.query(`UPDATE profiles SET verification_status = 'pending', updated_at = now() WHERE user_id = $1`, [user.user_id]);
    const { rows: admins } = await client.query('SELECT user_id FROM profiles WHERE is_admin AND NOT suspended');
    for (const admin of admins) {
      await notify(client, admin.user_id, { kind: 'admin_kyc', link: '#/admin/kyc', title: `Review verification for ${user.full_name}` });
    }
  });
  return c.json({ ok: true }, 201);
});

// ---------- earnings and refunds ----------
me.get('/me/earnings', async (c) => {
  const user = await requireUser(c);
  const [payouts, upcoming] = await Promise.all([
    query(`SELECT po.amount, po.status, po.reference, po.paid_at, po.created_at, b.code, b.listing_title, b.id AS booking_id
      FROM payouts po JOIN bookings b ON b.id = po.booking_id WHERE po.owner_id = $1 ORDER BY po.created_at DESC LIMIT 100`, [user.user_id]),
    query(`SELECT coalesce(sum(owner_payout), 0)::bigint AS amount, count(*)::int AS count FROM bookings
      WHERE owner_id = $1 AND status IN ('confirmed', 'active', 'returned', 'in_dispute')`, [user.user_id])
  ]);
  const sum = (status) => payouts.rows.filter((row) => row.status === status).reduce((total, row) => total + row.amount, 0);
  return c.json({
    totals: { upcoming: upcoming.rows[0].amount, upcomingCount: upcoming.rows[0].count, pending: sum('pending'), paid: sum('paid') },
    payouts: payouts.rows.map((row) => ({
      amount: row.amount, status: row.status, reference: row.reference, paidAt: row.paid_at?.getTime() || null,
      createdAt: row.created_at.getTime(), code: row.code, title: row.listing_title, bookingId: row.booking_id
    }))
  });
});

// ---------- notifications ----------
me.get('/notifications', async (c) => {
  const user = await requireUser(c);
  const { rows } = await query(
    'SELECT id, kind, title, body, link, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 50', [user.user_id]);
  return c.json({ notifications: rows.map((row) => ({ id: row.id, kind: row.kind, title: row.title, body: row.body,
    link: row.link, read: Boolean(row.read_at), at: row.created_at.getTime() })) });
});

me.post('/notifications/read', async (c) => {
  const user = await requireUser(c);
  await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [user.user_id]);
  return c.json({ ok: true });
});
