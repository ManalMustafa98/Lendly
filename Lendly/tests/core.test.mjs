import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyBps, bookingWindow, cancellationRefund, defaultSettings, HOUR, isCnic, isIban, maskContactDetails,
  normalizePhone, parseKarachi, protectionPayout, quoteBooking
} from '../shared/core.mjs';
import { allocation } from '../server/ledger.mjs';
import { canTransition } from '../server/booking-rules.mjs';

const listing = (overrides = {}) => ({
  hourlyRate: 950_00, dailyRate: 4_200_00, weeklyRate: null, minHours: 1, maxHours: null,
  deposit: 20_000_00, deliveryAvailable: true, deliveryFee: 1_500_00, protection: null, ...overrides
});
const window = (amount, unit, startDate = '2027-01-10', startTime = '10:00') => bookingWindow({ startDate, startTime, amount, unit });

test('PKT parsing round-trips and rejects impossible dates', () => {
  assert.equal(parseKarachi('2027-01-10T10:00'), Date.UTC(2027, 0, 10, 5, 0));
  assert.ok(Number.isNaN(parseKarachi('2027-02-30T10:00')));
});

test('quote: hourly rental, renter fee 5%, owner commission 10%', () => {
  const q = quoteBooking(listing(), window(4, 'hour'), defaultSettings);
  assert.equal(q.subtotal, 3_800_00);
  assert.equal(q.serviceFee, 190_00);
  assert.equal(q.commission, 380_00);
  assert.equal(q.renterTotal, 3_800_00 + 190_00 + 20_000_00);
  assert.equal(q.ownerPayout, 3_800_00 - 380_00);
  assert.equal(q.end - q.start, 4 * HOUR);
});

test('quote: delivery fee goes to the owner, unavailable unit is rejected', () => {
  const q = quoteBooking(listing(), window(2, 'day'), defaultSettings, { delivery: true });
  assert.equal(q.deliveryFee, 1_500_00);
  assert.equal(q.ownerPayout, 8_400_00 + 1_500_00 - 840_00);
  assert.throws(() => quoteBooking(listing(), window(1, 'week'), defaultSettings), /not offered by the week/);
});

test('quote: protection premium paid by renter vs owner', () => {
  const renterPays = quoteBooking(listing({ protection: { plan: 'standard', payer: 'renter' } }), window(1, 'day'), defaultSettings);
  assert.equal(renterPays.premium, 336_00); // 8% of 4,200
  assert.equal(renterPays.renterTotal, 4_200_00 + 210_00 + 336_00 + 20_000_00);
  assert.equal(renterPays.ownerPayout, 4_200_00 - 420_00);
  const ownerPays = quoteBooking(listing({ protection: { plan: 'standard', payer: 'owner' } }), window(1, 'day'), defaultSettings);
  assert.equal(ownerPays.renterTotal, 4_200_00 + 210_00 + 20_000_00);
  assert.equal(ownerPays.ownerPayout, 4_200_00 - 420_00 - 336_00);
});

test('quote: tax on fees when configured', () => {
  const q = quoteBooking(listing(), window(1, 'day'), { ...defaultSettings, tax_on_fees_bps: 1500 });
  assert.equal(q.tax, applyBps(210_00 + 420_00, 1500));
  assert.equal(q.renterTotal, 4_200_00 + 210_00 + q.tax + 20_000_00);
});

test('applyBps rounds half up and stays exact for large amounts', () => {
  assert.equal(applyBps(5, 5000), 3);
  assert.equal(applyBps(9_007_199_254_740, 1000), 900_719_925_474);
});

