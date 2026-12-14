import { Hono } from 'hono';
import {
  bookingWindow, categoryNames, cities, cityNames, conditions, holdingStatuses, parseKarachi, quoteBooking
} from '../../shared/core.mjs';
import { currentUser, requireUser } from '../auth.mjs';
import { query, transaction } from '../db.mjs';
import {
  badRequest, conflict, forbidden, integer, notFound, objectKey, oneOf, rateLimit, readForm, readJson,
  text, uploadedFiles, uuidParam
} from '../http.mjs';
import { getSettings } from '../settings.mjs';
import { signedUrl, uploads } from '../storage.mjs';

export const listings = new Hono();

const MAX_PHOTOS = 8;
const MAX_RATE = 100_000_000_00; // PKR 100M in paisa

// Reviews become visible once both sides have reviewed, or 14 days after the first one.
export const revealedReview = `(EXISTS (SELECT 1 FROM reviews other WHERE other.booking_id = rv.booking_id
  AND other.author_id <> rv.author_id) OR rv.created_at < now() - interval '14 days')`;

const cardColumns = `l.id, l.title, l.category, l.city, l.area, l.hourly_rate, l.daily_rate, l.weekly_rate, l.deposit,
  l.instant_book, l.delivery_available, l.protection_plan, l.protection_payer, l.status,
  p.verification_status = 'verified' AS owner_verified,
  (SELECT object_key FROM listing_photos ph WHERE ph.listing_id = l.id ORDER BY ph.position, ph.created_at LIMIT 1) AS cover_key,
  (SELECT round(avg(rv.rating)::numeric, 1)::float FROM reviews rv
     WHERE rv.listing_id = l.id AND rv.direction = 'renter_to_owner' AND ${revealedReview}) AS avg_rating,
  (SELECT count(*)::int FROM reviews rv
     WHERE rv.listing_id = l.id AND rv.direction = 'renter_to_owner' AND ${revealedReview}) AS review_count`;

export async function toCard(row) {
  return {
    id: row.id, title: row.title, category: row.category, city: row.city, area: row.area,
    hourlyRate: row.hourly_rate, dailyRate: row.daily_rate, weeklyRate: row.weekly_rate, deposit: row.deposit,
    instantBook: row.instant_book, deliveryAvailable: row.delivery_available, status: row.status,
    protection: row.protection_plan ? { plan: row.protection_plan, payer: row.protection_payer } : null,
    ownerVerified: row.owner_verified, coverUrl: await signedUrl(uploads, row.cover_key),
    rating: row.review_count ? { average: row.avg_rating, count: row.review_count } : null
  };
}

/** Shape used by shared/core.mjs pricing. */
export const pricingShape = (row) => ({
  hourlyRate: row.hourly_rate, dailyRate: row.daily_rate, weeklyRate: row.weekly_rate, minHours: row.min_hours,
  maxHours: row.max_hours, deposit: row.deposit, deliveryAvailable: row.delivery_available, deliveryFee: row.delivery_fee,
  protection: row.protection_plan ? { plan: row.protection_plan, payer: row.protection_payer } : null
});

