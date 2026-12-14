import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { sweep } from './bookings.mjs';
import { allowedOrigins } from './env.mjs';
import { query } from './db.mjs';
import { HttpError } from './http.mjs';
import { admin } from './routes/admin.mjs';
import { bookings } from './routes/bookings.mjs';
import { listings } from './routes/listings.mjs';
import { me } from './routes/me.mjs';
import { payments } from './routes/payments.mjs';
import { uploads } from './storage.mjs';

/** The whole Lendly API as a web-standard app: runs on Neon Functions and under Node locally. */
export const app = new Hono();

app.use('/api/*', cors({
  origin: (origin) => (allowedOrigins.includes(origin) ? origin : null),
  allowHeaders: ['Authorization', 'Content-Type'],
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  maxAge: 600
}));

app.use('/api/*', async (c, next) => {
  // Time-based transitions (expiry, auto-complete) run at most once a minute per isolate.
  await sweep().catch((error) => console.error(`Sweep failed: ${error.message}`));
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
});

app.get('/api/health', async (c) => {
  const { rows: [db] } = await query('SELECT now() AS now');
  await uploads.list({ limit: 1 });
  return c.json({ ok: true, postgres: db.now, storage: 'ok' });
});

for (const routes of [me, listings, bookings, payments, admin]) app.route('/api', routes);

app.notFound((c) => c.json({ error: 'Not found.' }, 404));

app.onError((error, c) => {
  if (error instanceof HttpError) {
    if (error.retryAfter) c.header('Retry-After', String(error.retryAfter));
    return c.json({ error: error.message }, error.status);
  }
  // Log without request bodies or personal data.
  console.error(`${c.req.method} ${new URL(c.req.url).pathname} failed: ${error.stack || error.message}`);
  return c.json({ error: 'Something went wrong on our side. Please try again.' }, 500);
});