test('cancellation refunds follow each policy', () => {
  const start = Date.UTC(2027, 0, 10);
  const base = { subtotal: 10_000_00, serviceFee: 500_00, tax: 0, deposit: 5_000_00, deliveryFee: 0, premium: 800_00, premiumPayer: 'renter', start };
  const at = (hoursBefore) => start - hoursBefore * HOUR;
  const flex = { ...base, cancellationPolicy: 'flexible' };
  assert.equal(cancellationRefund(flex, 'renter', at(30)).total, 10_000_00 + 500_00 + 5_000_00 + 800_00);
  assert.equal(cancellationRefund(flex, 'renter', at(10)).total, 5_000_00 + 5_000_00 + 800_00);
  const moderate = { ...base, cancellationPolicy: 'moderate' };
  assert.equal(cancellationRefund(moderate, 'renter', at(24 * 6)).subtotal, 10_000_00);
  assert.equal(cancellationRefund(moderate, 'renter', at(24 * 2)).subtotal, 5_000_00);
  const strict = { ...base, cancellationPolicy: 'strict' };
  assert.equal(cancellationRefund(strict, 'renter', at(24 * 8)).subtotal, 5_000_00);
  assert.equal(cancellationRefund(strict, 'renter', at(24 * 2)).subtotal, 0);
  assert.equal(cancellationRefund(strict, 'renter', at(24 * 2)).total, 5_000_00 + 800_00);
  assert.equal(cancellationRefund(strict, 'owner', at(1)).total, 10_000_00 + 500_00 + 5_000_00 + 800_00);
});

test('protection payout: capped by coverage, minus deductible', () => {
  const standard = defaultSettings.protection_plans.standard; // 80% cover, 10% deductible
  assert.equal(protectionPayout(100_000_00, standard, 1_000_000_00), 90_000_00);
  assert.equal(protectionPayout(900_000_00, standard, 1_000_000_00), 720_000_00);
});

test('ledger allocation balances for payment and cancellation', () => {
  for (const payer of [null, 'renter', 'owner']) {
    const protection = payer ? { plan: 'premium', payer } : null;
    const q = quoteBooking(listing({ protection }), window(3, 'day'), { ...defaultSettings, tax_on_fees_bps: 1300 }, { delivery: true });
    const booking = {
      owner_payout: q.ownerPayout, commission: q.commission, service_fee: q.serviceFee, tax: q.tax, premium: q.premium,
      deposit: q.deposit, renter_total: q.renterTotal, subtotal: q.subtotal, rates: q.rates
    };
    const credits = Object.values(allocation(booking)).reduce((sum, value) => sum + value, 0);
    assert.equal(credits, q.renterTotal, `payment balances (premium payer ${payer})`);
    const refund = cancellationRefund({ ...q, premiumPayer: q.premiumPayer, cancellationPolicy: 'moderate', start: q.start }, 'renter', q.start - 10 * HOUR);
    const retained = allocation(booking, { subtotal: q.subtotal - refund.subtotal, serviceFee: q.serviceFee - refund.serviceFee, tax: q.tax - refund.tax });
    const kept = Object.values(retained).reduce((sum, value) => sum + value, 0);
    assert.equal(kept + refund.total, q.renterTotal, `cancellation balances (premium payer ${payer})`);
  }
});

test('booking state machine rejects illegal transitions', () => {
  assert.ok(canTransition('requested', 'accepted'));
  assert.ok(canTransition('accepted', 'confirmed'));
  assert.ok(!canTransition('requested', 'confirmed'));
  assert.ok(!canTransition('completed', 'cancelled'));
  assert.ok(!canTransition('active', 'cancelled'));
});

test('Pakistan formats: phone, CNIC, IBAN', () => {
  assert.equal(normalizePhone('0300 1234567'), '+923001234567');
  assert.equal(normalizePhone('+92-321-7654321'), '+923217654321');
  assert.equal(normalizePhone('021 1234567'), null);
  assert.ok(isCnic('42101-1234567-1'));
  assert.ok(!isCnic('4210112345671'));
  assert.ok(isIban('PK36 SCBL 0000 0011 2345 6702'));
  assert.ok(!isIban('GB29NWBK60161331926819'));
});

test('contact details are masked before confirmation', () => {
  assert.match(maskContactDetails('call me 0300 1234567'), /hidden/);
  assert.equal(maskContactDetails('pickup at 10am'), 'pickup at 10am');
});
