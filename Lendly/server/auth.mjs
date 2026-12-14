import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from './env.mjs';
import { query } from './db.mjs';
import { forbidden, HttpError } from './http.mjs';

// Neon Auth issues short-lived JWTs; the browser sends them as `Authorization: Bearer`.
const jwks = createRemoteJWKSet(new URL(env.auth.jwksUrl));
const issuer = new URL(env.auth.baseUrl).origin;

const profileColumns = `user_id, email, full_name, phone, city, bio, is_admin, suspended, verification_status,
  cnic_last4, payout_method, payout_account_title, payout_bank_name, payout_account, created_at`;

async function verifiedClaims(c) {
  const header = c.req.header('authorization') || '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  try {
    const { payload } = await jwtVerify(header.slice(7), jwks, { issuer });
    if (!payload.sub) return null;
    return payload;
  } catch {
    throw new HttpError(401, 'Your session has expired. Please sign in again.');
  }
}

/** The signed-in user's profile, created on first use from the verified token. Null when signed out. */
export async function currentUser(c) {
  if (c.get('userLoaded')) return c.get('user');
  const claims = await verifiedClaims(c);
  let user = null;
  if (claims) {
    const name = String(claims.name || claims.email || 'Lendly user').slice(0, 120) || 'Lendly user';
    const { rows: [existing] } = await query(`SELECT ${profileColumns} FROM profiles WHERE user_id = $1`, [claims.sub]);
    user = existing || (await query(
      `INSERT INTO profiles (user_id, email, full_name) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email
       RETURNING ${profileColumns}`,
      [claims.sub, String(claims.email || '').toLowerCase(), name]
    )).rows[0];
  }
  c.set('user', user);
  c.set('userLoaded', true);
  return user;
}

export async function requireUser(c) {
  const user = await currentUser(c);
  if (!user) throw new HttpError(401, 'Please sign in to continue.');
  if (user.suspended) throw forbidden('Your account is suspended. Contact Lendly support.');
  return user;
}

export async function requireAdmin(c) {
  const user = await requireUser(c);
  if (!user.is_admin) throw forbidden('Admins only.');
  return user;
}

export async function requireVerified(c, action = 'do this') {
  const user = await requireUser(c);
  if (user.verification_status !== 'verified') {
    throw forbidden(`Verify your CNIC before you ${action}. Go to Profile → Verification.`);
  }
  return user;
}
