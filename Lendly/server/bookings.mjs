import { cancellationRefund, DAY, HOUR } from '../shared/core.mjs';
import { pool, transaction } from './db.mjs';
import { conflict, notFound } from './http.mjs';
import * as ledger from './ledger.mjs';
import { notify } from './notify.mjs';
import { canTransition } from './booking-rules.mjs';

export { canTransition } from './booking-rules.mjs';

export async function lockBooking(client, id) {
  const { rows: [booking] } = await client.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]);
  if (!booking) throw notFound('Booking not found.');
  return booking;
}

export async function transition(client, booking, to, actorId, note = '', columns = {}) {
  if (!canTransition(booking.status, to)) {
    throw conflict(`This booking is ${booking.status.replace('_', ' ')} and cannot be moved to ${to.replace('_', ' ')}.`);
  }
  const names = Object.keys(columns);
  const sets = names.map((name, index) => `${name} = $${index + 3}`);
  const { rows: [updated] } = await client.query(
    `UPDATE bookings SET status = $2, updated_at = now()${sets.length ? `, ${sets.join(', ')}` : ''}
     WHERE id = $1 RETURNING *`,
    [booking.id, to, ...names.map((name) => columns[name])]
  );
  await client.query(
    'INSERT INTO booking_events (booking_id, actor_id, from_status, to_status, note) VALUES ($1, $2, $3, $4, $5)',
    [booking.id, actorId, booking.status, to, note]
  );
  return updated;
}

const link = (booking) => `#/bookings/${booking.id}`;
const notifyBoth = async (client, booking, message) => {
  await notify(client, booking.renter_id, { ...message, link: link(booking) });
  await notify(client, booking.owner_id, { ...message, link: link(booking) });
};

/** A successful payment confirms the booking and records the money in the ledger. */
export async function markPaid(client, booking, actorId) {
  const updated = await transition(client, booking, 'confirmed', actorId, 'Payment received', { paid_at: new Date() });
  await ledger.postPaymentReceived(client, updated);
  await notifyBoth(client, updated, {
    kind: 'booking_confirmed', title: `Booking ${updated.code} is confirmed`,
    body: `Payment received for ${updated.listing_title}. Pickup details are now visible on the booking.`
  });
  return updated;
}

const refundShape = (booking) => ({
  subtotal: booking.subtotal, serviceFee: booking.service_fee, tax: booking.tax, deposit: booking.deposit,
  deliveryFee: booking.delivery_fee, premium: booking.premium, premiumPayer: booking.premium_payer,
  cancellationPolicy: booking.cancellation_policy, start: booking.starts_at.getTime()
});

export async function cancelBooking(client, booking, by, actorId, reason) {
  const paid = booking.status === 'confirmed';
  const updated = await transition(client, booking, 'cancelled', actorId, reason, { cancelled_by: by, status_reason: reason });
  await client.query(`UPDATE payments SET status = 'cancelled', updated_at = now()
    WHERE booking_id = $1 AND status = 'initiated'`, [booking.id]);
  let refund = null;
  if (paid) {
    refund = cancellationRefund(refundShape(booking), by);
    await ledger.postCancellation(client, booking, refund);
    await client.query('INSERT INTO refunds (booking_id, renter_id, amount, reason) VALUES ($1, $2, $3, $4)',
      [booking.id, booking.renter_id, refund.total, `Cancellation by ${by}`]);
    // Whatever part of the rental was not refunded stays owed to the owner and is paid out.
    const owner = await ledger.owed(client, booking.id, 'owner_payable');
    if (owner > 0) await createPayout(client, updated, owner);
  }
  await notifyBoth(client, updated, {
    kind: 'booking_cancelled', title: `Booking ${updated.code} was cancelled`,
    body: refund ? `A refund of PKR ${Math.round(refund.total / 100).toLocaleString('en-PK')} will be sent to the renter.` : reason
  });
  return { booking: updated, refund };
}

