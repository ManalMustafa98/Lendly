// End-to-end test of the whole marketplace over HTTP against a running server (npm start).
// Creates fresh users each run on the current (development) branch.
//   E2E_BASE_URL=http://127.0.0.1:8080 npm run test:e2e
//   E2E_BASE_URL=<function url> E2E_API_ONLY=1 npm run test:e2e   (deployed API, no frontend)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { apiClient, formWith, karachiSlot, signInOrUp } from './lib/lendly.mjs';

const branch = process.env.NEON_BRANCH || '';
if (!branch || branch === 'production' || branch === 'main') {
  console.error(`Refusing to run on branch "${branch || 'unknown'}". Use a development branch.`);
  process.exit(1);
}
const root = (process.env.E2E_BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
const api = apiClient(`${root}/api`);
const authBase = process.env.NEON_AUTH_BASE_URL;
let db;
for (let attempt = 1; ; attempt += 1) { // local DNS sometimes fails the first lookup
  db = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED });
  try { await db.connect(); break; } catch (error) {
    if (attempt === 4 || error.code !== 'ENOTFOUND') throw error;
    await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
  }
}

let step = 0;
async function check(name, work) {
  step += 1;
  try {
    const result = await work();
    console.log(`ok ${step} - ${name}`);
    return result;
  } catch (error) {
    console.error(`not ok ${step} - ${name}\n  ${error.stack || error.message}`);
    await db.end();
    process.exit(1);
  }
}
async function rejects(promise, status) {
  try {
    await promise;
  } catch (error) {
    assert.equal(error.status, status, error.message);
    return error;
  }
  throw new Error(`Expected HTTP ${status}, but the request succeeded.`);
}
const photo = async (name) => ({ bytes: await readFile(new URL(`../seed/images/${name}.webp`, import.meta.url)), type: 'image/webp', name: `${name}.webp` });
const pdf = { bytes: Buffer.from('%PDF-1.4\n%%EOF\n'), type: 'application/pdf', name: 'receipt.pdf' };
const PKR = (rupees) => rupees * 100;

const run = Date.now().toString(36);
const password = `E2e-${run}-Pass!`;
const person = (role) => ({ email: `e2e-${role}-${run}@example.com`, password, name: `E2E ${role}` });

await check('health: Postgres and object storage are reachable', async () => {
  const health = await api('/health');
  assert.equal(health.ok, true, JSON.stringify(health));
});
await check('signed-out requests get 401', () => rejects(api('/me'), 401));
await check('a forged token gets 401', () => rejects(api('/me', { token: 'eyJhbGciOiJIUzI1NiJ9.e30.x' }), 401));

const [owner, renter, admin] = await check('three users sign up through Neon Auth', () =>
  Promise.all(['owner', 'renter', 'admin'].map((role) => signInOrUp(authBase, person(role)))));
const as = (user) => (path, options = {}) => api(path, { ...options, token: user.token });
const O = as(owner);
const R = as(renter);
const A = as(admin);

await check('profiles are created and updated', async () => {
  await O('/me', { method: 'PUT', body: { name: 'E2E Owner', phone: '0300 1234567', city: 'Karachi', bio: '' } });
  await R('/me', { method: 'PUT', body: { name: 'E2E Renter', phone: '0321 7654321', city: 'Lahore', bio: '' } });
  const { user } = await O('/me');
  assert.equal(user.phone, '+923001234567');
  await rejects(R('/me', { method: 'PUT', body: { name: 'E2E Renter', phone: '12345' } }), 400);
});
await check('non-admins get 403 on admin routes', () => rejects(R('/admin/stats'), 403));
await A('/me'); // creates the profile
await db.query('UPDATE profiles SET is_admin = true WHERE user_id = $1', [admin.id]);
await check('admin can open the dashboard', async () => {
  const { stats, queues } = await A('/admin/stats');
  assert.ok('gmv' in stats && 'kyc' in queues);
});

await check('owner sets a payout account', () => O('/me/payout', { method: 'PUT',
  body: { method: 'jazzcash', accountTitle: 'E2E Owner', account: '0300 1234567' } }));

