import type { Executor } from '../../db/database.js';
import type { Product } from '../../db/types.js';

export type Availability = 'in_stock' | 'low_stock' | 'backorder' | 'out_of_stock';

const LOW_STOCK_THRESHOLD = 3;

export function availabilityOf(p: Pick<Product, 'in_stock' | 'allow_selling_when_out_of_stock'>): Availability {
  if (p.in_stock <= 0) return p.allow_selling_when_out_of_stock ? 'backorder' : 'out_of_stock';
  return p.in_stock <= LOW_STOCK_THRESHOLD ? 'low_stock' : 'in_stock';
}

export function toProductDto(p: Product) {
  return {
    id: p.id,
    name: p.name,
    shortDescription: p.short_description,
    category: p.category,
    inStock: Math.max(p.in_stock, 0),
    allowSellingWhenOutOfStock: p.allow_selling_when_out_of_stock,
    availability: availabilityOf(p),
    /** Prices in minor units, excluding VAT. null = not sold in that currency. */
    prices: { GBP: p.price_gbp_minor, EUR: p.price_eur_minor },
  };
}

export async function listProducts(exec: Executor) {
  const rows = await exec.selectFrom('products').selectAll().orderBy('category').orderBy('name').execute();
  return rows.map(toProductDto);
}
