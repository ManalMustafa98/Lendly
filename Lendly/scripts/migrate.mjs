// Applies migrations/*.sql in order, once each, over the direct (unpooled) connection.
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { env } from '../server/env.mjs';

const directory = new URL('../migrations/', import.meta.url);
const client = new pg.Client({ connectionString: env.postgres.databaseUrlUnpooled });
await client.connect();

try {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const { rows } = await client.query('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((row) => row.name));
  const pending = (await readdir(directory)).filter((name) => name.endsWith('.sql') && !applied.has(name)).sort();

  for (const name of pending) {
    const sql = await readFile(new URL(name, directory), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      await client.query('COMMIT');
      console.log(`Applied ${name}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(`Migration ${name} failed: ${error.message}`);
    }
  }
  if (!pending.length) console.log('No pending migrations.');
} finally {
  await client.end();
}
