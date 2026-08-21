import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { config } from '../config.js';
import * as schema from './schema.js';

/**
 * Singleton pg connection pool.
 * max: 10 is a safe default for a single-instance service.
 * Adjust via DATABASE_POOL_MAX env var in a later step if needed.
 */
const pool = new Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

// Surface connection errors immediately rather than on first query
pool.on('error', (err) => {
  console.error('Unexpected pg pool error:', err);
});

/**
 * Drizzle client — import this throughout the app.
 * Schema is attached for type-safe query builders.
 */
export const db = drizzle(pool, { schema });

export { pool };
