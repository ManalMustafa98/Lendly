import { defaultSettings } from '../shared/core.mjs';
import { query } from './db.mjs';

let cache = null;
let cachedAt = 0;

/** Platform settings (fees, protection plans, Lendly bank details), cached 60s per isolate. */
export async function getSettings({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cachedAt < 60_000) return cache;
  const { rows } = await query('SELECT key, value FROM platform_settings');
  const stored = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  cache = { ...defaultSettings, ...stored };
  cachedAt = Date.now();
  return cache;
}

export function clearSettingsCache() {
  cache = null;
}
