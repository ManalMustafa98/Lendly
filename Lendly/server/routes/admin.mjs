import { Hono } from 'hono';
import { formatPhone, protectionPayout } from '../../shared/core.mjs';
import { requireAdmin } from '../auth.mjs';
import { cancelBooking, completeBooking, lockBooking } from '../bookings.mjs';
import { query, transaction } from '../db.mjs';
import { badRequest, conflict, integer, notFound, oneOf, readJson, text, uuidParam } from '../http.mjs';
import * as ledger from '../ledger.mjs';
import { audit, notify } from '../notify.mjs';
import { clearSettingsCache, getSettings } from '../settings.mjs';
import { kyc, signedUrl, uploads } from '../storage.mjs';
import { reviewBankTransfer } from './payments.mjs';

export const admin = new Hono();
const ms = (date) => date?.getTime() ?? null;

function dateRange(c) {
  const parse = (value, fallback) => {
    if (!value) return fallback;
    const date = Date.parse(`${value}T00:00:00+05:00`);
    if (!Number.isFinite(date)) throw badRequest('Use dates like 2026-01-31.');
    return date;
  };
  const to = parse(c.req.query('to'), Date.now() + 24 * 3_600_000);
  const from = parse(c.req.query('from'), to - 31 * 24 * 3_600_000);
  return [new Date(from), new Date(to)];
}

// ---------- dashboard ----------
admin.get('/admin/stats', async (c) => {
  await requireAdmin(c);
  const [from, to] = dateRange(c);
  const { rows: [stats] } = await query(
    `SELECT
       (SELECT coalesce(sum(renter_total), 0)::bigint FROM bookings WHERE paid_at >= $1 AND paid_at < $2) AS gmv,
       (SELECT count(*)::int FROM bookings WHERE paid_at >= $1 AND paid_at < $2) AS paid_bookings,
       (SELECT coalesce(-sum(amount), 0)::bigint FROM ledger_entries WHERE account = 'revenue_commission' AND created_at >= $1 AND created_at < $2) AS commission,
       (SELECT coalesce(-sum(amount), 0)::bigint FROM ledger_entries WHERE account = 'revenue_service_fee' AND created_at >= $1 AND created_at < $2) AS service_fees,
       (SELECT coalesce(-sum(amount) FILTER (WHERE amount < 0), 0)::bigint FROM ledger_entries WHERE account = 'protection_pool' AND created_at >= $1 AND created_at < $2) AS premiums,
       (SELECT coalesce(sum(amount) FILTER (WHERE amount > 0 AND memo LIKE 'Lendly Protect payout%'), 0)::bigint FROM ledger_entries WHERE account = 'protection_pool' AND created_at >= $1 AND created_at < $2) AS claims_paid,
       (SELECT coalesce(-sum(amount), 0)::bigint FROM ledger_entries WHERE account = 'tax_payable' AND created_at >= $1 AND created_at < $2) AS tax,
       (SELECT count(*)::int FROM listings WHERE status = 'active') AS active_listings,
       (SELECT count(*)::int FROM profiles WHERE created_at >= $1 AND created_at < $2) AS new_users,
       (SELECT count(*)::int FROM profiles) AS total_users,
       (SELECT coalesce(-sum(amount), 0)::bigint FROM ledger_entries WHERE account = 'owner_payable') AS owed_to_owners,
       (SELECT coalesce(-sum(amount), 0)::bigint FROM ledger_entries WHERE account = 'deposits_held') AS deposits_held,
       (SELECT coalesce(sum(amount), 0)::bigint FROM ledger_entries WHERE account = 'cash') AS cash`,
    [from, to]);
  const [statuses, queues] = await Promise.all([
    query('SELECT status, count(*)::int AS count FROM bookings WHERE created_at >= $1 AND created_at < $2 GROUP BY status', [from, to]),
    query(`SELECT
      (SELECT count(*)::int FROM kyc_submissions WHERE status = 'pending') AS kyc,
      (SELECT count(*)::int FROM payments WHERE status = 'pending_verification') AS payments,
      (SELECT count(*)::int FROM payouts WHERE status = 'pending') AS payouts,
      (SELECT count(*)::int FROM refunds WHERE status = 'pending') AS refunds,
      (SELECT count(*)::int FROM claims WHERE status = 'open') AS claims,
      (SELECT count(*)::int FROM reports WHERE status = 'open') AS reports`)
  ]);
  return c.json({
    from: from.getTime(), to: to.getTime(),
    stats: { ...stats, revenue: stats.commission + stats.service_fees + stats.premiums - stats.claims_paid },
    bookingsByStatus: Object.fromEntries(statuses.rows.map((row) => [row.status, row.count])),
    queues: queues.rows[0]
  });
});

