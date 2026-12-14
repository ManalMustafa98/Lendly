// Helpers shared by the seed and end-to-end scripts: sign users in through Neon Auth
// (the same HTTP API the browser uses) and call the Lendly API with their JWT.
// Neon Auth checks the Origin header. localhost is pre-approved for development; set LENDLY_ORIGIN
// to a trusted domain (e.g. the GitHub Pages site) to use these helpers against production.
const ORIGIN = process.env.LENDLY_ORIGIN || 'http://localhost:8080';

async function retry(work, attempts = 4) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      // Local DNS sometimes fails the first lookup of a host: retry network errors only.
      if (attempt >= attempts || !(error instanceof TypeError)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
  }
}

async function authPost(base, path, body) {
  const response = await retry(() => fetch(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body)
  }));
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

/** Signs a user in (creating the account on first run) and returns { id, token }. */
export async function signInOrUp(base, { email, password, name }) {
  let { response, data } = await authPost(base, '/sign-in/email', { email, password });
  if (!response.ok) {
    ({ response, data } = await authPost(base, '/sign-up/email', { email, password, name }));
    if (!response.ok) throw new Error(`Neon Auth sign-up failed for ${email}: ${response.status} ${data.message || data.code || ''}`);
  }
  const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
  const tokenResponse = await retry(() => fetch(`${base}/token`, { headers: { cookie: cookies, origin: ORIGIN } }));
  const { token } = await tokenResponse.json();
  if (!token) throw new Error(`No JWT returned for ${email}.`);
  return { id: data.user.id, token };
}

export class ApiFailure extends Error {
  constructor(status, message, path) {
    super(`${status} ${path}: ${message}`);
    this.status = status;
  }
}

/**
 * Returns api(path, { method, body, form, token }) for a Lendly API at `base`.
 * Pass `handler` (a fetch-like function, e.g. app.fetch) to call the app in-process.
 */
export function apiClient(base, handler = (request) => retry(() => fetch(request))) {
  return async function api(path, { method, body, form, token } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const request = new Request(`${base}${path}`, {
      method: method || (body !== undefined || form ? 'POST' : 'GET'),
      headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined)
    });
    const response = await handler(request);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new ApiFailure(response.status, data.error || response.statusText, path);
    return data;
  };
}

/** A multipart form with files read from disk (or given as bytes). */
export function formWith(fields, files = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, typeof value === 'string' ? value : JSON.stringify(value));
  for (const [key, list] of Object.entries(files)) {
    for (const { bytes, type, name } of list) form.append(key, new Blob([bytes], { type }), name);
  }
  return form;
}

/** Date and time in Pakistan (UTC+5) `offsetHours` from now, rounded up to the next half hour. */
export function karachiSlot(offsetHours) {
  const ms = Math.ceil((Date.now() + offsetHours * 3_600_000) / 1_800_000) * 1_800_000 + 5 * 3_600_000;
  const iso = new Date(ms).toISOString();
  return { startDate: iso.slice(0, 10), startTime: iso.slice(11, 16) };
}
