/**
 * Standalone migration runner.
 * Run via: npm run db:migrate
 *
 * This script applies all pending SQL migrations from the ./migrations directory
 * using drizzle-orm's migrate() helper (which tracks applied migrations in the
 * drizzle.__drizzle_migrations table).
 */

import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, pool } from './index.js';

async function runMigrations() {
  console.log('🔄  Running database migrations…');

  try {
    await migrate(db, { migrationsFolder: './migrations' });
    console.log('✅  Migrations applied successfully.');
  } catch (err) {
    console.error('❌  Migration failed:', err);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

runMigrations();
