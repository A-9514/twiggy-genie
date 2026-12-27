import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const DATA_DIR = path.resolve(process.cwd(), 'dataset');
const DISHES_JSON_PATH = path.join(DATA_DIR, 'dishes.json');
const DISHES_CSV_PATH = path.join(DATA_DIR, 'dishes.csv');
const RESTAURANTS_JSON_PATH = path.join(DATA_DIR, 'restaurants.json');

const TRACKED_ALLERGENS = [
  'peanut',
  'tree_nut',
  'dairy',
  'gluten',
  'soy',
  'egg',
  'shellfish',
  'fish',
  'sesame',
  'mustard',
] as const;

type TrackedAllergen = (typeof TRACKED_ALLERGENS)[number];
type AllergenPresenceStatus = 'present' | 'confirmed_absent' | 'unknown';

const NAME_ALLERGEN_PATTERNS: Array<{ allergen: TrackedAllergen; pattern: RegExp }> = [
  { allergen: 'peanut', pattern: /\b(peanut|groundnut|moongphali|chikki)\b/i },
  { allergen: 'shellfish', pattern: /\b(prawn|prawns|shrimp|crab|lobster|clam|mussel)\b/i },
  { allergen: 'fish', pattern: /\b(fish|salmon|tuna|surmai|pomfret|rohu|hilsa)\b/i },
  { allergen: 'egg', pattern: /\b(egg|anda|omelette|omelet)\b/i },
  {
    allergen: 'dairy',
    pattern:
      /\b(paneer|cheese|butter|malai|ghee|cream|curd|lassi|milk|rabri|kheer|rasmalai|custard|gulab\s+jamun|brownie)\b/i,
  },
  { allergen: 'tree_nut', pattern: /\b(almond|cashew|kaju|badam|pistachio|pista|walnut)\b/i },
  { allergen: 'soy', pattern: /\b(soy|soya|tofu|edamame)\b/i },
];

const JAIN_ROOT_RISK_PATTERN =
  /\b(onion|garlic|potato|aloo|pyaz|lasun|ginger|carrot|radish|beet|pav\s+bhaji|samosa|chaat|vada\s+pav|paneer\s+butter\s+masala)\b/i;

const enrichedDishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
  ingredients: z.array(z.string()).nullable(),
  ingredients_verified: z.boolean(),
  jain_compliant: z.boolean().nullable(),
  preparation_notes: z.string().min(1),
  preparation_verified: z.boolean(),
  allergen_status: z.object({
    peanut: z.enum(['present', 'confirmed_absent', 'unknown']),
    tree_nut: z.enum(['present', 'confirmed_absent', 'unknown']),
    dairy: z.enum(['present', 'confirmed_absent', 'unknown']),
    gluten: z.enum(['present', 'confirmed_absent', 'unknown']),
    soy: z.enum(['present', 'confirmed_absent', 'unknown']),
    egg: z.enum(['present', 'confirmed_absent', 'unknown']),
    shellfish: z.enum(['present', 'confirmed_absent', 'unknown']),
    fish: z.enum(['present', 'confirmed_absent', 'unknown']),
    sesame: z.enum(['present', 'confirmed_absent', 'unknown']),
    mustard: z.enum(['present', 'confirmed_absent', 'unknown']),
  }),
  other_allergens: z.array(z.string()),
  allergens_verified: z.boolean(),
  allergen_source: z.enum(['declared_only', 'recipe_verified', 'unknown']),
});

