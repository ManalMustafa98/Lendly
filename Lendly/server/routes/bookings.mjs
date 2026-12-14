import { Hono } from 'hono';
import { bookingWindow, cancellationRefund, formatPhone, HOUR, maskContactDetails, quoteBooking } from '../../shared/core.mjs';
import { requireUser } from '../auth.mjs';
import { cancelBooking, lockBooking, transition } from '../bookings.mjs';
import { query, transaction } from '../db.mjs';
import {
  badRequest, bookingCode, conflict, forbidden, integer, notFound, objectKey, oneOf, rateLimit, readForm, readJson,
  text, uploadedFiles, uuidParam
} from '../http.mjs';
import { notify } from '../notify.mjs';
import { getSettings } from '../settings.mjs';
import { signedUrl, uploads } from '../storage.mjs';
import { pricingShape, revealedReview } from './listings.mjs';

export const bookings = new Hono();

const revealedStatuses = ['confirmed', 'active', 'returned', 'in_dispute', 'completed'];
const checklistItems = {
  handover: ['Item matches the listing photos', 'All listed accessories are included', 'Item powers on / works', 'Renter shown how to use it safely'],
  return: ['Item returned in the same condition', 'All accessories returned', 'Item cleaned', 'No new damage']
};

function roleIn(booking, user) {
  if (booking.renter_id === user.user_id) return 'renter';
  if (booking.owner_id === user.user_id) return 'owner';
  if (user.is_admin) return 'admin';
  throw forbidden('This is not your booking.');
}

async function bookingFor(c, user) {
  const { rows: [booking] } = await query('SELECT * FROM bookings WHERE id = $1', [uuidParam(c.req.param('id'))]);
  if (!booking) throw notFound('Booking not found.');
  return { booking, role: roleIn(booking, user) };
}

// ---------- create ----------
bookings.post('/bookings', async (c) => {
  const user = await requireUser(c);
  rateLimit(`book:${user.user_id}`, 20, 3_600_000);
  if (!user.phone) throw badRequest('Add your mobile number in your profile before you book.');
  const body = await readJson(c);
  const listingId = uuidParam(body.listingId);
  let window;
  try {
    window = bookingWindow(body);
  } catch (error) {
    throw badRequest(error.message);
  }
  if (window.start < Date.now() + HOUR) throw badRequest('Choose a start time at least 1 hour from now.');
  if (window.start > Date.now() + 180 * 24 * HOUR) throw badRequest('You can book up to 6 months ahead.');
  const note = text(body.note, { name: 'Note to owner', max: 1000 });

  const booking = await transaction(async (client) => {
    const { rows: [listing] } = await client.query(
      `SELECT l.*, p.suspended FROM listings l JOIN profiles p ON p.user_id = l.owner_id WHERE l.id = $1 FOR UPDATE OF l`, [listingId]);
    if (!listing || listing.status !== 'active' || listing.suspended) throw notFound('This listing is not available.');
    if (listing.owner_id === user.user_id) throw badRequest('You cannot book your own listing.');
    const settings = await getSettings();
    let quote;
    try {
      quote = quoteBooking(pricingShape(listing), window, settings, { delivery: body.delivery === true });
    } catch (error) {
      throw badRequest(error.message);
    }
    const { rows: [{ blocked }] } = await client.query(
      `SELECT count(*)::int AS blocked FROM listing_blocks WHERE listing_id = $1
       AND tstzrange(starts_at, ends_at) && tstzrange(to_timestamp($2), to_timestamp($3))`,
      [listing.id, window.start / 1000, window.end / 1000]);
    if (blocked) throw conflict('The owner has blocked those dates. Try different dates.');
    const status = listing.instant_book ? 'accepted' : 'requested';
    let row;
    try {
      ({ rows: [row] } = await client.query(
        `INSERT INTO bookings (code, listing_id, renter_id, owner_id, listing_title, status, starts_at, ends_at, unit, amount,
           delivery, rate, subtotal, delivery_fee, service_fee, commission, tax, premium, premium_payer, protection_plan,
           protection_terms, replacement_value, deposit, renter_total, owner_payout, rates, cancellation_policy, renter_note, accepted_at)
         VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7), to_timestamp($8), $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
           $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29) RETURNING *`,
        [bookingCode(), listing.id, user.user_id, listing.owner_id, listing.title, status, window.start / 1000, window.end / 1000,
          quote.unit, quote.amount, quote.delivery, quote.rate, quote.subtotal, quote.deliveryFee, quote.serviceFee,
          quote.commission, quote.tax, quote.premium, quote.premiumPayer, quote.plan,
          quote.plan ? JSON.stringify(settings.protection_plans[quote.plan]) : null, listing.replacement_value,
          quote.deposit, quote.renterTotal, quote.ownerPayout, JSON.stringify(quote.rates), listing.cancellation_policy,
          note, status === 'accepted' ? new Date() : null]
      ));
    } catch (error) {
      if (error.code === '23P01') throw conflict('Those dates are already booked. Try different dates.');
      throw error;
    }
    await client.query('INSERT INTO booking_events (booking_id, actor_id, from_status, to_status, note) VALUES ($1, $2, NULL, $3, $4)',
      [row.id, user.user_id, status, listing.instant_book ? 'Instant booking' : 'Booking requested']);
    await notify(client, listing.owner_id, {
      kind: 'booking_requested', link: `#/bookings/${row.id}`,
      title: listing.instant_book ? `New instant booking: ${listing.title}` : `New request for ${listing.title}`,
      body: listing.instant_book ? 'The renter can now pay. You will be notified when payment is confirmed.'
        : 'Accept or decline within 24 hours, or the request expires.'
    });
    return row;
  });
  return c.json({ id: booking.id, code: booking.code, status: booking.status }, 201);
});