let listingId;
await check('unverified owner can create a draft but not publish it', async () => {
  ({ id: listingId } = await O('/listings', { body: {
    title: `E2E Test Camera ${run}`, category: 'Cameras & photo', description: 'A camera used only by the automated end-to-end test.',
    brandModel: 'Test', condition: 'good', included: ['Battery'], tags: `e2e${run}`, city: 'Karachi', area: 'Clifton',
    dailyRate: PKR(5000), minHours: 24, deposit: PKR(20000), replacementValue: PKR(200000), cancellationPolicy: 'flexible',
    protectionPlan: 'standard', protectionPayer: 'renter'
  } }));
  await O(`/listings/${listingId}/photos`, { form: formWith({}, { photos: [await photo('camera')] }) });
  await rejects(O(`/listings/${listingId}/status`, { body: { status: 'active' } }), 403);
});

await check('owner submits CNIC verification; admin approves', async () => {
  const files = await photo('camera');
  await O('/me/kyc', { form: formWith({ cnic: '42101-1234567-1' }, { front: [files], back: [files], selfie: [files] }) });
  const { items } = await A('/admin/kyc');
  const mine = items.find((item) => item.userId === owner.id);
  assert.ok(mine?.front?.startsWith('http'), 'KYC images have signed URLs');
  assert.equal(mine.cnicLast4, '5671'); // only the last 4 digits are stored
  await A(`/admin/kyc/${mine.id}`, { body: { decision: 'approve' } });
  assert.equal((await O('/me')).user.verificationStatus, 'verified');
});

await check('verified owner publishes; renter finds it in search', async () => {
  await O(`/listings/${listingId}/status`, { body: { status: 'active' } });
  const { listings } = await api(`/listings?q=e2e${run}`);
  assert.equal(listings.length, 1);
  assert.ok(listings[0].coverUrl);
  await rejects(R(`/listings/${listingId}/status`, { body: { status: 'paused' } }), 403); // not the owner
});

const slotA = karachiSlot(30);
let bookingA;
await check('renter requests 2 days; quote matches the booking', async () => {
  const { quote } = await api('/quote', { body: { listingId, ...slotA, amount: 2, unit: 'day' } });
  bookingA = await R('/bookings', { body: { listingId, ...slotA, amount: 2, unit: 'day', note: 'E2E' } });
  assert.equal(bookingA.status, 'requested');
  const { booking } = await R(`/bookings/${bookingA.id}`);
  // 10,000 rental + 5% fee 500 + 8% protection 800 + 20,000 deposit
  assert.equal(quote.renterTotal, PKR(31300));
  assert.equal(booking.money.renterTotal, quote.renterTotal);
});
await check('overlapping dates are refused with 409', () =>
  rejects(R('/bookings', { body: { listingId, ...slotA, amount: 1, unit: 'day' } }), 409));
await check('renter cannot accept their own request; owner accepts', async () => {
  await rejects(R(`/bookings/${bookingA.id}/accept`, { body: {} }), 403);
  await O(`/bookings/${bookingA.id}/accept`, { body: {} });
});
await check('contact details stay hidden before payment', async () => {
  const { booking } = await R(`/bookings/${bookingA.id}`);
  assert.equal(booking.owner.phone, null);
  assert.equal(booking.money.commission, null, 'renter does not see the commission');
  await R(`/bookings/${bookingA.id}/messages`, { body: { body: 'Call me on 0300 9999999' } });
  const { messages } = await O(`/bookings/${bookingA.id}/messages`);
  assert.ok(!messages.at(-1).body.includes('9999999'), 'phone number masked');
});