function csvEscape(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function main() {
  const restaurants = JSON.parse(fs.readFileSync(RESTAURANTS_JSON_PATH, 'utf8')) as Array<{
    id: string;
  }>;
  const restaurantIds = new Set(restaurants.map((r) => r.id));

  const rawDishes = JSON.parse(fs.readFileSync(DISHES_JSON_PATH, 'utf8')) as Array<
    Record<string, unknown>
  >;

  if (rawDishes.length !== 3000) {
    throw new Error(`Expected 3000 dishes, found ${rawDishes.length}`);
  }

  const seenIds = new Set<string>();
  const stats = {
    total: 0,
    ingredients_verified_true: 0,
    ingredients_null: 0,
    jain_compliant_true: 0,
    jain_compliant_false: 0,
    jain_compliant_unverified: 0,
    fish_gap_flagged: 0,
    present_allergen_marks: 0,
    unknown_allergen_marks: 0,
    confirmed_absent_marks: 0,
    allergen_present_counts: {} as Record<string, number>,
  };

  const enriched = rawDishes.map((raw) => {
    const id = String(raw.id);
    const restaurant_id = String(raw.restaurant_id);
    const name = String(raw.name);
    const veg_type = raw.veg_type as 'veg' | 'egg' | 'nonveg';
    const jain_friendly = Boolean(raw.jain_friendly);
    const declaredAllergens = Array.isArray(raw.allergens)
      ? raw.allergens.map((a) => String(a).trim().toLowerCase()).filter(Boolean)
      : [];

    if (seenIds.has(id)) throw new Error(`Duplicate dish id: ${id}`);
    seenIds.add(id);
    if (!restaurantIds.has(restaurant_id)) {
      throw new Error(`Dish ${id} references unknown restaurant ${restaurant_id}`);
    }

    // Preserve recipe-verified data only if genuinely provided in source record; never fabricate.
    const sourceHasVerifiedIngredients =
      Array.isArray(raw.ingredients) &&
      raw.ingredients.length > 0 &&
      raw.ingredients_verified === true;
    const ingredients: string[] | null = sourceHasVerifiedIngredients
      ? (raw.ingredients as string[])
      : null;
    const ingredients_verified = sourceHasVerifiedIngredients;
    const preparation_verified = raw.preparation_verified === true && ingredients_verified;

    // Explicit Jain compliance: false if non-veg or jain_friendly=false; null (unverified) if flag true without verified ingredients.
    let jain_compliant: boolean | null;
    let preparation_notes: string;
    if (veg_type !== 'veg') {
      jain_compliant = false;
      preparation_notes = `Not vegetarian (veg_type: ${veg_type}); ineligible for Jain diet.`;
    } else if (!jain_friendly) {
      jain_compliant = false;
      preparation_notes =
        'Source catalog sets jain_friendly: false; not eligible for Jain diet without modified preparation.';
    } else if (!ingredients_verified || !ingredients) {
      jain_compliant = null;
      const risk = JAIN_ROOT_RISK_PATTERN.test(name)
        ? ` Note: "${name}" commonly uses onion, garlic, or root vegetables unless specifically prepared Jain-style.`
        : '';
      preparation_notes = `Unverified: source catalog sets jain_friendly: true, but no verified ingredient list or kitchen preparation audit is available.${risk}`;
    } else {
      // Only reached if genuine verified ingredients exist in source
      const hasProhibited = ingredients.some((ing) =>
        /\b(onion|pyaz|shallot|garlic|lasun|ginger|adrak|potato|aloo|carrot|gajar|radish|mooli|beetroot|beet|turnip|yam|sweet\s+potato|leek|spring\s+onion|chive)\b/i.test(
          ing
        )
      );
      jain_compliant = hasProhibited ? false : preparation_verified ? true : null;
      preparation_notes = hasProhibited
        ? 'Contains prohibited Jain ingredient(s) per verified ingredient list.'
        : preparation_verified
          ? 'Verified ingredient list and preparation free of onion, garlic, and root vegetables.'
          : 'Ingredient list clean, but kitchen preparation separation is unverified.';
    }

    // Build honest tri-state allergen metadata (present / confirmed_absent / unknown)
    const allergen_status = {} as Record<TrackedAllergen, AllergenPresenceStatus>;
    const other_allergens: string[] = [];

    for (const allergen of TRACKED_ALLERGENS) {
      const declared = declaredAllergens.includes(allergen);
      const nameHit = NAME_ALLERGEN_PATTERNS.some(
        (p) => p.allergen === allergen && p.pattern.test(name)
      );

      if (declared || nameHit) {
        allergen_status[allergen] = 'present';
        stats.present_allergen_marks += 1;
        stats.allergen_present_counts[allergen] =
          (stats.allergen_present_counts[allergen] || 0) + 1;

        if (!declared && allergen === 'fish') {
          other_allergens.push('fish');
          stats.fish_gap_flagged += 1;
        }
      } else if (ingredients_verified) {
        allergen_status[allergen] = 'confirmed_absent';
        stats.confirmed_absent_marks += 1;
      } else {
        // NEVER claim confirmed absence when recipe/ingredient data is missing!
        allergen_status[allergen] = 'unknown';
        stats.unknown_allergen_marks += 1;
      }
    }

    const record = {
      // Original fields preserved verbatim
      id,
      restaurant_id,
      name,
      veg_type,
      jain_friendly,
      spice_level: Number(raw.spice_level),
      allergens: declaredAllergens,
      price: Number(raw.price),
      prep_minutes: Number(raw.prep_minutes),
      rating: Number(raw.rating),
      // Additive honest verification fields
      ingredients,
      ingredients_verified,
      jain_compliant,
      preparation_notes,
      preparation_verified,
      allergen_status,
      other_allergens,
      allergens_verified: ingredients_verified,
      allergen_source: ingredients_verified ? ('recipe_verified' as const) : ('declared_only' as const),
    };

    // Validate against strict Zod schema
    const validated = enrichedDishSchema.parse(record);

    // Extra integrity invariants
    if (!validated.ingredients_verified && validated.ingredients !== null) {
      throw new Error(`Dish ${id}: unverified dish must not carry fabricated ingredients`);
    }
    if (!validated.ingredients_verified && validated.jain_compliant === true) {
      throw new Error(`Dish ${id}: cannot mark jain_compliant=true without verified ingredients`);
    }
    if (!validated.allergens_verified) {
      const hasFalseAbsence = Object.values(validated.allergen_status).includes('confirmed_absent');
      if (hasFalseAbsence) {
        throw new Error(`Dish ${id}: cannot mark confirmed_absent without verified allergens`);
      }
    }

    stats.total += 1;
    if (validated.ingredients_verified) stats.ingredients_verified_true += 1;
    else stats.ingredients_null += 1;
    if (validated.jain_compliant === true) stats.jain_compliant_true += 1;
    else if (validated.jain_compliant === false) stats.jain_compliant_false += 1;
    else stats.jain_compliant_unverified += 1;

    return validated;
  });

  // Save enriched JSON
  fs.writeFileSync(DISHES_JSON_PATH, JSON.stringify(enriched, null, 1), 'utf8');

  // Keep CSV synchronized with the enriched schema
  const csvHeaders = [
    'id',
    'restaurant_id',
    'name',
    'veg_type',
    'jain_friendly',
    'spice_level',
    'allergens',
    'price',
    'prep_minutes',
    'rating',
    'ingredients',
    'ingredients_verified',
    'jain_compliant',
    'preparation_notes',
    'preparation_verified',
    'other_allergens',
    'allergens_verified',
    'allergen_source',
    ...TRACKED_ALLERGENS.map((a) => `allergen_${a}`),
  ];
  const csvLines = [csvHeaders.join(',')];
  for (const d of enriched) {
    csvLines.push(
      [
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly,
        d.spice_level,
        d.allergens.join(';'),
        d.price,
        d.prep_minutes,
        d.rating,
        d.ingredients === null ? '' : d.ingredients.join(';'),
        d.ingredients_verified,
        d.jain_compliant === null ? '' : d.jain_compliant,
        d.preparation_notes,
        d.preparation_verified,
        d.other_allergens.join(';'),
        d.allergens_verified,
        d.allergen_source,
        ...TRACKED_ALLERGENS.map((a) => d.allergen_status[a]),
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  fs.writeFileSync(DISHES_CSV_PATH, csvLines.join('\n') + '\n', 'utf8');

  console.log('=== Dataset Enrichment & Schema Validation Passed ===');
  console.log(JSON.stringify(stats, null, 2));
}

main();
