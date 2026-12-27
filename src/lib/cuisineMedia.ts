export const CUISINE_IMAGE_POOLS: Record<string, string[]> = {
  'South Indian': [
    '/src/assets/images/food_south_indian_1798302321278.jpg',
    '/src/assets/images/food_south_indian_idli_1798366059651.jpg',
    '/src/assets/images/food_south_indian_uttapam_1798367167836.jpg',
  ],
  Biryani: [
    '/src/assets/images/food_biryani_1798302319797.jpg',
    '/src/assets/images/food_biryani_lucknowi_1798366058780.jpg',
  ],
  'North Indian': [
    '/src/assets/images/food_north_indian_1798302322442.jpg',
    '/src/assets/images/food_north_indian_thali_1798366058688.jpg',
    '/src/assets/images/food_north_indian_chole_1798367169206.jpg',
  ],
  Healthy: [
    '/src/assets/images/food_healthy_bowl_1798302324708.jpg',
    '/src/assets/images/food_healthy_salad_1798367170440.jpg',
  ],
  Chinese: [
    '/src/assets/images/food_pan_asian_1798302323181.jpg',
    '/src/assets/images/food_chinese_dimsum_1798366058684.jpg',
  ],
  'Street Food': [
    '/src/assets/images/food_street_chaat_1798302324154.jpg',
    '/src/assets/images/food_street_food_pavbhaji_1798367171128.jpg',
  ],
  Desserts: [
    '/src/assets/images/food_desserts_indian_1798366056981.jpg',
    '/src/assets/images/food_desserts_jalebi_1798367167944.jpg',
    '/src/assets/images/food_desserts_cake_1798367168412.jpg',
  ],
  Seafood: [
    '/src/assets/images/food_seafood_coastal_1798366058735.jpg',
  ],
};

// Backwards-compatible primary image per cuisine
export const CUISINE_IMAGES: Record<string, string> = Object.fromEntries(
  Object.entries(CUISINE_IMAGE_POOLS).map(([cuisine, imgs]) => [cuisine, imgs[0]])
);

function hashSeed(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function getCuisineImage(cuisine: string, restaurantId?: string): string {
  const pool = CUISINE_IMAGE_POOLS[cuisine] ?? CUISINE_IMAGE_POOLS['North Indian'];
  if (pool.length === 1 || !restaurantId) return pool[0];
  return pool[hashSeed(restaurantId) % pool.length];
}

/**
 * Assigns images across an ordered list of restaurants so restaurants sharing the same cuisine
 * always cycle evenly through all distinct photos without repeating on adjacent cards.
 */
export function assignDistinctRestaurantImages(
  restaurants: Array<{ id: string; cuisine: string }>
): Record<string, string> {
  const result: Record<string, string> = {};
  const lastUsedIndexByCuisine: Record<string, number> = {};
  const useCountByImage: Record<string, number> = {};

  for (const rest of restaurants) {
    const pool = CUISINE_IMAGE_POOLS[rest.cuisine] ?? CUISINE_IMAGE_POOLS['North Indian'];
    if (pool.length === 1) {
      result[rest.id] = pool[0];
      useCountByImage[pool[0]] = (useCountByImage[pool[0]] ?? 0) + 1;
      continue;
    }

    // Pick the least-used photo in this cuisine, breaking ties round-robin so consecutive cards always differ
    const prevIdx = lastUsedIndexByCuisine[rest.cuisine] ?? -1;
    let bestIdx = (prevIdx + 1) % pool.length;
    let bestCount = useCountByImage[pool[bestIdx]] ?? 0;

    for (let step = 1; step <= pool.length; step += 1) {
      const idx = (prevIdx + step) % pool.length;
      const count = useCountByImage[pool[idx]] ?? 0;
      if (count < bestCount) {
        bestCount = count;
        bestIdx = idx;
      }
    }

    const chosen = pool[bestIdx];
    result[rest.id] = chosen;
    lastUsedIndexByCuisine[rest.cuisine] = bestIdx;
    useCountByImage[chosen] = bestCount + 1;
  }

  return result;
}

export function getVegLabel(vegType: 'veg' | 'egg' | 'nonveg', jainFriendly: boolean): string {
  if (vegType === 'veg' && jainFriendly) return 'Jain Veg';
  if (vegType === 'veg') return 'Veg';
  if (vegType === 'egg') return 'Egg';
  return 'Non-Veg';
}

export function formatSpice(level: number): string {
  if (level <= 0) return 'Sweet / None';
  if (level === 1) return 'Mild';
  if (level === 2) return 'Medium';
  if (level === 3) return 'Spicy';
  if (level === 4) return 'Very spicy';
  return 'Fiery';
}