// ---------- KYC ----------
admin.get('/admin/kyc', async (c) => {
  await requireAdmin(c);
  const status = oneOf(c.req.query('status') || 'pending', ['pending', 'approved', 'rejected'], 'status');
  const { rows } = await query(
    `SELECT k.id, k.user_id, k.cnic_last4, k.front_key, k.back_key, k.selfie_key, k.status, k.reason, k.created_at,
       p.full_name, p.email, p.phone, p.city FROM kyc_submissions k JOIN profiles p ON p.user_id = k.user_id
     WHERE k.status = $1 ORDER BY k.created_at LIMIT 50`, [status]);
  return c.json({ items: await Promise.all(rows.map(async (row) => ({
    id: row.id, userId: row.user_id, name: row.full_name, email: row.email, phone: formatPhone(row.phone), city: row.city,
    cnicLast4: row.cnic_last4, status: row.status, reason: row.reason, at: ms(row.created_at),
    // KYC images: admins only, 10-minute links.
    front: await signedUrl(kyc, row.front_key, 600), back: await signedUrl(kyc, row.back_key, 600), selfie: await signedUrl(kyc, row.selfie_key, 600)
  }))) });
});

admin.post('/admin/kyc/:id', async (c) => {
  const user = await requireAdmin(c);
  const body = await readJson(c);
  const decision = oneOf(body.decision, ['approve', 'reject'], 'decision');
  const reason = decision === 'reject' ? text(body.reason, { name: 'Reason', min: 5, max: 500 }) : null;
  await transaction(async (client) => {
    const { rows: [item] } = await client.query('SELECT * FROM kyc_submissions WHERE id = $1 FOR UPDATE', [uuidParam(c.req.param('id'))]);
    if (!item) throw notFound();
    if (item.status !== 'pending') throw conflict('This submission was already reviewed.');
    const status = decision === 'approve' ? 'approved' : 'rejected';
    await client.query('UPDATE kyc_submissions SET status = $2, reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1',
      [item.id, status, reason, user.user_id]);
    await client.query(`UPDATE profiles SET verification_status = $2, cnic_last4 = $3, updated_at = now() WHERE user_id = $1`,
      [item.user_id, decision === 'approve' ? 'verified' : 'rejected', decision === 'approve' ? item.cnic_last4 : null]);
    await notify(client, item.user_id, decision === 'approve'
      ? { kind: 'kyc_approved', link: '#/lend', title: 'You are verified', body: 'You can now publish listings and receive payouts.' }
      : { kind: 'kyc_rejected', link: '#/profile', title: 'Verification not approved', body: `${reason} Please submit again.` });
    await audit(client, user.user_id, `kyc.${decision}`, 'kyc_submission', item.id, { status: item.status }, { status, reason });
  });
  return c.json({ ok: true });
});

// ---------- bank transfers ----------
admin.get('/admin/payments', async (c) => {
  await requireAdmin(c);
  const status = oneOf(c.req.query('status') || 'pending_verification', ['pending_verification', 'succeeded', 'failed'], 'status');
  const { rows } = await query(
    `SELECT pm.id, pm.reference, pm.amount, pm.method, pm.status, pm.sender_name, pm.transfer_txn_id, pm.receipt_key, pm.review_reason,
       pm.updated_at, b.code, b.listing_title, b.id AS booking_id, p.full_name, p.email
     FROM payments pm JOIN bookings b ON b.id = pm.booking_id JOIN profiles p ON p.user_id = pm.payer_id
     WHERE pm.status = $1 ORDER BY pm.updated_at DESC LIMIT 50`, [status]);
  return c.json({ items: await Promise.all(rows.map(async (row) => ({
    id: row.id, reference: row.reference, amount: row.amount, method: row.method, status: row.status, senderName: row.sender_name,
    transferTxnId: row.transfer_txn_id, reason: row.review_reason, at: ms(row.updated_at), bookingCode: row.code, bookingId: row.booking_id,
    title: row.listing_title, payer: row.full_name, email: row.email, receiptUrl: await signedUrl(uploads, row.receipt_key, 600)
  }))) });
});

