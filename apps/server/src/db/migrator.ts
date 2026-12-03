import { Migrator, type Migration, type MigrationProvider } from 'kysely/migration';
import type { Database } from './database.js';
import * as m001 from './migrations/001_initial_schema.js';

/** Static provider: migrations are bundled with the code, no filesystem scanning needed. */
const provider: MigrationProvider = {
  async getMigrations(): Promise<Record<string, Migration>> {
    return { '001_initial_schema': m001 };
  },
};

export async function migrateToLatest(db: Database): Promise<void> {
  const migrator = new Migrator({ db, provider });
  const { error, results } = await migrator.migrateToLatest();
  for (const r of results ?? []) {
    if (r.status === 'Error') console.error(`migration ${r.migrationName} failed`);
  }
  if (error) throw error;
}