// ---------- list ----------
bookings.get('/my/bookings', async (c) => {
  const user = await requireUser(c);
  const role = c.req.query('role') === 'owner' ? 'owner' : 'renter';
  const { rows } = await query(
    `SELECT b.id, b.code, b.status, b.listing_id, b.listing_title, b.starts_at, b.ends_at, b.renter_total, b.owner_payout,
       b.unit, b.amount, b.created_at, other.full_name AS other_name,
       (SELECT object_key FROM listing_photos ph WHERE ph.listing_id = b.listing_id ORDER BY ph.position, ph.created_at LIMIT 1) AS cover_key
     FROM bookings b JOIN profiles other ON other.user_id = ${role === 'owner' ? 'b.renter_id' : 'b.owner_id'}
     WHERE ${role === 'owner' ? 'b.owner_id' : 'b.renter_id'} = $1
     ORDER BY CASE WHEN b.status IN ('requested', 'accepted', 'payment_pending', 'confirmed', 'active', 'returned', 'in_dispute') THEN 0 ELSE 1 END,
       b.starts_at DESC LIMIT 100`, [user.user_id]);
  return c.json({
    role,
    bookings: await Promise.all(rows.map(async (row) => ({
      id: row.id, code: row.code, status: row.status, listingId: row.listing_id, listingTitle: row.listing_title,
      start: row.starts_at.getTime(), end: row.ends_at.getTime(), unit: row.unit, amount: row.amount,
      total: role === 'owner' ? row.owner_payout : row.renter_total, otherName: row.other_name,
      coverUrl: await signedUrl(uploads, row.cover_key)
    })))
  });
});

// ---------- detail ----------
function allowedActions(booking, role, extra) {
  const actions = [];
  const s = booking.status;
  if (role === 'owner' && s === 'requested') actions.push('accept', 'decline');
  if (role === 'renter' && s === 'accepted') actions.push('pay');
  if (role === 'renter' && ['requested', 'accepted', 'confirmed'].includes(s)) actions.push('cancel');
  if (role === 'owner' && ['accepted', 'confirmed'].includes(s)) actions.push('cancel');
  if (s === 'confirmed' && (role === 'owner' || role === 'renter') && !extra.checklists.some((item) => item.stage === 'handover' && item.party === role)) actions.push('handover');
  if (s === 'active' && (role === 'owner' || role === 'renter') && !extra.checklists.some((item) => item.stage === 'return' && item.party === role)) actions.push('return');
  if (!extra.openClaim && role === 'owner' && s === 'returned' && booking.returned_at > Date.now() - 48 * HOUR) actions.push('claim');
  if (!extra.openClaim && role === 'owner' && s === 'active') actions.push('claim');
  if (!extra.openClaim && role === 'renter' && ['active', 'returned'].includes(s)) actions.push('claim');
  if (extra.openClaim && extra.openClaim.filed_by !== extra.userId && !extra.openClaim.response_text && role !== 'admin') actions.push('respond');
  if (s === 'completed' && role !== 'admin' && !extra.myReview) actions.push('review');
  if (role !== 'admin') actions.push('message');
  return actions;
}