await check('bank transfer: receipt uploaded, admin verifies, booking confirmed', async () => {
  const { payment, bank } = await R(`/bookings/${bookingA.id}/pay`, { body: { method: 'bank_transfer' } });
  assert.ok(bank.iban && payment.reference);
  await R(`/payments/${payment.id}/receipt`, { form: formWith({ senderName: 'E2E Renter', transferTxnId: `TX${run}` }, { receipt: [pdf] }) });
  assert.equal((await R(`/bookings/${bookingA.id}`)).booking.status, 'payment_pending');
  await rejects(R(`/admin/payments/${payment.id}`, { body: { decision: 'approve' } }), 403);
  await A(`/admin/payments/${payment.id}`, { body: { decision: 'approve' } });
  const { booking } = await R(`/bookings/${bookingA.id}`);
  assert.equal(booking.status, 'confirmed');
  assert.ok(booking.owner.phone, 'phone revealed after payment');
});

await check('pickup and return checklists move the booking to active, then returned', async () => {
  const items = (labels) => JSON.stringify(Object.fromEntries(labels.map((label) => [label, true])));
  const pickup = items(['Item matches the listing photos', 'All listed accessories are included', 'Item powers on / works', 'Renter shown how to use it safely']);
  const back = items(['Item returned in the same condition', 'All accessories returned', 'Item cleaned', 'No new damage']);
  await O(`/bookings/${bookingA.id}/checklist/handover`, { form: formWith({ items: pickup, notes: '' }, { photos: [await photo('camera')] }) });
  await rejects(O(`/bookings/${bookingA.id}/checklist/handover`, { form: formWith({ items: pickup }) }), 409);
  await R(`/bookings/${bookingA.id}/checklist/handover`, { form: formWith({ items: pickup }) });
  assert.equal((await R(`/bookings/${bookingA.id}`)).booking.status, 'active');
  await R(`/bookings/${bookingA.id}/checklist/return`, { form: formWith({ items: back }) });
  await O(`/bookings/${bookingA.id}/checklist/return`, { form: formWith({ items: back }) });
  assert.equal((await R(`/bookings/${bookingA.id}`)).booking.status, 'returned');
});

await check('owner files a damage claim; renter responds; admin approves part of it', async () => {
  await O(`/bookings/${bookingA.id}/claims`, { form: formWith({ description: 'Scratched lens element found after return.', amount: String(PKR(30000)) },
    { evidence: [await photo('camera')] }) });
  assert.equal((await R(`/bookings/${bookingA.id}`)).booking.status, 'in_dispute');
  const { items } = await A('/admin/claims');
  const claim = items.find((item) => item.bookingId === bookingA.id);
  await R(`/claims/${claim.id}/respond`, { body: { response: 'The scratch was there at pickup.' } });
  // Approve 25,000: 20,000 from the deposit; the 5,000 remainder goes to Lendly Protect standard
  // (covers up to 80% of 200,000), minus its 10% deductible = 4,500.
  const { outcome } = await A(`/admin/claims/${claim.id}`, { body: { decision: 'approve', approvedAmount: PKR(25000), fromDeposit: PKR(20000), note: 'Partly approved after review.' } });
  assert.deepEqual(outcome, { approved_amount: PKR(25000), from_deposit: PKR(20000), from_protection: PKR(4500), refund_to_renter: 0 });
  assert.equal((await R(`/bookings/${bookingA.id}`)).booking.status, 'completed');
});

await check('admin pays the owner payout (rental + deposit share)', async () => {
  const { items } = await A('/admin/payouts');
  const payout = items.find((item) => item.bookingId === bookingA.id);
  // 10,000 rental - 1,000 commission + 20,000 from the deposit + 4,500 from Protect
  assert.equal(payout.amount, PKR(33500));
  await A(`/admin/payouts/${payout.id}/paid`, { body: { reference: `E2E-${run}` } });
  await rejects(A(`/admin/payouts/${payout.id}/paid`, { body: { reference: 'again' } }), 409);
});

await check('both parties review the completed rental', async () => {
  await R(`/bookings/${bookingA.id}/reviews`, { body: { rating: 4, body: 'Good camera.' } });
  await O(`/bookings/${bookingA.id}/reviews`, { body: { rating: 3, body: 'Returned with a scratch.' } });
  await rejects(R(`/bookings/${bookingA.id}/reviews`, { body: { rating: 5 } }), 409);
  const { listing } = await api(`/listings/${listingId}`);
  assert.equal(listing.reviews.length, 1);
});