async function createPayout(client, booking, amount) {
  const { rows: [owner] } = await client.query(
    'SELECT payout_method, payout_account_title, payout_bank_name, payout_account FROM profiles WHERE user_id = $1',
    [booking.owner_id]
  );
  await client.query(
    `INSERT INTO payouts (owner_id, booking_id, amount, destination) VALUES ($1, $2, $3, $4)
     ON CONFLICT (booking_id) DO NOTHING`,
    [booking.owner_id, booking.id, amount, JSON.stringify({
      method: owner.payout_method, accountTitle: owner.payout_account_title,
      bankName: owner.payout_bank_name, account: owner.payout_account
    })]
  );
  await notify(client, booking.owner_id, {
    kind: 'payout_created', title: `Payout scheduled for ${booking.code}`,
    body: `PKR ${Math.round(amount / 100).toLocaleString('en-PK')} will be sent to your payout account.`, link: '#/lend/earnings'
  });
}

/** Close a booking: release what is left of the deposit to the renter and schedule the owner's payout. */
export async function completeBooking(client, booking, actorId, note = 'Rental completed') {
  const updated = await transition(client, booking, 'completed', actorId, note, { completed_at: new Date() });
  const depositLeft = await ledger.owed(client, booking.id, 'deposits_held');
  if (depositLeft > 0) {
    await ledger.postDepositRelease(client, booking, depositLeft, 0);
    await client.query('INSERT INTO refunds (booking_id, renter_id, amount, reason) VALUES ($1, $2, $3, $4)',
      [booking.id, booking.renter_id, depositLeft, 'Security deposit returned']);
  }
  const ownerOwed = await ledger.owed(client, booking.id, 'owner_payable');
  if (ownerOwed > 0) await createPayout(client, updated, ownerOwed);
  await notifyBoth(client, updated, {
    kind: 'booking_completed', title: `${updated.listing_title}: rental complete`,
    body: 'Thanks for using Lendly. Leave a review to help the community.'
  });
  return updated;
}

// ---------- time-based sweeps (expiry, auto-complete) ----------
let lastSweep = 0;
export async function sweep({ force = false } = {}) {
  if (!force && Date.now() - lastSweep < 60_000) return;
  lastSweep = Date.now();
  const { rows } = await pool.query(
    `SELECT id FROM bookings WHERE
       (status = 'requested' AND created_at < now() - interval '24 hours')
       OR (status = 'requested' AND starts_at < now())
       OR (status = 'accepted' AND (accepted_at < now() - interval '48 hours' OR starts_at < now()))
       OR (status = 'returned' AND returned_at < now() - interval '48 hours'
           AND NOT EXISTS (SELECT 1 FROM claims WHERE claims.booking_id = bookings.id AND claims.status = 'open'))
     LIMIT 200`
  );
  for (const { id } of rows) {
    await transaction(async (client) => {
      const booking = await lockBooking(client, id);
      if (booking.status === 'requested') {
        const expired = await transition(client, booking, 'expired', null, 'The owner did not respond in time.');
        await notifyBoth(client, expired, { kind: 'booking_expired', title: `Request ${expired.code} expired`,
          body: 'The owner did not respond in time. No payment was taken.' });
      } else if (booking.status === 'accepted') {
        const expired = await transition(client, booking, 'expired', null, 'Payment was not completed in time.');
        await client.query(`UPDATE payments SET status = 'cancelled', updated_at = now() WHERE booking_id = $1 AND status = 'initiated'`, [id]);
        await notifyBoth(client, expired, { kind: 'booking_expired', title: `Booking ${expired.code} expired`,
          body: 'Payment was not completed within 48 hours, so the dates were released.' });
      } else if (booking.status === 'returned') {
        await completeBooking(client, booking, null, 'No issues reported within 48 hours of return');
      }
    }).catch((error) => console.error(`Sweep of booking ${id} failed: ${error.message}`));
  }
}

export const sweepWindows = { requestHours: 24, paymentHours: 48, claimHours: 48, HOUR, DAY };