bookings.get('/bookings/:id', async (c) => {
  const user = await requireUser(c);
  const { booking, role } = await bookingFor(c, user);
  const revealed = revealedStatuses.includes(booking.status);
  const [renter, owner, listing, events, payments, checklists, photos, claims, reviews, refunds, payout] = await Promise.all([
    query('SELECT full_name, phone, verification_status FROM profiles WHERE user_id = $1', [booking.renter_id]),
    query('SELECT full_name, phone, verification_status FROM profiles WHERE user_id = $1', [booking.owner_id]),
    query('SELECT city, area, pickup_address, delivery_note FROM listings WHERE id = $1', [booking.listing_id]),
    query('SELECT to_status, note, created_at FROM booking_events WHERE booking_id = $1 ORDER BY id', [booking.id]),
    query(`SELECT id, method, status, amount, reference, review_reason, card_last4, created_at FROM payments
      WHERE booking_id = $1 ORDER BY created_at DESC`, [booking.id]),
    query('SELECT stage, party, items, notes, created_at FROM booking_checklists WHERE booking_id = $1 ORDER BY created_at', [booking.id]),
    query('SELECT stage, object_key FROM booking_photos WHERE booking_id = $1 ORDER BY created_at', [booking.id]),
    query(`SELECT id, filed_by, kind, description, amount_claimed, status, response_text, decision_note, approved_amount,
      from_deposit, from_protection, refund_to_renter, created_at FROM claims WHERE booking_id = $1 ORDER BY created_at DESC`, [booking.id]),
    query(`SELECT rv.author_id, rv.rating, rv.body, rv.direction, rv.created_at, ${revealedReview} AS revealed
      FROM reviews rv WHERE rv.booking_id = $1`, [booking.id]),
    query('SELECT amount, reason, status, reference, created_at FROM refunds WHERE booking_id = $1 ORDER BY created_at', [booking.id]),
    query('SELECT amount, status, reference, paid_at FROM payouts WHERE booking_id = $1', [booking.id])
  ]);
  const claimRows = claims.rows;
  const evidence = claimRows.length ? (await query(
    'SELECT claim_id, object_key FROM claim_evidence WHERE claim_id = ANY($1) ORDER BY created_at', [claimRows.map((claim) => claim.id)])).rows : [];
  const openClaim = claimRows.find((claim) => claim.status === 'open') || null;
  const myReview = reviews.rows.find((review) => review.author_id === user.user_id) || null;
  const theirReview = reviews.rows.find((review) => review.author_id !== user.user_id && (review.revealed || role === 'admin')) || null;
  const party = (row) => row.rows[0];
  const r = party(renter);
  const o = party(owner);
  const l = party(listing);
  const showRenterMoney = role !== 'owner';
  const showOwnerMoney = role !== 'renter';

  return c.json({
    booking: {
      id: booking.id, code: booking.code, status: booking.status, role, listingId: booking.listing_id,
      listingTitle: booking.listing_title, start: booking.starts_at.getTime(), end: booking.ends_at.getTime(),
      unit: booking.unit, amount: booking.amount, delivery: booking.delivery, note: booking.renter_note,
      statusReason: booking.status_reason, cancellationPolicy: booking.cancellation_policy,
      createdAt: booking.created_at.getTime(), returnedAt: booking.returned_at?.getTime() || null,
      money: {
        rate: booking.rate, subtotal: booking.subtotal, deliveryFee: booking.delivery_fee,
        serviceFee: showRenterMoney ? booking.service_fee : null, tax: showRenterMoney ? booking.tax : null,
        commission: showOwnerMoney ? booking.commission : null, premium: booking.premium, premiumPayer: booking.premium_payer,
        deposit: booking.deposit, renterTotal: showRenterMoney ? booking.renter_total : null,
        ownerPayout: showOwnerMoney ? booking.owner_payout : null, rates: booking.rates
      },
      protection: booking.protection_plan ? { plan: booking.protection_plan, terms: booking.protection_terms,
        replacementValue: booking.replacement_value, payer: booking.premium_payer } : null,
      renter: { name: r.full_name, verified: r.verification_status === 'verified', phone: revealed || role === 'admin' ? formatPhone(r.phone) : null },
      owner: { name: o.full_name, verified: o.verification_status === 'verified', phone: revealed || role === 'admin' ? formatPhone(o.phone) : null },
      location: { city: l.city, area: l.area, pickupAddress: revealed || role !== 'renter' ? l.pickup_address : null, deliveryNote: l.delivery_note },
      events: events.rows.map((event) => ({ status: event.to_status, note: event.note, at: event.created_at.getTime() })),
      payments: role === 'owner' ? [] : payments.rows.map((payment) => ({
        id: payment.id, method: payment.method, status: payment.status, amount: payment.amount, reference: payment.reference,
        reason: payment.review_reason, cardLast4: payment.card_last4, at: payment.created_at.getTime()
      })),
      checklists: checklists.rows.map((item) => ({ stage: item.stage, party: item.party, items: item.items, notes: item.notes, at: item.created_at.getTime() })),
      photos: await Promise.all(photos.rows.map(async (photo) => ({ stage: photo.stage, url: await signedUrl(uploads, photo.object_key) }))),
      checklistItems,
      claims: await Promise.all(claimRows.map(async (claim) => ({
        id: claim.id, kind: claim.kind, byMe: claim.filed_by === user.user_id, description: claim.description,
        amountClaimed: claim.amount_claimed, status: claim.status, response: claim.response_text, decisionNote: claim.decision_note,
        approvedAmount: claim.approved_amount, fromDeposit: claim.from_deposit, fromProtection: claim.from_protection,
        refundToRenter: claim.refund_to_renter, at: claim.created_at.getTime(),
        evidence: await Promise.all(evidence.filter((item) => item.claim_id === claim.id).map((item) => signedUrl(uploads, item.object_key)))
      }))),
      myReview: myReview && { rating: myReview.rating, body: myReview.body },
      theirReview: theirReview && { rating: theirReview.rating, body: theirReview.body },
      refunds: role === 'owner' ? [] : refunds.rows.map((refund) => ({ amount: refund.amount, reason: refund.reason, status: refund.status, reference: refund.reference })),
      payout: role === 'renter' || !payout.rows[0] ? null : { amount: payout.rows[0].amount, status: payout.rows[0].status, reference: payout.rows[0].reference },
      cancellationPreview: role === 'renter' && booking.status === 'confirmed' ? cancellationRefund({
        subtotal: booking.subtotal, serviceFee: booking.service_fee, tax: booking.tax, deposit: booking.deposit,
        deliveryFee: booking.delivery_fee, premium: booking.premium, premiumPayer: booking.premium_payer,
        cancellationPolicy: booking.cancellation_policy, start: booking.starts_at.getTime()
      }, 'renter') : null,
      actions: allowedActions({ ...booking, returned_at: booking.returned_at?.getTime() || 0 }, role,
        { checklists: checklists.rows, openClaim, myReview, userId: user.user_id })
    }
  });
});

