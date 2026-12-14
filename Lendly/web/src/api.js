import { createAuthClient } from '@neon/auth';

// Neon Auth (Managed Better Auth). The base URL is public: it identifies the branch's auth server.
export const authClient = createAuthClient(import.meta.env.VITE_NEON_AUTH_URL);
const apiBase = import.meta.env.VITE_API_URL || '';

let cachedToken = null;
let cachedExpiry = 0;

const jwtExpiry = (token) => {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000;
  } catch {
    return Date.now() + 5 * 60_000;
  }
};

/**
 * Short-lived JWT for the API. Neon Auth sends it with the session (the set-auth-jwt header) and
 * the client puts it in session.token; the client caches the session until just before the JWT
 * expires, then fetches a fresh one.
 */
export async function getToken({ force = false } = {}) {
  if (!force && cachedToken && Date.now() < cachedExpiry - 15_000) return cachedToken;
  const { data } = await authClient.getSession();
  const token = data?.session?.token;
  cachedToken = token || null;
  cachedExpiry = token ? jwtExpiry(token) : 0;
  return cachedToken;
}

export function forgetToken() {
  cachedToken = null;
  cachedExpiry = 0;
}

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Call the Lendly API. `body` may be a plain object (sent as JSON) or FormData. */
export async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (auth) {
    const token = await getToken().catch(() => null);
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(`${apiBase}/api${path}`, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, 'Could not reach Lendly. Check your internet connection and try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error || 'Something went wrong. Please try again.');
  return data;
}

// ---------- session ----------
export async function signIn(email, password) {
  const { error } = await authClient.signIn.email({ email, password });
  if (error) throw new Error(error.status === 401 || /invalid/i.test(error.message || '') ? 'Email or password is incorrect.' : error.message || 'Could not sign in.');
  forgetToken();
}

export async function signUp(name, email, password) {
  const { error } = await authClient.signUp.email({ name, email, password });
  if (error) throw new Error(/exist/i.test(error.message || '') ? 'An account with this email already exists. Sign in instead.' : error.message || 'Could not create your account.');
  forgetToken();
}

export async function signOut() {
  await authClient.signOut().catch(() => {});
  forgetToken();
}

export async function sessionUser() {
  const { data } = await authClient.getSession().catch(() => ({ data: null }));
  return data?.user || null;
}