admin.post('/admin/payments/:id', async (c) => {
  const user = await requireAdmin(c);
  const body = await readJson(c);
  const decision = oneOf(body.decision, ['approve', 'reject'], 'decision');
  const reason = decision === 'reject' ? text(body.reason, { name: 'Reason', min: 5, max: 500 }) : null;
  await transaction(async (client) => {
    const payment = await reviewBankTransfer(client, uuidParam(c.req.param('id')), user, decision, reason);
    await audit(client, user.user_id, `payment.${decision}`, 'payment', payment.id, { status: payment.status }, { decision, reason });
  });
  return c.json({ ok: true });
});

// ---------- payouts and refunds ----------
admin.get('/admin/payouts', async (c) => {
  await requireAdmin(c);
  const status = oneOf(c.req.query('status') || 'pending', ['pending', 'paid'], 'status');
  const { rows } = await query(
    `SELECT po.id, po.amount, po.destination, po.status, po.reference, po.paid_at, po.created_at, b.code, b.listing_title, b.id AS booking_id,
       p.full_name, p.email, p.phone FROM payouts po JOIN bookings b ON b.id = po.booking_id JOIN profiles p ON p.user_id = po.owner_id
     WHERE po.status = $1 ORDER BY po.created_at LIMIT 100`, [status]);
  return c.json({ items: rows.map((row) => ({
    id: row.id, amount: row.amount, destination: row.destination, status: row.status, reference: row.reference, paidAt: ms(row.paid_at),
    at: ms(row.created_at), bookingCode: row.code, bookingId: row.booking_id, title: row.listing_title, owner: row.full_name,
    email: row.email, phone: formatPhone(row.phone)
  })) });
});

admin.post('/admin/payouts/:id/paid', async (c) => {
  const user = await requireAdmin(c);
  const reference = text((await readJson(c)).reference, { name: 'Transfer reference', min: 3, max: 120 });
  await transaction(async (client) => {
    const { rows: [payout] } = await client.query('SELECT * FROM payouts WHERE id = $1 FOR UPDATE', [uuidParam(c.req.param('id'))]);
    if (!payout) throw notFound();
    if (payout.status !== 'pending') throw conflict('This payout is already marked paid.');
    const { rows: [booking] } = await client.query('SELECT id, code FROM bookings WHERE id = $1', [payout.booking_id]);
    if (payout.amount > 0) await ledger.postPayoutPaid(client, booking, payout.amount);
    await client.query(`UPDATE payouts SET status = 'paid', reference = $2, paid_by = $3, paid_at = now() WHERE id = $1`, [payout.id, reference, user.user_id]);
    await notify(client, payout.owner_id, { kind: 'payout_paid', link: '#/lend/earnings', title: `Payout sent for ${booking.code}`,
      body: `PKR ${Math.round(payout.amount / 100).toLocaleString('en-PK')} sent. Reference: ${reference}.` });
    await audit(client, user.user_id, 'payout.paid', 'payout', payout.id, { status: 'pending' }, { status: 'paid', reference });
  });
  return c.json({ ok: true });
});

admin.get('/admin/refunds', async (c) => {
  await requireAdmin(c);
  const status = oneOf(c.req.query('status') || 'pending', ['pending', 'processed'], 'status');
  const { rows } = await query(
    `SELECT r.id, r.amount, r.reason, r.status, r.reference, r.created_at, b.code, b.id AS booking_id, p.full_name, p.email, p.phone,
       (SELECT method FROM payments WHERE booking_id = b.id AND status = 'succeeded' LIMIT 1) AS paid_by
     FROM refunds r JOIN bookings b ON b.id = r.booking_id JOIN profiles p ON p.user_id = r.renter_id
     WHERE r.status = $1 ORDER BY r.created_at LIMIT 100`, [status]);
  return c.json({ items: rows.map((row) => ({
    id: row.id, amount: row.amount, reason: row.reason, status: row.status, reference: row.reference, at: ms(row.created_at),
    bookingCode: row.code, bookingId: row.booking_id, renter: row.full_name, email: row.email, phone: formatPhone(row.phone), paidBy: row.paid_by
  })) });
});

