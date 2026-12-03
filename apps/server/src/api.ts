import { config } from './config.js';
import { createDatabase } from './db/database.js';
import { buildApp } from './http/app.js';

/** API process: stateless HTTP — can be scaled horizontally behind a load balancer. */
const db = createDatabase(config.databaseUrl);
const app = await buildApp({ db });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down API');
  await app.close(); // stop accepting connections, finish in-flight requests
  await db.destroy();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: config.apiPort, host: '0.0.0.0' });
