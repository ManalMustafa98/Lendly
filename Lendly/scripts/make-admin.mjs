// Grants (or with --revoke, removes) admin rights for an existing user.
//   npm run make-admin -- someone@example.com
// The person must have signed in to Lendly at least once so their profile exists.
import { warmDns } from '../server/env.mjs';

const email = process.argv.find((arg) => arg.includes('@'))?.toLowerCase();
const revoke = process.argv.includes('--revoke');
if (!email) {
  console.error('Usage: npm run make-admin -- <email> [--revoke]');
  process.exit(1);
}
await warmDns();
const { pool, query } = await import('../server/db.mjs');
const { rowCount } = await query('UPDATE profiles SET is_admin = $2, updated_at = now() WHERE lower(email) = $1', [email, !revoke]);
await pool.end();
if (!rowCount) {
  console.error(`No profile for ${email}. Ask them to sign in to Lendly once, then run this again.`);
  process.exit(1);
}
console.log(`${email} is ${revoke ? 'no longer' : 'now'} an admin on branch ${process.env.NEON_BRANCH || '(unknown)'}.`);