admin.post('/admin/refunds/:id/processed', async (c) => {
  const user = await requireAdmin(c);
  const reference = text((await readJson(c)).reference, { name: 'Refund reference', min: 3, max: 120 });
  await transaction(async (client) => {
    const { rows: [refund] } = await client.query('SELECT r.*, b.code FROM refunds r JOIN bookings b ON b.id = r.booking_id WHERE r.id = $1 FOR UPDATE OF r',
      [uuidParam(c.req.param('id'))]);
    if (!refund) throw notFound();
    if (refund.status !== 'pending') throw conflict('This refund is already processed.');
    await ledger.postRefundPaid(client, refund.booking_id, refund.amount, refund.code);
    await client.query(`UPDATE refunds SET status = 'processed', reference = $2, processed_by = $3, processed_at = now() WHERE id = $1`,
      [refund.id, reference, user.user_id]);
    await notify(client, refund.renter_id, { kind: 'refund_paid', link: `#/bookings/${refund.booking_id}`, title: `Refund sent for ${refund.code}`,
      body: `PKR ${Math.round(refund.amount / 100).toLocaleString('en-PK')} sent. Reference: ${reference}.` });
    await audit(client, user.user_id, 'refund.processed', 'refund', refund.id, null, { reference });
  });
  return c.json({ ok: true });
});

// ---------- claims ----------
admin.get('/admin/claims', async (c) => {
  await requireAdmin(c);
  const status = oneOf(c.req.query('status') || 'open', ['open', 'approved', 'rejected'], 'status');
  const { rows } = await query(
    `SELECT cl.*, b.code, b.listing_title, b.protection_plan, b.protection_terms, b.replacement_value, b.deposit, b.id AS booking_id,
       f.full_name AS filed_by_name, r.full_name AS renter_name, o.full_name AS owner_name,
       (SELECT coalesce(-sum(amount), 0)::bigint FROM ledger_entries WHERE booking_id = b.id AND account = 'deposits_held') AS deposit_held,
       (SELECT coalesce(-sum(amount), 0)::bigint FROM ledger_entries WHERE booking_id = b.id AND account = 'owner_payable') AS owner_owed
     FROM claims cl JOIN bookings b ON b.id = cl.booking_id JOIN profiles f ON f.user_id = cl.filed_by
       JOIN profiles r ON r.user_id = b.renter_id JOIN profiles o ON o.user_id = b.owner_id
     WHERE cl.status = $1 ORDER BY cl.created_at LIMIT 50`, [status]);
  const evidence = rows.length ? (await query('SELECT claim_id, object_key FROM claim_evidence WHERE claim_id = ANY($1)', [rows.map((row) => row.id)])).rows : [];
  return c.json({ items: await Promise.all(rows.map(async (row) => ({
    id: row.id, kind: row.kind, status: row.status, description: row.description, amountClaimed: row.amount_claimed,
    response: row.response_text, decisionNote: row.decision_note, approvedAmount: row.approved_amount, fromDeposit: row.from_deposit,
    fromProtection: row.from_protection, refundToRenter: row.refund_to_renter, at: ms(row.created_at),
    bookingId: row.booking_id, bookingCode: row.code, title: row.listing_title, filedBy: row.filed_by_name, renter: row.renter_name,
    owner: row.owner_name, depositHeld: row.deposit_held, ownerOwed: row.owner_owed,
    protection: row.protection_plan ? { plan: row.protection_plan, terms: row.protection_terms, replacementValue: row.replacement_value } : null,
    evidence: await Promise.all(evidence.filter((item) => item.claim_id === row.id).map((item) => signedUrl(uploads, item.object_key, 600)))
  }))) });
});

