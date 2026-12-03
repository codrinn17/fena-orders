import { readFile } from 'node:fs/promises';
import { sql } from 'kysely';
import { z } from 'zod';
import { config } from '../config.js';
import { percentToBps } from '../domain/money.js';
import { createDatabase, type Database } from './database.js';

/** Validates the seed file against the existing Customer / Product data structures from the brief. */
const category = z.enum(['furniture', 'electronics']).nullable();
const seedSchema = z.object({
  customers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      email: z.email(),
      deliveryCountry: z.enum(['GB', 'IE']),
      orderCurrency: z.enum(['GBP', 'EUR']),
      completedOrdersCount: z.number().int().min(0),
      abandonedOrdersCount: z.number().int().min(0),
      discountCoupons: z.array(
        z.object({
          code: z.string().min(1),
          expired: z.boolean(),
          discountPercentage: z.number().gt(0).max(100),
          category,
        }),
      ),
    }),
  ),
  products: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      shortDescription: z.string(),
      inStock: z.number().int(),
      allowSellingWhenOutOfStock: z.boolean(),
      category,
      priceList: z.object({
        gbpMinor: z.number().int().min(0).optional(),
        eurMinor: z.number().int().min(0).optional(),
      }),
    }),
  ),
});

export type SeedData = z.infer<typeof seedSchema>;

export async function loadSeedFile(): Promise<SeedData> {
  const raw = await readFile(new URL('./seed-data.json', import.meta.url), 'utf8');
  return seedSchema.parse(JSON.parse(raw));
}

/** Wipes all data and inserts the seed. Intended for local development and tests only. */
export async function seed(db: Database, data: SeedData): Promise<void> {
  await db.transaction().execute(async (tx) => {
    await sql`TRUNCATE customers, discount_coupons, products, orders, order_lines, payment_attempts, refunds,
      order_events, outbox_messages, emails, simulation_settings RESTART IDENTITY CASCADE`.execute(tx);

    for (const c of data.customers) {
      await tx
        .insertInto('customers')
        .values({
          id: c.id,
          name: c.name,
          email: c.email,
          delivery_country: c.deliveryCountry,
          order_currency: c.orderCurrency,
          completed_orders_count: c.completedOrdersCount,
          abandoned_orders_count: c.abandonedOrdersCount,
        })
        .execute();
      for (const coupon of c.discountCoupons) {
        await tx
          .insertInto('discount_coupons')
          .values({
            customer_id: c.id,
            code: coupon.code.toUpperCase(),
            expired: coupon.expired,
            discount_bps: percentToBps(coupon.discountPercentage),
            category: coupon.category,
            reserved_by_order_id: null,
          })
          .execute();
      }
    }

    for (const p of data.products) {
      await tx
        .insertInto('products')
        .values({
          id: p.id,
          name: p.name,
          short_description: p.shortDescription,
          in_stock: p.inStock,
          allow_selling_when_out_of_stock: p.allowSellingWhenOutOfStock,
          category: p.category,
          price_gbp_minor: p.priceList.gbpMinor ?? null,
          price_eur_minor: p.priceList.eurMinor ?? null,
        })
        .execute();
    }
  });
}

// CLI entry point: `pnpm db:seed`
if (import.meta.url === `file://${process.argv[1]}`) {
  const db = createDatabase(config.databaseUrl, 1);
  try {
    const data = await loadSeedFile();
    await seed(db, data);
    console.log(`✔ seeded ${data.customers.length} customers and ${data.products.length} products`);
  } finally {
    await db.destroy();
  }
}
