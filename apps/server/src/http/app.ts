import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { config } from '../config.js';
import type { Database } from '../db/database.js';
import { AppError } from '../domain/errors.js';
import { registerCatalogRoutes } from './routes/catalog.routes.js';
import { registerOrderRoutes } from './routes/orders.routes.js';
import { registerSystemRoutes } from './routes/system.routes.js';

export interface AppDeps {
  db: Database;
}

export async function buildApp(deps: AppDeps, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.logLevel },
    genReqId: (req) => (req.headers['x-request-id'] as string) ?? crypto.randomUUID(),
  });

  await app.register(cors, { origin: true });

  app.setNotFoundHandler((request, reply) =>
    reply
      .status(404)
      .send({ error: { code: 'NOT_FOUND', message: `Route ${request.method} ${request.url} not found.` } }),
  );

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .status(error.httpStatus)
        .send({ error: { code: error.code, message: error.message, details: error.details } });
    }
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request.',
          details: { issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
        },
      });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: { code: 'BAD_REQUEST', message: (error as Error).message } });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply
      .status(500)
      .send({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' } });
  });

  app.get('/health/live', async () => ({ status: 'ok' }));
  app.get('/health/ready', async (_req, reply) => {
    try {
      await deps.db.selectNoFrom((eb) => eb.val(1).as('ok')).execute();
      return { status: 'ok' };
    } catch {
      return reply.status(503).send({ status: 'unavailable' });
    }
  });

  await app.register(
    async (api) => {
      registerCatalogRoutes(api, deps);
      registerOrderRoutes(api, deps);
      registerSystemRoutes(api, deps);
    },
    { prefix: '/api' },
  );

  return app;
}