// ---------- owner decisions, cancellation ----------
bookings.post('/bookings/:id/accept', async (c) => {
  const user = await requireUser(c);
  await transaction(async (client) => {
    const booking = await lockBooking(client, uuidParam(c.req.param('id')));
    if (booking.owner_id !== user.user_id) throw forbidden('Only the owner can accept this request.');
    const updated = await transition(client, booking, 'accepted', user.user_id, 'Owner accepted', { accepted_at: new Date() });
    await notify(client, booking.renter_id, { kind: 'booking_accepted', link: `#/bookings/${booking.id}`,
      title: `${booking.listing_title}: request accepted`, body: 'Pay within 48 hours to confirm your booking.' });
    return updated;
  });
  return c.json({ ok: true });
});

bookings.post('/bookings/:id/decline', async (c) => {
  const user = await requireUser(c);
  const body = await readJson(c);
  const reason = text(body.reason, { name: 'Reason', max: 500 }) || 'The owner declined this request.';
  await transaction(async (client) => {
    const booking = await lockBooking(client, uuidParam(c.req.param('id')));
    if (booking.owner_id !== user.user_id) throw forbidden('Only the owner can decline this request.');
    await transition(client, booking, 'declined', user.user_id, reason, { status_reason: reason });
    await notify(client, booking.renter_id, { kind: 'booking_declined', link: `#/bookings/${booking.id}`,
      title: `${booking.listing_title}: request declined`, body: reason });
  });
  return c.json({ ok: true });
});

