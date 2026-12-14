// Local server: the same API the Neon Function runs, plus the built frontend from dist/.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { app } from './server/app.mjs';
import { pool } from './server/db.mjs';
import { warmDns } from './server/env.mjs';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT) || 8080;

const site = new (await import('hono')).Hono();
site.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
});
site.route('/', app);
site.use('/*', serveStatic({ root: './dist' }));
site.get('*', serveStatic({ path: './dist/index.html' }));

console.log('Lendly server starting');
await warmDns().catch((error) => console.warn(`DNS warm-up failed: ${error.message}`));
const server = serve({ fetch: site.fetch, hostname: host, port }, () => {
  console.log(`Lendly server ready at http://${host}:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close();
    pool.end().finally(() => process.exit(0));
  });
}
