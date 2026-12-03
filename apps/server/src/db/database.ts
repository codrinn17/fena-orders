import { Kysely, PostgresDialect, type Transaction } from 'kysely';
import pg from 'pg';
import type { DB } from './types.js';

// bigint -> number (ids and order numbers stay far below 2^53)
pg.types.setTypeParser(20, (v) => Number(v));

export type Database = Kysely<DB>;
export type Tx = Transaction<DB>;
export type Executor = Kysely<DB> | Transaction<DB>;

export function createDatabase(connectionString: string, poolSize = 10): Database {
  return new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: new pg.Pool({ connectionString, max: poolSize }),
    }),
  });
}
