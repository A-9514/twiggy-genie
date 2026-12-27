import fs from 'node:fs';
import path from 'node:path';
import type { Dish, EvalIntent, Restaurant, SanitizedRestaurant } from './types.ts';
import { sanitizeRestaurant } from './guardrails.ts';

export const CITY_DEFAULT_COORDS: Record<string, { lat: number; lng: number; address: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, address: '12th Main, Indiranagar, Bengaluru 560038' },
  Mumbai: { lat: 19.076, lng: 72.8777, address: 'Linking Road, Bandra West, Mumbai 400050' },
  Delhi: { lat: 28.6139, lng: 77.209, address: 'Inner Circle, Connaught Place, New Delhi 110001' },
  Hyderabad: { lat: 17.385, lng: 78.4867, address: 'Road No 36, Jubilee Hills, Hyderabad 500033' },
  Chennai: { lat: 13.0827, lng: 80.2707, address: 'Khader Nawaz Khan Rd, Nungambakkam, Chennai 600006' },
  Pune: { lat: 18.5204, lng: 73.8567, address: 'Lane 6, Koregaon Park, Pune 411001' },
};

const DATA_DIR = path.resolve(process.cwd(), 'dataset');

function loadJsonFile<T>(filename: string): T {
  const safeName = path.basename(filename);
  const fullPath = path.join(DATA_DIR, safeName);
  const resolved = path.resolve(fullPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid dataset path');
  }
  return JSON.parse(fs.readFileSync(resolved, 'utf8')) as T;
}

export const RAW_RESTAURANTS: Restaurant[] = loadJsonFile<Restaurant[]>('restaurants.json');
export const DISHES: Dish[] = loadJsonFile<Dish[]>('dishes.json');
export const EVAL_INTENTS: EvalIntent[] = loadJsonFile<EvalIntent[]>('intents.json');

export const RESTAURANTS: SanitizedRestaurant[] = RAW_RESTAURANTS.map(sanitizeRestaurant);

export const RESTAURANT_BY_ID = new Map<string, SanitizedRestaurant>(
  RESTAURANTS.map((r) => [r.id.toUpperCase(), r])
);

export const DISH_BY_ID = new Map<string, Dish>(
  DISHES.map((d) => [d.id.toUpperCase(), d])
);

export const DISHES_BY_RESTAURANT = new Map<string, Dish[]>();
for (const dish of DISHES) {
  const key = dish.restaurant_id.toUpperCase();
  const list = DISHES_BY_RESTAURANT.get(key) ?? [];
  list.push(dish);
  DISHES_BY_RESTAURANT.set(key, list);
}

export const ALL_CITIES = Array.from(new Set(RESTAURANTS.map((r) => r.city))).sort();
export const ALL_CUISINES = Array.from(new Set(RESTAURANTS.map((r) => r.cuisine))).sort();
export const ALL_ALLERGENS = Array.from(new Set(DISHES.flatMap((d) => d.allergens))).sort();

export function getCityCoords(city: string): { lat: number; lng: number; address: string } {
  const match = Object.keys(CITY_DEFAULT_COORDS).find(
    (c) => c.toLowerCase() === String(city || '').trim().toLowerCase()
  );
  return CITY_DEFAULT_COORDS[match || 'Bengaluru'];
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function computeDeliveryEstimate(
  restaurant: Restaurant,
  userLat: number,
  userLng: number,
  prepMinutes: number
): {
  distance_km: number;
  travel_minutes: number;
  prep_minutes: number;
  eta_minutes: number;
  delivery_fee: number;
} {
  const distanceKm = Math.max(
    0.4,
    Math.min(18, haversineDistanceKm(restaurant.lat, restaurant.lng, userLat, userLng))
  );
  // Urban courier speed ~20 km/h + 2 min pickup buffer
  const travelMinutes = Math.max(6, Math.round((distanceKm / 20) * 60 + 2));
  const safePrep = Math.max(5, Math.round(prepMinutes || 12));
  const deliveryFee = Math.round(19 + Math.min(45, distanceKm * 5));
  return {
    distance_km: Math.round(distanceKm * 10) / 10,
    travel_minutes: travelMinutes,
    prep_minutes: safePrep,
    eta_minutes: safePrep + travelMinutes,
    delivery_fee: deliveryFee,
  };
}

export function getRestaurantStats(restaurantId: string): {
  minPrice: number;
  avgPrice: number;
  avgPrep: number;
  dishCount: number;
} {
  const list = DISHES_BY_RESTAURANT.get(restaurantId.toUpperCase()) ?? [];
  if (list.length === 0) {
    return { minPrice: 0, avgPrice: 0, avgPrep: 15, dishCount: 0 };
  }
  const minPrice = Math.min(...list.map((d) => d.price));
  const avgPrice = Math.round(list.reduce((s, d) => s + d.price, 0) / list.length);
  const avgPrep = Math.round(list.reduce((s, d) => s + d.prep_minutes, 0) / list.length);
  return { minPrice, avgPrice, avgPrep, dishCount: list.length };
}

export function findRestaurantFuzzy(query: string, city?: string): SanitizedRestaurant | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;

  const exactById = RESTAURANT_BY_ID.get(q.toUpperCase());
  if (exactById) return exactById;

  const pool = city
    ? RESTAURANTS.filter((r) => r.city.toLowerCase() === city.trim().toLowerCase())
    : RESTAURANTS;

  // Exact name match
  const exact = pool.find((r) => r.name.toLowerCase() === q);
  if (exact) return exact;

  // Partial name match
  const partial = pool.find((r) => r.name.toLowerCase().includes(q));
  if (partial) return partial;

  // Number suffix match (e.g. "Spice House 7" -> R007 "Dosa Junction 7" in Bengaluru)
  const numMatch = q.match(/(\d+)\s*$/);
  if (numMatch) {
    const num = Number(numMatch[1]);
    const paddedId = `R${String(num).padStart(3, '0')}`;
    const byNumId = RESTAURANT_BY_ID.get(paddedId);
    if (byNumId) return byNumId;
  }

  return undefined;
}