admin.post('/admin/claims/:id', async (c) => {
  const user = await requireAdmin(c);
  const body = await readJson(c);
  const decision = oneOf(body.decision, ['approve', 'reject'], 'decision');
  const note = text(body.note, { name: 'Decision note', min: 5, max: 1000 });
  const result = await transaction(async (client) => {
    const { rows: [claim] } = await client.query('SELECT * FROM claims WHERE id = $1 FOR UPDATE', [uuidParam(c.req.param('id'))]);
    if (!claim) throw notFound();
    if (claim.status !== 'open') throw conflict('This claim was already decided.');
    const booking = await lockBooking(client, claim.booking_id);
    const outcome = { approved_amount: 0, from_deposit: 0, from_protection: 0, refund_to_renter: 0 };
    if (decision === 'approve') {
      const approved = integer(body.approvedAmount, { name: 'Approved amount', min: 1, max: claim.amount_claimed });
      if (claim.kind === 'damage') {
        const held = await ledger.owed(client, booking.id, 'deposits_held');
        const fromDeposit = integer(body.fromDeposit ?? Math.min(held, approved), { name: 'Amount from deposit', min: 0, max: Math.min(held, approved) });
        const remainder = approved - fromDeposit;
        const fromProtection = booking.protection_plan ? protectionPayout(remainder, booking.protection_terms, booking.replacement_value) : 0;
        if (fromDeposit) await ledger.postDepositRelease(client, booking, 0, fromDeposit);
        if (fromProtection) await ledger.postProtectionPayout(client, booking, fromProtection);
        Object.assign(outcome, { approved_amount: approved, from_deposit: fromDeposit, from_protection: fromProtection });
      } else {
        const owed = await ledger.owed(client, booking.id, 'owner_payable');
        const refund = Math.min(approved, owed);
        if (refund) {
          await ledger.postRenterRefundFromOwner(client, booking, refund);
          await client.query('INSERT INTO refunds (booking_id, renter_id, amount, reason) VALUES ($1, $2, $3, $4)',
            [booking.id, booking.renter_id, refund, 'Approved issue report']);
        }
        Object.assign(outcome, { approved_amount: approved, refund_to_renter: refund });
      }
    }
    await client.query(`UPDATE claims SET status = $2, decision_note = $3, approved_amount = $4, from_deposit = $5, from_protection = $6,
      refund_to_renter = $7, decided_by = $8, decided_at = now() WHERE id = $1`,
      [claim.id, decision === 'approve' ? 'approved' : 'rejected', note, outcome.approved_amount, outcome.from_deposit,
        outcome.from_protection, outcome.refund_to_renter, user.user_id]);
    await completeBooking(client, booking, user.user_id, `Claim ${decision === 'approve' ? 'approved' : 'rejected'}: ${note}`);
    await audit(client, user.user_id, `claim.${decision}`, 'claim', claim.id, { status: 'open' }, outcome);
    return outcome;
  });
  return c.json({ ok: true, outcome: result });
});

// ---------- moderation ----------
admin.get('/admin/reports', async (c) => {
  await requireAdmin(c);
  const { rows } = await query(
    `SELECT r.id, r.reason, r.status, r.resolution, r.created_at, r.listing_id, l.title, r.reported_user_id, u.full_name AS reported_name,
       rep.full_name AS reporter FROM reports r JOIN profiles rep ON rep.user_id = r.reporter_id
       LEFT JOIN listings l ON l.id = r.listing_id LEFT JOIN profiles u ON u.user_id = r.reported_user_id
     WHERE r.status = $1 ORDER BY r.created_at LIMIT 100`, [c.req.query('status') === 'resolved' ? 'resolved' : 'open']);
  return c.json({ items: rows.map((row) => ({ id: row.id, reason: row.reason, status: row.status, resolution: row.resolution,
    at: ms(row.created_at), listingId: row.listing_id, listingTitle: row.title, userId: row.reported_user_id,
    userName: row.reported_name, reporter: row.reporter })) });
});

