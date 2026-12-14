import { randomBytes } from 'node:crypto';
import dns from 'node:dns';
import { lookup } from 'node:dns/promises';
import { parseEnv } from '@neon/env';
import config from '../neon.ts';

// Typed, validated Neon env: DATABASE_URL*, NEON_AUTH_*, AWS_* (object storage).
// Locally `npm start` loads .env.local; on Neon Functions these are injected.
export const env = parseEnv(config);
export const buckets = { uploads: 'uploads', kyc: 'kyc' };
export const paymentsMode = process.env.PAYMENTS_MODE || 'sandbox';
// Signs test-gateway events. Without a configured secret each process makes its own random one, so a
// published default can never be used to forge a "payment succeeded" webhook.
export const mockGatewaySecret = process.env.MOCK_GATEWAY_SECRET || randomBytes(32).toString('hex');
export const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map((origin) => origin.trim()).filter(Boolean);

/**
 * Some networks fail DNS lookups of hosts they have not cached yet (ENOTFOUND), at random.
 * Local scripts and the local server call this at startup: it retries failed lookups for every
 * new connection in this process, and resolves the Neon hosts once up front.
 * The deployed Neon Function does not call it.
 */
export async function warmDns() {
  if (!dns.lookup.retrying) {
    const original = dns.lookup;
    const retrying = function lookupWithRetry(hostname, options, callback) {
      if (typeof options === 'function') [callback, options] = [options, {}];
      let attempt = 0;
      const tryOnce = () => original.call(dns, hostname, options, (error, ...result) => {
        if (error?.code === 'ENOTFOUND' && attempt++ < 4) return setTimeout(tryOnce, 300 * attempt);
        callback(error, ...result);
      });
      tryOnce();
    };
    retrying.retrying = true;
    dns.lookup = retrying;
  }
  const hosts = [env.postgres.databaseUrl, env.postgres.databaseUrlUnpooled, env.auth.baseUrl, env.storage.endpoint]
    .map((url) => new URL(url.replace(/^postgres(ql)?:/, 'http:')).hostname);
  await Promise.all([...new Set(hosts)].map(async (host) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await lookup(host);
        return;
      } catch (error) {
        if (attempt >= 6) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      }
    }
  }));
}
