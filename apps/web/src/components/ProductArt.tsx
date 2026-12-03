import type { Category } from '../api/types';

// Simple line drawings instead of stock photos. Keyed by product id, falls back to the category.
const art: Record<string, string> = {
  desk: 'M10 30h60M14 30v26M66 30v26M44 30v16h22',
  chair: 'M28 14h24v22H28zM24 36h32M28 36l-4 24M52 36l4 24M40 36v14',
  sofa: 'M16 28h48v12H16zM10 34h6v16h48V34h6v20H10zM16 54v6M64 54v6',
  shelf: 'M22 10h36v50H22zM22 22h36M22 34h36M22 46h36M28 14v8M34 26v8M30 38v8',
  headphones: 'M18 44a22 22 0 0 1 44 0M14 42h8v16h-8zM58 42h8v16h-8z',
  monitor: 'M10 14h60v36H10zM34 50v8M26 60h28',
  keyboard: 'M8 26h64v26H8zM16 33h4M26 33h4M36 33h4M46 33h4M56 33h4M16 41h4M26 41h28M60 41h4',
  lamp: 'M26 14l22 6-8 14zM42 26l10 22M30 58h28M44 48v10',
  cable: 'M14 22h12v8H14zM20 30c0 20 40 0 40 20M54 50h12v8H54z',
  tv: 'M8 12h64v40H8zM30 52l-4 8M50 52l4 8',
};

const byProduct: Record<string, keyof typeof art> = {
  prod_oak_desk: 'desk',
  prod_ergo_chair: 'chair',
  prod_velvet_sofa: 'sofa',
  prod_bookshelf: 'shelf',
  prod_headphones: 'headphones',
  prod_monitor: 'monitor',
  prod_keyboard: 'keyboard',
  prod_desk_lamp: 'lamp',
  prod_usb_cable: 'cable',
  prod_smart_tv: 'tv',
};

const byCategory: Record<string, keyof typeof art> = { furniture: 'chair', electronics: 'monitor' };

export function ProductArt({ productId, category }: { productId: string; category: Category }) {
  const key = byProduct[productId] ?? byCategory[category ?? ''] ?? 'lamp';
  return (
    <div className={`art art-${category ?? 'general'}`} aria-hidden>
      <svg
        viewBox="0 0 80 70"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={art[key]} />
      </svg>
    </div>
  );
}