const stopWords = new Set(['a', 'an', 'and', 'for', 'i', 'in', 'me', 'my', 'need', 'of', 'on', 'or', 'rent', 'the', 'to', 'want', 'with']);
function searchQuery(q) {
  const words = (String(q || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((word) => word.length > 1 && !stopWords.has(word)).slice(0, 8);
  return words.length ? words.map((word) => `${word}:*`).join(' | ') : null;
}

// ---------- public: search ----------
listings.get('/listings', async (c) => {
  const params = [];
  const where = [`l.status = 'active'`, 'NOT p.suspended'];
  const add = (value) => { params.push(value); return `$${params.length}`; };
  const q = c.req.query();

  const tsquery = searchQuery(q.q);
  let rank = '0';
  if (tsquery) {
    const ref = add(tsquery);
    where.push(`l.search @@ to_tsquery('simple', ${ref})`);
    rank = `ts_rank(l.search, to_tsquery('simple', ${ref}))`;
  }
  if (q.city && cityNames.includes(q.city)) where.push(`l.city = ${add(q.city)}`);
  if (q.area) where.push(`l.area = ${add(String(q.area).slice(0, 60))}`);
  if (q.category && categoryNames.includes(q.category)) where.push(`l.category = ${add(q.category)}`);
  const dayPrice = 'coalesce(l.daily_rate, l.hourly_rate * 24, l.weekly_rate / 7)';
  if (q.minPrice) where.push(`${dayPrice} >= ${add(integer(q.minPrice, { name: 'Minimum price', max: MAX_RATE }))}`);
  if (q.maxPrice) where.push(`${dayPrice} <= ${add(integer(q.maxPrice, { name: 'Maximum price', max: MAX_RATE }))}`);
  if (q.delivery === '1') where.push('l.delivery_available');
  if (q.protected === '1') where.push('l.protection_plan IS NOT NULL');
  if (q.verified === '1') where.push(`p.verification_status = 'verified'`);
  if (q.instant === '1') where.push('l.instant_book');
  if (q.start && q.end) {
    const start = parseKarachi(q.start);
    const end = parseKarachi(q.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw badRequest('Choose a valid date range.');
    const range = `tstzrange(to_timestamp(${add(start / 1000)}), to_timestamp(${add(end / 1000)}))`;
    where.push(`NOT EXISTS (SELECT 1 FROM bookings b WHERE b.listing_id = l.id AND b.status = ANY(${add(holdingStatuses)})
      AND tstzrange(b.starts_at, b.ends_at) && ${range})`);
    where.push(`NOT EXISTS (SELECT 1 FROM listing_blocks lb WHERE lb.listing_id = l.id AND tstzrange(lb.starts_at, lb.ends_at) && ${range})`);
  }
  const order = {
    price_low: `${dayPrice} ASC, l.created_at DESC`,
    price_high: `${dayPrice} DESC, l.created_at DESC`,
    newest: 'l.created_at DESC',
    rating: 'avg_rating DESC NULLS LAST, review_count DESC, l.created_at DESC'
  }[q.sort] || (tsquery ? `rank DESC, l.created_at DESC` : 'l.created_at DESC');
  const page = Math.max(1, Math.min(50, Number.parseInt(q.page, 10) || 1));
  const { rows } = await query(
    `SELECT ${cardColumns}, ${rank} AS rank, count(*) OVER () AS total
     FROM listings l JOIN profiles p ON p.user_id = l.owner_id
     WHERE ${where.join(' AND ')}
     ORDER BY ${order} LIMIT 20 OFFSET ${(page - 1) * 20}`,
    params
  );
  return c.json({ listings: await Promise.all(rows.map(toCard)), total: rows[0]?.total || 0, page, pageSize: 20 });
});

// ---------- public: listing page ----------
listings.get('/listings/:id', async (c) => {
  const id = uuidParam(c.req.param('id'));
  const viewer = await currentUser(c).catch(() => null);
  const { rows: [row] } = await query(
    `SELECT l.id, l.owner_id, l.title, l.category, l.description, l.brand_model, l.condition, l.included, l.city, l.area,
       l.hourly_rate, l.daily_rate, l.weekly_rate, l.min_hours, l.max_hours, l.deposit, l.replacement_value,
       l.pickup_available, l.delivery_available, l.delivery_fee, l.delivery_note, l.instant_book, l.cancellation_policy,
       l.rules, l.protection_plan, l.protection_payer, l.status, l.created_at,
       p.full_name, p.city AS owner_city, p.verification_status, p.created_at AS member_since, p.suspended
     FROM listings l JOIN profiles p ON p.user_id = l.owner_id WHERE l.id = $1`, [id]
  );
  const isOwner = viewer && row && viewer.user_id === row.owner_id;
  if (!row || ((row.status !== 'active' || row.suspended) && !isOwner && !viewer?.is_admin)) throw notFound('Listing not found.');

  const [photos, owner, reviews, busy] = await Promise.all([
    query('SELECT id, object_key FROM listing_photos WHERE listing_id = $1 ORDER BY position, created_at', [id]),
    query(`SELECT
        (SELECT round(avg(rv.rating)::numeric, 1)::float FROM reviews rv WHERE rv.subject_id = $1 AND rv.direction = 'renter_to_owner' AND ${revealedReview}) AS avg_rating,
        (SELECT count(*)::int FROM reviews rv WHERE rv.subject_id = $1 AND rv.direction = 'renter_to_owner' AND ${revealedReview}) AS review_count,
        (SELECT count(*)::int FROM bookings WHERE owner_id = $1 AND status = 'completed') AS completed`,
      [row.owner_id]),
    query(`SELECT rv.rating, rv.body, rv.created_at, a.full_name FROM reviews rv JOIN profiles a ON a.user_id = rv.author_id
      WHERE rv.listing_id = $1 AND rv.direction = 'renter_to_owner' AND ${revealedReview}
      ORDER BY rv.created_at DESC LIMIT 20`, [id]),
    query(`SELECT starts_at, ends_at FROM bookings WHERE listing_id = $1 AND status = ANY($2) AND ends_at > now()
      UNION ALL SELECT starts_at, ends_at FROM listing_blocks WHERE listing_id = $1 AND ends_at > now()
      ORDER BY 1 LIMIT 100`, [id, holdingStatuses])
  ]);
  const settings = await getSettings();
  const ownerStats = owner.rows[0];
  return c.json({
    listing: {
      id: row.id, title: row.title, category: row.category, description: row.description, brandModel: row.brand_model,
      condition: row.condition, conditionLabel: conditions[row.condition], included: row.included, city: row.city, area: row.area,
      hourlyRate: row.hourly_rate, dailyRate: row.daily_rate, weeklyRate: row.weekly_rate, minHours: row.min_hours,
      maxHours: row.max_hours, deposit: row.deposit, replacementValue: row.replacement_value,
      pickupAvailable: row.pickup_available, deliveryAvailable: row.delivery_available, deliveryFee: row.delivery_fee,
      deliveryNote: row.delivery_note, instantBook: row.instant_book, cancellationPolicy: row.cancellation_policy,
      rules: row.rules, status: row.status, isOwner: Boolean(isOwner),
      protection: row.protection_plan ? {
        plan: row.protection_plan, payer: row.protection_payer, terms: settings.protection_plans[row.protection_plan]
      } : null,
      photos: await Promise.all(photos.rows.map(async (photo) => ({ id: photo.id, url: await signedUrl(uploads, photo.object_key) }))),
      owner: {
        id: row.owner_id, name: row.full_name, city: row.owner_city, verified: row.verification_status === 'verified',
        memberSince: row.member_since.getTime(), completedRentals: ownerStats.completed,
        rating: ownerStats.review_count ? { average: ownerStats.avg_rating, count: ownerStats.review_count } : null
      },
      reviews: reviews.rows.map((review) => ({
        rating: review.rating, body: review.body, author: review.full_name.split(' ')[0], createdAt: review.created_at.getTime()
      })),
      busy: busy.rows.map((range) => ({ start: range.starts_at.getTime(), end: range.ends_at.getTime() }))
    }
  });
});

// ---------- public: price quote ----------
listings.post('/quote', async (c) => {
  const body = await readJson(c);
  const id = uuidParam(body.listingId);
  const { rows: [row] } = await query(
    `SELECT hourly_rate, daily_rate, weekly_rate, min_hours, max_hours, deposit, delivery_available, delivery_fee,
       protection_plan, protection_payer FROM listings WHERE id = $1 AND status = 'active'`, [id]);
  if (!row) throw notFound('Listing not found.');
  try {
    return c.json({ quote: quoteBooking(pricingShape(row), bookingWindow(body), await getSettings(), { delivery: body.delivery === true }) });
  } catch (error) {
    throw badRequest(error.message);
  }
});

// ---------- owner: my listings ----------
listings.get('/my/listings', async (c) => {
  const user = await requireUser(c);
  const { rows } = await query(
    `SELECT ${cardColumns},
       (SELECT count(*)::int FROM bookings b WHERE b.listing_id = l.id AND b.status = 'requested') AS pending_requests
     FROM listings l JOIN profiles p ON p.user_id = l.owner_id
     WHERE l.owner_id = $1 AND l.status <> 'archived' ORDER BY l.created_at DESC LIMIT 100`, [user.user_id]);
  return c.json({ listings: await Promise.all(rows.map(async (row) => ({ ...(await toCard(row)), pendingRequests: row.pending_requests }))) });
});

async function ownedListing(db, id, user, lock = false) {
  const { rows: [row] } = await db.query(`SELECT * FROM listings WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [uuidParam(id)]);
  if (!row) throw notFound('Listing not found.');
  if (row.owner_id !== user.user_id) throw forbidden('This is not your listing.');
  return row;
}

listings.get('/my/listings/:id', async (c) => {
  const user = await requireUser(c);
  const row = await ownedListing({ query }, c.req.param('id'), user);
  const [photos, blocks] = await Promise.all([
    query('SELECT id, object_key FROM listing_photos WHERE listing_id = $1 ORDER BY position, created_at', [row.id]),
    query('SELECT id, starts_at, ends_at, note FROM listing_blocks WHERE listing_id = $1 AND ends_at > now() ORDER BY starts_at', [row.id])
  ]);
  return c.json({
    listing: {
      id: row.id, title: row.title, category: row.category, description: row.description, brandModel: row.brand_model,
      condition: row.condition, included: row.included, tags: row.tags, city: row.city, area: row.area,
      pickupAddress: row.pickup_address, hourlyRate: row.hourly_rate, dailyRate: row.daily_rate, weeklyRate: row.weekly_rate,
      minHours: row.min_hours, maxHours: row.max_hours, deposit: row.deposit, replacementValue: row.replacement_value,
      pickupAvailable: row.pickup_available, deliveryAvailable: row.delivery_available, deliveryFee: row.delivery_fee,
      deliveryNote: row.delivery_note, instantBook: row.instant_book, cancellationPolicy: row.cancellation_policy,
      rules: row.rules, protectionPlan: row.protection_plan, protectionPayer: row.protection_payer,
      status: row.status, statusReason: row.status_reason,
      photos: await Promise.all(photos.rows.map(async (photo) => ({ id: photo.id, url: await signedUrl(uploads, photo.object_key) }))),
      blocks: blocks.rows.map((block) => ({ id: block.id, start: block.starts_at.getTime(), end: block.ends_at.getTime(), note: block.note }))
    }
  });
});

function listingInput(body) {
  const rate = (value, name) => integer(value, { name, min: 100, max: MAX_RATE, optional: true });
  const city = oneOf(body.city, cityNames, 'city');
  const input = {
    title: text(body.title, { name: 'Title', min: 3, max: 120 }),
    category: oneOf(body.category, categoryNames, 'category'),
    description: text(body.description, { name: 'Description', min: 20, max: 4000 }),
    brand_model: text(body.brandModel, { name: 'Brand and model', max: 120 }),
    condition: oneOf(body.condition, Object.keys(conditions), 'condition'),
    included: (Array.isArray(body.included) ? body.included : [])
      .map((item) => text(item, { name: 'Included item', max: 80 })).filter(Boolean).slice(0, 20),
    tags: text(body.tags, { name: 'Tags', max: 300 }),
    city,
    area: oneOf(body.area, cities[city], 'area'),
    pickup_address: text(body.pickupAddress, { name: 'Pickup address', max: 300 }),
    hourly_rate: rate(body.hourlyRate, 'Hourly rate'),
    daily_rate: rate(body.dailyRate, 'Daily rate'),
    weekly_rate: rate(body.weeklyRate, 'Weekly rate'),
    min_hours: integer(body.minHours ?? 1, { name: 'Minimum rental (hours)', min: 1, max: 24 * 60 }),
    max_hours: integer(body.maxHours, { name: 'Maximum rental (hours)', min: 1, max: 24 * 90, optional: true }),
    deposit: integer(body.deposit ?? 0, { name: 'Security deposit', min: 0, max: MAX_RATE }),
    replacement_value: integer(body.replacementValue, { name: 'Replacement value', min: 100_00, max: MAX_RATE }),
    pickup_available: body.pickupAvailable !== false,
    delivery_available: body.deliveryAvailable === true,
    delivery_fee: integer(body.deliveryFee ?? 0, { name: 'Delivery fee', min: 0, max: 1_000_000_00 }),
    delivery_note: text(body.deliveryNote, { name: 'Delivery note', max: 300 }),
    instant_book: body.instantBook === true,
    cancellation_policy: oneOf(body.cancellationPolicy || 'moderate', ['flexible', 'moderate', 'strict'], 'cancellation policy'),
    rules: text(body.rules, { name: 'Rules', max: 2000 }),
    protection_plan: body.protectionPlan ? oneOf(body.protectionPlan, ['basic', 'standard', 'premium'], 'protection plan') : null,
    protection_payer: null
  };
  if (!input.hourly_rate && !input.daily_rate && !input.weekly_rate) throw badRequest('Set at least one rate: hourly, daily, or weekly.');
  if (input.max_hours && input.max_hours < input.min_hours) throw badRequest('The maximum rental must be longer than the minimum.');
  if (!input.pickup_available && !input.delivery_available) throw badRequest('Offer pickup, delivery, or both.');
  if (input.protection_plan) input.protection_payer = oneOf(body.protectionPayer, ['owner', 'renter'], 'protection payer');
  if (!input.delivery_available) input.delivery_fee = 0;
  return input;
}

listings.post('/listings', async (c) => {
  const user = await requireUser(c);
  rateLimit(`listing:${user.user_id}`, 20, 3_600_000);
  const input = listingInput(await readJson(c));
  const columns = Object.keys(input);
  const { rows: [row] } = await query(
    `INSERT INTO listings (owner_id, status, ${columns.join(', ')})
     VALUES ($1, 'draft', ${columns.map((_, index) => `$${index + 2}`).join(', ')}) RETURNING id`,
    [user.user_id, ...columns.map((column) => input[column])]
  );
  return c.json({ id: row.id }, 201);
});

listings.put('/listings/:id', async (c) => {
  const user = await requireUser(c);
  const input = listingInput(await readJson(c));
  await transaction(async (client) => {
    const row = await ownedListing(client, c.req.param('id'), user, true);
    if (row.status === 'rejected') throw forbidden('This listing was rejected by Lendly. Contact support.');
    const columns = Object.keys(input);
    await client.query(
      `UPDATE listings SET ${columns.map((column, index) => `${column} = $${index + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
      [row.id, ...columns.map((column) => input[column])]
    );
  });
  return c.json({ ok: true });
});

listings.post('/listings/:id/photos', async (c) => {
  const user = await requireUser(c);
  rateLimit(`upload:${user.user_id}`, 60, 3_600_000);
  const row = await ownedListing({ query }, c.req.param('id'), user);
  const form = await readForm(c, 8 * 1024 * 1024);
  const files = await uploadedFiles(form, 'photos', { min: 1, max: MAX_PHOTOS, maxBytes: 1024 * 1024 });
  const { rows: [{ count }] } = await query('SELECT count(*)::int AS count FROM listing_photos WHERE listing_id = $1', [row.id]);
  if (count + files.length > MAX_PHOTOS) throw badRequest(`A listing can have at most ${MAX_PHOTOS} photos.`);
  const keys = [];
  try {
    for (const file of files) {
      const key = objectKey(`listings/${row.id}`, file.extension);
      await uploads.upload(key, file.bytes, { contentType: file.contentType });
      keys.push(key);
    }
    await transaction(async (client) => {
      for (const [index, key] of keys.entries()) {
        await client.query('INSERT INTO listing_photos (listing_id, object_key, position) VALUES ($1, $2, $3)', [row.id, key, count + index]);
      }
    });
  } catch (error) {
    await Promise.all(keys.map((key) => uploads.delete(key).catch(() => {})));
    throw error;
  }
  return c.json({ added: keys.length }, 201);
});

listings.delete('/listings/:id/photos/:photoId', async (c) => {
  const user = await requireUser(c);
  const row = await ownedListing({ query }, c.req.param('id'), user);
  const { rows: [photo] } = await query('DELETE FROM listing_photos WHERE id = $1 AND listing_id = $2 RETURNING object_key',
    [uuidParam(c.req.param('photoId')), row.id]);
  if (!photo) throw notFound('Photo not found.');
  await uploads.delete(photo.object_key).catch(() => {});
  return c.json({ ok: true });
});

listings.put('/listings/:id/photos/order', async (c) => {
  const user = await requireUser(c);
  const row = await ownedListing({ query }, c.req.param('id'), user);
  const { ids } = await readJson(c);
  if (!Array.isArray(ids) || ids.length > MAX_PHOTOS) throw badRequest('Send the photo ids in order.');
  await transaction(async (client) => {
    for (const [index, id] of ids.entries()) {
      await client.query('UPDATE listing_photos SET position = $1 WHERE id = $2 AND listing_id = $3', [index, uuidParam(id), row.id]);
    }
  });
  return c.json({ ok: true });
});

listings.post('/listings/:id/status', async (c) => {
  const user = await requireUser(c);
  const { status } = await readJson(c);
  oneOf(status, ['active', 'paused', 'archived'], 'status');
  await transaction(async (client) => {
    const row = await ownedListing(client, c.req.param('id'), user, true);
    if (row.status === 'rejected') throw forbidden('This listing was rejected by Lendly. Contact support.');
    if (status === 'active') {
      if (user.verification_status !== 'verified') throw forbidden('Verify your CNIC before you publish. Go to Profile → Verification.');
      const { rows: [{ count }] } = await client.query('SELECT count(*)::int AS count FROM listing_photos WHERE listing_id = $1', [row.id]);
      if (!count) throw badRequest('Add at least one photo before you publish.');
    }
    if (status === 'archived') {
      const { rows: [{ count }] } = await client.query(
        `SELECT count(*)::int AS count FROM bookings WHERE listing_id = $1 AND status IN ('accepted', 'payment_pending', 'confirmed', 'active', 'returned', 'in_dispute')`,
        [row.id]);
      if (count) throw conflict('This listing has bookings in progress. Pause it instead.');
    }
    await client.query('UPDATE listings SET status = $2, status_reason = NULL, updated_at = now() WHERE id = $1', [row.id, status]);
  });
  return c.json({ ok: true });
});

listings.post('/listings/:id/blocks', async (c) => {
  const user = await requireUser(c);
  const body = await readJson(c);
  const start = parseKarachi(body.start);
  const end = parseKarachi(body.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw badRequest('Choose a valid blocked period.');
  await transaction(async (client) => {
    const row = await ownedListing(client, c.req.param('id'), user, true);
    const { rows: [{ count }] } = await client.query(
      `SELECT count(*)::int AS count FROM bookings WHERE listing_id = $1 AND status = ANY($2)
       AND tstzrange(starts_at, ends_at) && tstzrange(to_timestamp($3), to_timestamp($4))`,
      [row.id, holdingStatuses, start / 1000, end / 1000]);
    if (count) throw conflict('You have a booking during that time.');
    try {
      await client.query('INSERT INTO listing_blocks (listing_id, starts_at, ends_at, note) VALUES ($1, to_timestamp($2), to_timestamp($3), $4)',
        [row.id, start / 1000, end / 1000, text(body.note, { name: 'Note', max: 200 })]);
    } catch (error) {
      if (error.code === '23P01') throw conflict('That period overlaps another blocked period.');
      throw error;
    }
  });
  return c.json({ ok: true }, 201);
});

listings.delete('/listings/:id/blocks/:blockId', async (c) => {
  const user = await requireUser(c);
  const row = await ownedListing({ query }, c.req.param('id'), user);
  await query('DELETE FROM listing_blocks WHERE id = $1 AND listing_id = $2', [uuidParam(c.req.param('blockId')), row.id]);
  return c.json({ ok: true });
});

listings.post('/reports', async (c) => {
  const user = await requireUser(c);
  rateLimit(`report:${user.user_id}`, 10, 3_600_000);
  const body = await readJson(c);
  const listingId = body.listingId ? uuidParam(body.listingId) : null;
  const userId = body.userId ? uuidParam(body.userId) : null;
  if (!listingId && !userId) throw badRequest('Choose what to report.');
  await query('INSERT INTO reports (reporter_id, listing_id, reported_user_id, reason) VALUES ($1, $2, $3, $4)',
    [user.user_id, listingId, userId, text(body.reason, { name: 'Reason', min: 5, max: 1000 })]);
  return c.json({ ok: true }, 201);
});