admin.post('/admin/reports/:id/resolve', async (c) => {
  const user = await requireAdmin(c);
  const resolution = text((await readJson(c)).resolution, { name: 'Resolution', min: 3, max: 500 });
  const { rowCount } = await query(`UPDATE reports SET status = 'resolved', resolution = $2, resolved_by = $3, resolved_at = now()
    WHERE id = $1 AND status = 'open'`, [uuidParam(c.req.param('id')), resolution, user.user_id]);
  if (!rowCount) throw notFound();
  await audit({ query }, user.user_id, 'report.resolve', 'report', c.req.param('id'), null, { resolution });
  return c.json({ ok: true });
});

admin.get('/admin/users', async (c) => {
  await requireAdmin(c);
  const q = `%${String(c.req.query('q') || '').slice(0, 80)}%`;
  const { rows } = await query(
    `SELECT user_id, email, full_name, phone, city, is_admin, suspended, verification_status, created_at,
       (SELECT count(*)::int FROM listings WHERE owner_id = profiles.user_id AND status = 'active') AS listings,
       (SELECT count(*)::int FROM bookings WHERE renter_id = profiles.user_id) AS rentals
     FROM profiles WHERE full_name ILIKE $1 OR email ILIKE $1 ORDER BY created_at DESC LIMIT 100`, [q]);
  return c.json({ items: rows.map((row) => ({ id: row.user_id, email: row.email, name: row.full_name, phone: formatPhone(row.phone),
    city: row.city, isAdmin: row.is_admin, suspended: row.suspended, verification: row.verification_status,
    at: ms(row.created_at), listings: row.listings, rentals: row.rentals })) });
});

admin.post('/admin/users/:id/suspend', async (c) => {
  const user = await requireAdmin(c);
  const { suspended } = await readJson(c);
  const id = uuidParam(c.req.param('id'));
  if (id === user.user_id) throw badRequest('You cannot suspend yourself.');
  const { rowCount } = await query('UPDATE profiles SET suspended = $2, updated_at = now() WHERE user_id = $1', [id, suspended === true]);
  if (!rowCount) throw notFound();
  await audit({ query }, user.user_id, suspended ? 'user.suspend' : 'user.unsuspend', 'profile', id);
  return c.json({ ok: true });
});

admin.get('/admin/listings', async (c) => {
  await requireAdmin(c);
  const q = `%${String(c.req.query('q') || '').slice(0, 80)}%`;
  const { rows } = await query(
    `SELECT l.id, l.title, l.category, l.city, l.status, l.status_reason, l.created_at, p.full_name
     FROM listings l JOIN profiles p ON p.user_id = l.owner_id WHERE l.title ILIKE $1 OR p.full_name ILIKE $1
     ORDER BY l.created_at DESC LIMIT 100`, [q]);
  return c.json({ items: rows.map((row) => ({ id: row.id, title: row.title, category: row.category, city: row.city,
    status: row.status, reason: row.status_reason, at: ms(row.created_at), owner: row.full_name })) });
});

admin.post('/admin/listings/:id/status', async (c) => {
  const user = await requireAdmin(c);
  const body = await readJson(c);
  const status = oneOf(body.status, ['active', 'paused', 'rejected'], 'status');
  const reason = status === 'active' ? null : text(body.reason, { name: 'Reason', min: 5, max: 500 });
  await transaction(async (client) => {
    const { rows: [listing] } = await client.query('SELECT id, owner_id, title, status FROM listings WHERE id = $1 FOR UPDATE', [uuidParam(c.req.param('id'))]);
    if (!listing) throw notFound();
    await client.query('UPDATE listings SET status = $2, status_reason = $3, updated_at = now() WHERE id = $1', [listing.id, status, reason]);
    await notify(client, listing.owner_id, { kind: 'listing_moderated', link: `#/lend/listings/${listing.id}`,
      title: `${listing.title} is now ${status}`, body: reason || 'Your listing is live again.' });
    await audit(client, user.user_id, `listing.${status}`, 'listing', listing.id, { status: listing.status }, { status, reason });
  });
  return c.json({ ok: true });
});

