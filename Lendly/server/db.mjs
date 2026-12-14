import pg from 'pg';
import { attachDatabasePool } from '@neon/functions';
import { env } from './env.mjs';

// bigint (int8) columns hold paisa amounts well below 2^53, so parse them as numbers.
pg.types.setTypeParser(20, (value) => Number(value));

// One pool per process/isolate on the pooled URL. Small max: each Function isolate has its own pool.
export const pool = new pg.Pool({ connectionString: env.postgres.databaseUrl, max: 5, idleTimeoutMillis: 30_000 });
attachDatabasePool(pool);

export const query = (text, params) => pool.query(text, params);

/** Run `work(client)` in one transaction. */
export async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
