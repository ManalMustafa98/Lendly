import { randomUUID } from 'node:crypto';
import { applyBps } from '../shared/core.mjs';

/**
 * Double-entry ledger. Debits are positive, credits negative, and every posting sums to zero.
 * Accounts:
 *   cash                 money Lendly holds (bank account / gateway balance)
 *   owner_payable        owed to the owner, paid out after completion
 *   refunds_payable      owed back to the renter (cancellations, deposits, approved issues)
 *   deposits_held        security deposits held during a booking
 *   protection_pool      Lendly Protect premiums collected and claims paid from them
 *   revenue_commission   Lendly's commission from owners
 *   revenue_service_fee  Lendly's service fee from renters
 *   tax_payable          tax collected on Lendly's fees
 */
export async function post(client, bookingId, memo, entries) {
  const lines = entries.filter(([, amount]) => amount !== 0);
  const sum = lines.reduce((total, [, amount]) => total + amount, 0);
  if (sum !== 0) throw new Error(`Unbalanced ledger posting "${memo}": ${sum}`);
  if (!lines.length) return null;
  const txnId = randomUUID();
  const values = [];
  const params = [];
  lines.forEach(([account, amount], index) => {
    const base = index * 5;
    values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`);
    params.push(txnId, bookingId, account, amount, memo);
  });
  await client.query(`INSERT INTO ledger_entries (txn_id, booking_id, account, amount, memo) VALUES ${values.join(', ')}`, params);
  return txnId;
}

/** How a booking's money is split across credit accounts (positive = size of the credit). */
export function allocation(booking, retained = null) {
  if (!retained) {
    return {
      owner_payable: booking.owner_payout,
      revenue_commission: booking.commission,
      revenue_service_fee: booking.service_fee,
      tax_payable: booking.tax,
      protection_pool: booking.premium,
      deposits_held: booking.deposit
    };
  }
  // After a cancellation: only the retained part of the rental (and fees) stays with Lendly/owner.
  const commission = applyBps(retained.subtotal, booking.rates.commissionBps);
  return {
    owner_payable: retained.subtotal - commission,
    revenue_commission: commission,
    revenue_service_fee: retained.serviceFee,
    tax_payable: retained.tax,
    protection_pool: 0,
    deposits_held: 0
  };
}

const credits = (map) => Object.entries(map).map(([account, amount]) => [account, -amount]);

export function postPaymentReceived(client, booking) {
  return post(client, booking.id, `Payment received for ${booking.code}`,
    [['cash', booking.renter_total], ...credits(allocation(booking))]);
}

/** Re-split a paid booking after cancellation; the difference becomes a refund owed to the renter. */
export function postCancellation(client, booking, refund) {
  const before = allocation(booking);
  const after = allocation(booking, {
    subtotal: booking.subtotal - refund.subtotal,
    serviceFee: booking.service_fee - refund.serviceFee,
    tax: booking.tax - refund.tax
  });
  const entries = Object.keys(before).map((account) => [account, before[account] - after[account]]);
  entries.push(['refunds_payable', -refund.total]);
  return post(client, booking.id, `Cancellation of ${booking.code}`, entries);
}

export const postDepositRelease = (client, booking, toRenter, toOwner) =>
  post(client, booking.id, `Deposit settlement for ${booking.code}`,
    [['deposits_held', toRenter + toOwner], ['refunds_payable', -toRenter], ['owner_payable', -toOwner]]);

export const postProtectionPayout = (client, booking, amount) =>
  post(client, booking.id, `Lendly Protect payout for ${booking.code}`, [['protection_pool', amount], ['owner_payable', -amount]]);

export const postRenterRefundFromOwner = (client, booking, amount) =>
  post(client, booking.id, `Approved renter issue on ${booking.code}`, [['owner_payable', amount], ['refunds_payable', -amount]]);

export const postPayoutPaid = (client, booking, amount) =>
  post(client, booking.id, `Owner payout for ${booking.code}`, [['owner_payable', amount], ['cash', -amount]]);

export const postRefundPaid = (client, bookingId, amount, code) =>
  post(client, bookingId, `Refund paid for ${code}`, [['refunds_payable', amount], ['cash', -amount]]);

/** Current balance of one account for one booking, as a positive amount owed (credit balance). */
export async function owed(client, bookingId, account) {
  const { rows: [row] } = await client.query(
    'SELECT coalesce(-sum(amount), 0)::bigint AS owed FROM ledger_entries WHERE booking_id = $1 AND account = $2',
    [bookingId, account]
  );
  return row.owed;
}