admin.get('/admin/bookings', async (c) => {
  await requireAdmin(c);
  const q = `%${String(c.req.query('q') || '').slice(0, 80)}%`;
  const { rows } = await query(
    `SELECT b.id, b.code, b.status, b.listing_title, b.starts_at, b.renter_total, r.full_name AS renter, o.full_name AS owner
     FROM bookings b JOIN profiles r ON r.user_id = b.renter_id JOIN profiles o ON o.user_id = b.owner_id
     WHERE b.code ILIKE $1 OR b.listing_title ILIKE $1 OR r.full_name ILIKE $1 OR o.full_name ILIKE $1
     ORDER BY b.created_at DESC LIMIT 100`, [q]);
  return c.json({ items: rows.map((row) => ({ id: row.id, code: row.code, status: row.status, title: row.listing_title,
    start: ms(row.starts_at), total: row.renter_total, renter: row.renter, owner: row.owner })) });
});

admin.post('/admin/bookings/:id/cancel', async (c) => {
  const user = await requireAdmin(c);
  const reason = text((await readJson(c)).reason, { name: 'Reason', min: 5, max: 500 });
  await transaction(async (client) => {
    const booking = await lockBooking(client, uuidParam(c.req.param('id')));
    if (!['requested', 'accepted', 'confirmed'].includes(booking.status)) throw conflict('Only bookings that have not started can be cancelled.');
    await cancelBooking(client, booking, 'admin', user.user_id, reason);
    await audit(client, user.user_id, 'booking.cancel', 'booking', booking.id, { status: booking.status }, { status: 'cancelled', reason });
  });
  return c.json({ ok: true });
});

// ---------- settings ----------
admin.get('/admin/settings', async (c) => {
  await requireAdmin(c);
  return c.json({ settings: await getSettings({ fresh: true }) });
});

admin.put('/admin/settings', async (c) => {
  const user = await requireAdmin(c);
  const body = await readJson(c);
  const bps = (value, name, max = 5000) => integer(value, { name, min: 0, max });
  const plans = {};
  for (const plan of ['basic', 'standard', 'premium']) {
    const input = body.protection_plans?.[plan] || {};
    plans[plan] = {
      label: text(input.label, { name: `${plan} label`, min: 2, max: 40 }),
      premium_bps: bps(input.premium_bps, `${plan} premium`),
      coverage_bps: bps(input.coverage_bps, `${plan} coverage`, 10000),
      deductible_bps: bps(input.deductible_bps, `${plan} deductible`)
    };
  }
  const bank = body.bank_details || {};
  const next = {
    owner_commission_bps: bps(body.owner_commission_bps, 'Owner commission'),
    renter_service_fee_bps: bps(body.renter_service_fee_bps, 'Renter service fee'),
    tax_on_fees_bps: bps(body.tax_on_fees_bps, 'Tax on fees'),
    protection_plans: plans,
    bank_details: {
      account_title: text(bank.account_title, { name: 'Account title', min: 2, max: 120 }),
      bank_name: text(bank.bank_name, { name: 'Bank name', min: 2, max: 120 }),
      iban: text(bank.iban, { name: 'IBAN', min: 10, max: 40 }),
      raast_id: text(bank.raast_id, { name: 'Raast ID', max: 60 })
    }
  };
  const before = await getSettings({ fresh: true });
  await transaction(async (client) => {
    for (const [key, value] of Object.entries(next)) {
      await client.query(`INSERT INTO platform_settings (key, value, updated_by) VALUES ($1, $2, $3)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [key, JSON.stringify(value), user.user_id]);
    }
    await audit(client, user.user_id, 'settings.update', 'platform_settings', 'all', before, next);
  });
  clearSettingsCache();
  return c.json({ settings: await getSettings({ fresh: true }) });
});

// ---------- ledger health ----------
admin.get('/admin/ledger', async (c) => {
  await requireAdmin(c);
  const [unbalanced, balances] = await Promise.all([
    query('SELECT count(*)::int AS count FROM (SELECT txn_id FROM ledger_entries GROUP BY txn_id HAVING sum(amount) <> 0) t'),
    query('SELECT account, sum(amount)::bigint AS balance FROM ledger_entries GROUP BY account ORDER BY account')
  ]);
  return c.json({ unbalancedTransactions: unbalanced.rows[0].count,
    balances: Object.fromEntries(balances.rows.map((row) => [row.account, row.balance])) });
});
