import { config } from '../config.js';
import { createDatabase } from './database.js';
import { migrateToLatest } from './migrator.js';

const db = createDatabase(config.databaseUrl, 1);
try {
  await migrateToLatest(db);
  console.log('✔ database migrated');
} finally {
  await db.destroy();
}
