import { sql } from 'kysely';
import { createDatabase } from '../src/db/database.js';
import { migrateToLatest } from '../src/db/migrator.js';

/** Fresh schema for every test run against a real Postgres (no mocks for SQL behaviour like locks). */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://fena:fena@localhost:5432/fena_test';
  const db = createDatabase(url, 1);
  try {
    await sql`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`.execute(db);
    await migrateToLatest(db);
  } catch (error) {
    throw new Error(`Cannot prepare test database at ${url}. Is Postgres running (pnpm db:up)?\n${error}`);
  } finally {
    await db.destroy();
  }
}