let bookingB;
await check('card: declined test card fails, valid card confirms', async () => {
  bookingB = await R('/bookings', { body: { listingId, ...karachiSlot(24 * 6), amount: 1, unit: 'day' } });
  await O(`/bookings/${bookingB.id}/accept`, { body: {} });
  const first = await R(`/bookings/${bookingB.id}/pay`, { body: { method: 'card' } });
  const card = { holder: 'E2E Renter', expiry: '12/30', cvc: '123' };
  assert.equal((await R(`/mock-gateway/${first.payment.id}/charge`, { body: { ...card, cardNumber: '4000 0000 0000 0002' } })).status, 'failed');
  await rejects(R(`/mock-gateway/${first.payment.id}/charge`, { body: { ...card, cardNumber: '4242 4242 4242 4241' } }), 400);
  const second = await R(`/bookings/${bookingB.id}/pay`, { body: { method: 'card' } });
  assert.equal((await R(`/mock-gateway/${second.payment.id}/charge`, { body: { ...card, cardNumber: '4242 4242 4242 4242' } })).status, 'succeeded');
  assert.equal((await R(`/bookings/${bookingB.id}`)).booking.status, 'confirmed');
});
await check('a forged gateway webhook is rejected', () =>
  rejects(api('/webhooks/mockpay', { body: { paymentId: bookingB.id, status: 'succeeded' } }), 401));

await check('renter cancels early (flexible): full refund queued; admin processes it', async () => {
  await R(`/bookings/${bookingB.id}/cancel`, { body: { reason: 'Plans changed.' } });
  const { booking } = await R(`/bookings/${bookingB.id}`);
  assert.equal(booking.status, 'cancelled');
  const { items } = await A('/admin/refunds');
  const refunds = items.filter((item) => item.bookingId === bookingB.id);
  // 5,000 + 250 fee + 400 protection + 20,000 deposit
  assert.equal(refunds.reduce((sum, item) => sum + item.amount, 0), PKR(25650));
  for (const refund of refunds) await A(`/admin/refunds/${refund.id}/processed`, { body: { reference: `RF-${run}` } });
});

await check('ledger: every transaction balances', async () => {
  const ledger = await A('/admin/ledger');
  assert.equal(ledger.unbalancedTransactions, 0);
  const { rows } = await db.query(`SELECT account, sum(amount)::bigint AS total FROM ledger_entries WHERE booking_id = ANY($1) GROUP BY account`,
    [[bookingA.id, bookingB.id]]);
  const balance = Object.fromEntries(rows.map((row) => [row.account, Number(row.total)]));
  assert.equal(balance.owner_payable || 0, 0, 'owner fully paid');
  assert.equal(balance.deposits_held || 0, 0, 'no deposit left held');
  assert.equal(balance.refunds_payable || 0, 0, 'refunds paid');
  // Lendly: fee 500 + commission 1,000 + protection fee 800 - Protect payout 4,500 on A; B fully refunded.
  assert.equal(balance.cash, -PKR(2200));
});

await check('admin settings: fee change applies to new quotes only', async () => {
  const { settings } = await A('/admin/settings');
  try {
    await A('/admin/settings', { method: 'PUT', body: { ...settings, renter_service_fee_bps: 700 } });
    const { quote } = await api('/quote', { body: { listingId, ...karachiSlot(24 * 20), amount: 1, unit: 'day' } });
    assert.equal(quote.serviceFee, PKR(350));
  } finally {
    await A('/admin/settings', { method: 'PUT', body: settings });
  }
});

if (!process.env.E2E_API_ONLY) await check('frontend is served', async () => {
  const response = await fetch(`${root}/`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<main id="app"/);
});

await db.query(`UPDATE listings SET status = 'archived' WHERE id = $1`, [listingId]); // keep the demo catalogue clean
await db.end();
console.log(`\nAll ${step} end-to-end checks passed on branch ${branch}.`);