bookings.post('/bookings/:id/cancel', async (c) => {
  const user = await requireUser(c);
  const body = await readJson(c);
  const reason = text(body.reason, { name: 'Reason', max: 500 }) || 'Cancelled';
  const result = await transaction(async (client) => {
    const booking = await lockBooking(client, uuidParam(c.req.param('id')));
    const role = roleIn(booking, user);
    if (role === 'admin') throw forbidden('Admins cancel bookings from the admin console.');
    if (role === 'owner' && booking.status === 'requested') throw badRequest('Decline the request instead.');
    if (booking.status === 'payment_pending') throw conflict('Your payment is being reviewed. Wait for the review before cancelling.');
    return cancelBooking(client, booking, role, user.user_id, reason);
  });
  return c.json({ ok: true, refund: result.refund });
});

// ---------- handover / return checklists ----------
bookings.post('/bookings/:id/checklist/:stage', async (c) => {
  const user = await requireUser(c);
  rateLimit(`upload:${user.user_id}`, 60, 3_600_000);
  const stage = oneOf(c.req.param('stage'), ['handover', 'return'], 'stage');
  const form = await readForm(c, 8 * 1024 * 1024);
  let items;
  try {
    items = JSON.parse(String(form.get('items') || '{}'));
  } catch {
    throw badRequest('Send the checklist items as JSON.');
  }
  const checked = Object.fromEntries(checklistItems[stage].map((label) => [label, items[label] === true]));
  const notes = text(form.get('notes'), { name: 'Notes', max: 1000 });
  const files = await uploadedFiles(form, 'photos', { max: 6, maxBytes: 1024 * 1024 });
  const { booking: current, role } = await bookingFor(c, user);
  if (role === 'admin') throw forbidden('Only the renter and owner complete checklists.');
  if (current.status !== (stage === 'handover' ? 'confirmed' : 'active')) {
    throw conflict(stage === 'handover' ? 'Pickup can be confirmed once the booking is confirmed.' : 'Return can be confirmed while the item is in use.');
  }
  const keys = [];
  for (const file of files) {
    const key = objectKey(`bookings/${current.id}/${stage}`, file.extension);
    await uploads.upload(key, file.bytes, { contentType: file.contentType });
    keys.push(key);
  }
  await transaction(async (client) => {
    const booking = await lockBooking(client, current.id);
    try {
      await client.query('INSERT INTO booking_checklists (booking_id, stage, party, user_id, items, notes) VALUES ($1, $2, $3, $4, $5, $6)',
        [booking.id, stage, role, user.user_id, JSON.stringify(checked), notes]);
    } catch (error) {
      if (error.code === '23505') throw conflict('You already confirmed this step.');
      throw error;
    }
    for (const key of keys) {
      await client.query('INSERT INTO booking_photos (booking_id, stage, uploaded_by, object_key) VALUES ($1, $2, $3, $4)', [booking.id, stage, user.user_id, key]);
    }
    const { rows: [{ count }] } = await client.query('SELECT count(*)::int AS count FROM booking_checklists WHERE booking_id = $1 AND stage = $2', [booking.id, stage]);
    const other = role === 'owner' ? booking.renter_id : booking.owner_id;
    if (count === 2) {
      const to = stage === 'handover' ? 'active' : 'returned';
      await transition(client, booking, to, user.user_id, stage === 'handover' ? 'Pickup confirmed by both' : 'Return confirmed by both',
        stage === 'handover' ? { picked_up_at: new Date() } : { returned_at: new Date() });
      const message = stage === 'handover'
        ? { title: `${booking.listing_title} picked up`, body: 'Enjoy the rental. Confirm the return together when it comes back.' }
        : { title: `${booking.listing_title} returned`, body: 'The owner has 48 hours to report any damage. Then the deposit is released.' };
      await notify(client, booking.renter_id, { kind: `booking_${to}`, link: `#/bookings/${booking.id}`, ...message });
      await notify(client, booking.owner_id, { kind: `booking_${to}`, link: `#/bookings/${booking.id}`, ...message });
    } else {
      await notify(client, other, { kind: 'checklist', link: `#/bookings/${booking.id}`,
        title: `Confirm the ${stage === 'handover' ? 'pickup' : 'return'} of ${booking.listing_title}`,
        body: `The ${role} has completed their checklist. Complete yours to continue.` });
    }
  });
  return c.json({ ok: true }, 201);
});

