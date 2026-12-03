import type { FastifyInstance } from 'fastify';
import { listProducts } from '../../modules/catalog/catalog.service.js';
import type { AppDeps } from '../app.js';

export function registerCatalogRoutes(app: FastifyInstance, { db }: AppDeps) {
  app.get('/products', async () => ({ products: await listProducts(db) }));
}
