import { randomUUID } from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const badRequest = (message) => new HttpError(400, message);
export const forbidden = (message = 'You do not have access to this.') => new HttpError(403, message);
export const notFound = (message = 'Not found.') => new HttpError(404, message);
export const conflict = (message) => new HttpError(409, message);

function checkLength(c, limit) {
  const length = Number(c.req.header('content-length'));
  if (Number.isFinite(length) && length > limit) throw new HttpError(413, 'The request is too large.');
}

export async function readJson(c, limit = 64 * 1024) {
  checkLength(c, limit);
  try {
    const body = await c.req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body;
  } catch {
    throw badRequest('Send the request as a JSON object.');
  }
}

export async function readForm(c, limit) {
  checkLength(c, limit);
  try {
    return await c.req.formData();
  } catch {
    throw badRequest('Send the request as multipart form data.');
  }
}

// ---------- field validation ----------
export function text(value, { name, min = 0, max = 1000, required = min > 0 } = {}) {
  const result = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  if (required && !result) throw badRequest(`${name} is required.`);
  if (result.length < min) throw badRequest(`${name} must be at least ${min} characters.`);
  if (result.length > max) throw badRequest(`${name} must be at most ${max} characters.`);
  return result;
}

export function integer(value, { name, min = 0, max = Number.MAX_SAFE_INTEGER, optional = false } = {}) {
  if (optional && (value === null || value === undefined || value === '')) return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw badRequest(`${name} must be a whole number between ${min} and ${max}.`);
  }
  return number;
}

export function oneOf(value, allowed, name) {
  if (!allowed.includes(value)) throw badRequest(`Choose a valid ${name}.`);
  return value;
}

export const isUuid = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function uuidParam(value) {
  if (!isUuid(value)) throw notFound();
  return value;
}

// ---------- uploads ----------
const imageTypes = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };
const documentTypes = { ...imageTypes, 'application/pdf': 'pdf' };

/** Validated files from a multipart field. Returns [{ file, extension, bytes }]. */
export async function uploadedFiles(form, field, { max = 1, min = 0, maxBytes = 2 * 1024 * 1024, documents = false, name = 'photo' } = {}) {
  const types = documents ? documentTypes : imageTypes;
  const files = form.getAll(field).filter((item) => typeof item !== 'string' && item.size > 0);
  if (files.length < min) throw badRequest(`Add at least ${min} ${name}${min === 1 ? '' : 's'}.`);
  if (files.length > max) throw badRequest(`Add at most ${max} ${name}${max === 1 ? '' : 's'}.`);
  return Promise.all(files.map(async (file) => {
    const extension = types[file.type];
    if (!extension) throw badRequest(`Each ${name} must be ${documents ? 'a JPG, PNG, WebP, or PDF file' : 'a JPG, PNG, or WebP image'}.`);
    if (file.size > maxBytes) throw new HttpError(413, `Each ${name} must be smaller than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    return { file, extension, contentType: file.type, bytes: new Uint8Array(await file.arrayBuffer()) };
  }));
}

export const objectKey = (prefix, extension) => `${prefix}/${randomUUID()}.${extension}`;

// ---------- rate limiting (per isolate; per user, never per X-Forwarded-For) ----------
const buckets = new Map();
export function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.reset <= now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    const error = new HttpError(429, 'Too many requests. Please wait a moment and try again.');
    error.retryAfter = Math.ceil((bucket.reset - now) / 1000);
    throw error;
  }
}

export function bookingCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `LND-${[...bytes].map((byte) => alphabet[byte % alphabet.length]).join('')}`;
}