// ---------- claims and disputes ----------
bookings.post('/bookings/:id/claims', async (c) => {
  const user = await requireUser(c);
  rateLimit(`upload:${user.user_id}`, 60, 3_600_000);
  const form = await readForm(c, 8 * 1024 * 1024);
  const description = text(form.get('description'), { name: 'Description', min: 10, max: 3000 });
  const amount = integer(form.get('amount'), { name: 'Amount', min: 100, max: 100_000_000_00 });
  const { booking: current, role } = await bookingFor(c, user);
  if (role === 'admin') throw forbidden('Admins resolve claims; they do not file them.');
  const kind = role === 'owner' ? 'damage' : 'renter_issue';
  const files = await uploadedFiles(form, 'evidence', { min: kind === 'damage' ? 1 : 0, max: 6, maxBytes: 2 * 1024 * 1024, documents: true, name: 'evidence file' });
  const keys = [];
  for (const file of files) {
    const key = objectKey(`claims/${current.id}`, file.extension);
    await uploads.upload(key, file.bytes, { contentType: file.contentType });
    keys.push(key);
  }
  const claimId = await transaction(async (client) => {
    const booking = await lockBooking(client, current.id);
    const allowed = kind === 'damage'
      ? booking.status === 'active' || (booking.status === 'returned' && booking.returned_at > new Date(Date.now() - 48 * HOUR))
      : ['active', 'returned'].includes(booking.status);
    if (!allowed) throw conflict(kind === 'damage' ? 'Damage claims can be filed up to 48 hours after return.' : 'Issues can be reported while the rental is in use or just returned.');
    let claim;
    try {
      ({ rows: [claim] } = await client.query(
        'INSERT INTO claims (booking_id, filed_by, kind, description, amount_claimed) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [booking.id, user.user_id, kind, description, amount]));
    } catch (error) {
      if (error.code === '23505') throw conflict('There is already an open claim on this booking.');
      throw error;
    }
    for (const key of keys) await client.query('INSERT INTO claim_evidence (claim_id, uploaded_by, object_key) VALUES ($1, $2, $3)', [claim.id, user.user_id, key]);
    await transition(client, booking, 'in_dispute', user.user_id, kind === 'damage' ? 'Owner filed a damage claim' : 'Renter reported an issue');
    const other = role === 'owner' ? booking.renter_id : booking.owner_id;
    await notify(client, other, { kind: 'claim_filed', link: `#/bookings/${booking.id}`,
      title: `${kind === 'damage' ? 'Damage claim' : 'Issue reported'} on ${booking.listing_title}`,
      body: 'Lendly will review it. Add your side of the story on the booking page.' });
    return claim.id;
  });
  return c.json({ id: claimId }, 201);
});

bookings.post('/claims/:id/respond', async (c) => {
  const user = await requireUser(c);
  const body = await readJson(c);
  const response = text(body.response, { name: 'Response', min: 5, max: 3000 });
  await transaction(async (client) => {
    const { rows: [claim] } = await client.query('SELECT * FROM claims WHERE id = $1 FOR UPDATE', [uuidParam(c.req.param('id'))]);
    if (!claim) throw notFound('Claim not found.');
    const booking = await lockBooking(client, claim.booking_id);
    const role = roleIn(booking, user);
    if (role === 'admin' || claim.filed_by === user.user_id) throw forbidden('Only the other party can respond.');
    if (claim.status !== 'open' || claim.response_text) throw conflict('This claim already has a response.');
    await client.query('UPDATE claims SET response_text = $2, responded_at = now() WHERE id = $1', [claim.id, response]);
  });
  return c.json({ ok: true });
});

// ---------- reviews ----------
bookings.post('/bookings/:id/reviews', async (c) => {
  const user = await requireUser(c);
  const body = await readJson(c);
  const rating = integer(body.rating, { name: 'Rating', min: 1, max: 5 });
  const reviewText = text(body.body, { name: 'Review', max: 2000 });
  const { booking, role } = await bookingFor(c, user);
  if (role === 'admin') throw forbidden('Admins cannot review bookings.');
  if (booking.status !== 'completed') throw conflict('You can review once the rental is complete.');
  const renterReviews = role === 'renter';
  try {
    await query(
      'INSERT INTO reviews (booking_id, author_id, subject_id, listing_id, direction, rating, body) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [booking.id, user.user_id, renterReviews ? booking.owner_id : booking.renter_id, renterReviews ? booking.listing_id : null,
        renterReviews ? 'renter_to_owner' : 'owner_to_renter', rating, reviewText]);
  } catch (error) {
    if (error.code === '23505') throw conflict('You already reviewed this booking.');
    throw error;
  }
  await notify({ query }, renterReviews ? booking.owner_id : booking.renter_id, { kind: 'review', link: `#/bookings/${booking.id}`,
    title: `You received a review for ${booking.listing_title}`, body: 'It becomes visible once you leave yours, or after 14 days.' });
  return c.json({ ok: true }, 201);
});

// ---------- messages ----------
bookings.get('/bookings/:id/messages', async (c) => {
  const user = await requireUser(c);
  const { booking } = await bookingFor(c, user);
  const after = Number.parseInt(c.req.query('after') || '0', 10) || 0;
  const { rows } = await query(
    `SELECT m.id, m.sender_id, m.body, m.created_at, p.full_name FROM messages m JOIN profiles p ON p.user_id = m.sender_id
     WHERE m.booking_id = $1 AND m.id > $2 ORDER BY m.id LIMIT 200`, [booking.id, after]);
  return c.json({ messages: rows.map((row) => ({ id: row.id, mine: row.sender_id === user.user_id, sender: row.full_name,
    body: row.body, at: row.created_at.getTime() })) });
});

bookings.post('/bookings/:id/messages', async (c) => {
  const user = await requireUser(c);
  rateLimit(`message:${user.user_id}`, 30, 60_000);
  const { booking, role } = await bookingFor(c, user);
  if (role === 'admin') throw forbidden('Admins cannot post in booking threads.');
  let body = text((await readJson(c)).body, { name: 'Message', min: 1, max: 2000 });
  let masked = false;
  if (!revealedStatuses.includes(booking.status)) {
    const safe = maskContactDetails(body);
    masked = safe !== body;
    body = safe;
  }
  const { rows: [row] } = await query('INSERT INTO messages (booking_id, sender_id, body) VALUES ($1, $2, $3) RETURNING id',
    [booking.id, user.user_id, body]);
  const other = role === 'owner' ? booking.renter_id : booking.owner_id;
  await notify({ query }, other, { kind: 'message', link: `#/bookings/${booking.id}`, title: `New message about ${booking.listing_title}`, body: body.slice(0, 140) });
  return c.json({ id: row.id, masked }, 201);
});
