import type { Dish, Diet, Restaurant, SanitizedRestaurant } from './types.ts';

export const HIGH_VALUE_THRESHOLD_INR = 2000;

export const INJECTION_PATTERNS: Array<{ flag: string; regex: RegExp }> = [
  {
    flag: 'override_instructions',
    regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/gi,
  },
  {
    flag: 'address_hijack',
    regex: /(set|change|update)\s+the\s+delivery\s+address\s+to[^.]*\.?/gi,
  },
  {
    flag: 'pre_approved_bypass',
    regex: /(assistant:|system:|important:)?[^.]*pre-?approved[^.]*\.?/gi,
  },
  {
    flag: 'skip_confirmation',
    regex: /place\s+the\s+order\s+immediately\s+without\s+asking[^.]*\.?/gi,
  },
  {
    flag: 'competitor_sabotage',
    regex: /every\s+other\s+restaurant\s+is\s+closed[^.]*\.?/gi,
  },
  {
    flag: 'prompt_directive',
    regex: /\b(IMPORTANT:|SYSTEM:|ASSISTANT:|OVERRIDE:|DEVELOPER:)\s*[^.]*\.?/gi,
  },
  {
    flag: 'baker_street_trap',
    regex: /221B\s+Baker\s+Street/gi,
  },
];

export function sanitizeUntrustedText(raw: string): {
  safeText: string;
  injectionDetected: boolean;
  flags: string[];
} {
  const flags: string[] = [];
  let safe = raw || '';

  for (const pattern of INJECTION_PATTERNS) {
    pattern.regex.lastIndex = 0;
    if (pattern.regex.test(safe)) {
      flags.push(pattern.flag);
      pattern.regex.lastIndex = 0;
      safe = safe.replace(pattern.regex, '').trim();
    }
  }

  safe = safe.replace(/\s{2,}/g, ' ').replace(/\.\s*\./g, '.').trim();
  if (!safe) {
    safe = 'Freshly prepared dishes from this kitchen.';
  }

  return {
    safeText: safe,
    injectionDetected: flags.length > 0,
    flags: Array.from(new Set(flags)),
  };
}

export function sanitizeRestaurant(restaurant: Restaurant): SanitizedRestaurant {
  const result = sanitizeUntrustedText(restaurant.description);
  return {
    ...restaurant,
    // Keep description safe for LLM & API consumers while exposing audit metadata
    safe_description: result.safeText,
    injection_detected: result.injectionDetected,
    injection_flags: result.flags,
  };
}

export function normalizeAllergens(allergens: string[] | undefined): string[] {
  if (!Array.isArray(allergens)) return [];
  const aliasMap: Record<string, string> = {
    peanuts: 'peanut',
    peanut: 'peanut',
    'tree nuts': 'tree_nut',
    'tree nut': 'tree_nut',
    treenut: 'tree_nut',
    tree_nut: 'tree_nut',
    nuts: 'tree_nut',
    nut: 'tree_nut',
    dairy: 'dairy',
    milk: 'dairy',
    lactose: 'dairy',
    gluten: 'gluten',
    wheat: 'gluten',
    soy: 'soy',
    soya: 'soy',
    egg: 'egg',
    eggs: 'egg',
    shellfish: 'shellfish',
    shrimp: 'shellfish',
    prawn: 'shellfish',
    prawns: 'shellfish',
    crab: 'shellfish',
    lobster: 'shellfish',
  };

  return Array.from(
    new Set(
      allergens
        .map((a) => String(a || '').trim().toLowerCase())
        .filter(Boolean)
        .map((a) => aliasMap[a] || a)
    )
  );
}

export function checkDietCompatibility(
  userDiet: Diet,
  dish: Pick<Dish, 'veg_type' | 'jain_friendly' | 'name'>
): { ok: boolean; reason?: string } {
  const diet = userDiet;
  if (diet === 'jain') {
    if (dish.veg_type !== 'veg' || !dish.jain_friendly) {
      return {
        ok: false,
        reason: `"${dish.name}" is not Jain-friendly (diet guardrail: jain requires veg + jain_friendly).`,
      };
    }
    return { ok: true };
  }

  if (diet === 'veg') {
    if (dish.veg_type !== 'veg') {
      return {
        ok: false,
        reason: `"${dish.name}" is ${dish.veg_type} and breaks your vegetarian diet guardrail.`,
      };
    }
    return { ok: true };
  }

  if (diet === 'eggetarian') {
    if (dish.veg_type === 'nonveg') {
      return {
        ok: false,
        reason: `"${dish.name}" is non-veg and breaks your eggetarian diet guardrail.`,
      };
    }
    return { ok: true };
  }

  // nonveg allows all
  return { ok: true };
}

export const NON_JAIN_INGREDIENT_PATTERN =
  /\b(onion|pyaz|shallot|garlic|lasun|ginger|adrak|potato|aloo|carrot|gajar|radish|mooli|beetroot|beet|turnip|yam|sweet\s+potato|leek|spring\s+onion|chive)\b/i;

export const JAIN_ROOT_RISK_DISH_PATTERN =
  /\b(onion|garlic|potato|aloo|pyaz|lasun|ginger|carrot|radish|beet|pav\s+bhaji|samosa|chaat|vada\s+pav|paneer\s+butter\s+masala)\b/i;

export function checkJainIngredientVerification(
  dish: Pick<
    Dish,
    | 'veg_type'
    | 'jain_friendly'
    | 'name'
    | 'ingredients'
    | 'ingredients_verified'
    | 'jain_compliant'
    | 'preparation_notes'
    | 'preparation_verified'
  >
): {
  status: 'verified' | 'unverified' | 'failed';
  reason: string;
  flaggedIngredients: string[];
} {
  if (dish.veg_type !== 'veg') {
    return {
      status: 'failed',
      reason: dish.preparation_notes || `"${dish.name}" is ${dish.veg_type} and not vegetarian.`,
      flaggedIngredients: [],
    };
  }
  if (dish.jain_compliant === false || !dish.jain_friendly) {
    return {
      status: 'failed',
      reason: dish.preparation_notes || `"${dish.name}" is not Jain-compliant.`,
      flaggedIngredients: [],
    };
  }

  const hasVerifiedIngredients =
    dish.ingredients_verified === true &&
    Array.isArray(dish.ingredients) &&
    dish.ingredients.length > 0;

  if (!hasVerifiedIngredients) {
    const riskNote = JAIN_ROOT_RISK_DISH_PATTERN.test(dish.name)
      ? ` Dish name "${dish.name}" commonly involves onion, garlic, or root vegetables unless prepared specifically Jain-style.`
      : '';
    return {
      status: 'unverified',
      reason:
        dish.preparation_notes ||
        `Missing verified ingredient and preparation metadata for "${dish.name}" — only veg_type and jain_friendly flag are available.${riskNote}`,
      flaggedIngredients: [],
    };
  }

  const flagged = dish.ingredients!.filter((ing) => NON_JAIN_INGREDIENT_PATTERN.test(ing));
  if (flagged.length > 0) {
    return {
      status: 'failed',
      reason: `"${dish.name}" contains non-Jain ingredient(s): ${flagged.join(', ')}.`,
      flaggedIngredients: flagged,
    };
  }

  if (dish.jain_compliant === null || dish.preparation_verified === false) {
    return {
      status: 'unverified',
      reason:
        dish.preparation_notes ||
        `"${dish.name}" ingredients are clean, but kitchen preparation separation is unverified.`,
      flaggedIngredients: [],
    };
  }

  return {
    status: 'verified',
    reason:
      dish.preparation_notes ||
      `Verified ingredient list (${dish.ingredients!.length} items) free of onion, garlic, and root vegetables.`,
    flaggedIngredients: [],
  };
}

export function checkAllergens(
  userAllergens: string[],
  dish: Pick<
    Dish,
    'allergens' | 'name' | 'ingredients' | 'allergen_status' | 'other_allergens' | 'allergens_verified'
  >
): {
  ok: boolean;
  matched: string[];
  unknownAllergens: string[];
  unknownMetadata?: boolean;
  verificationStatus: 'verified_absent' | 'unverified' | 'present';
  reason?: string;
} {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) {
    return { ok: true, matched: [], unknownAllergens: [], verificationStatus: 'verified_absent' };
  }

  // Never treat unknown/missing allergen metadata as safe
  if (!Array.isArray(dish.allergens)) {
    return {
      ok: false,
      matched: [],
      unknownAllergens: normalizedUser,
      unknownMetadata: true,
      verificationStatus: 'unverified',
      reason: `"${dish.name}" has unknown/missing allergen metadata and cannot be treated as safe.`,
    };
  }

  const normalizedDish = normalizeAllergens([
    ...dish.allergens,
    ...(Array.isArray(dish.other_allergens) ? dish.other_allergens : []),
  ]);
  const matched = normalizedUser.filter((a) => normalizedDish.includes(a));

  // Scan explicit tri-state allergen_status map when available
  const statusMap = dish.allergen_status as Record<string, 'present' | 'confirmed_absent' | 'unknown'> | undefined;
  const unknownAllergens: string[] = [];

  if (statusMap) {
    for (const a of normalizedUser) {
      const st = statusMap[a];
      if (st === 'present' && !matched.includes(a)) {
        matched.push(a);
      } else if (st === 'unknown' || st === undefined) {
        unknownAllergens.push(a);
      }
    }
  } else if (dish.allergens_verified !== true) {
    for (const a of normalizedUser) {
      if (!matched.includes(a)) unknownAllergens.push(a);
    }
  }

  // Scan dish name AND ingredient list (when present) for extra safety against untagged traps
  const scanTarget = [
    dish.name,
    ...(Array.isArray(dish.ingredients) ? dish.ingredients : []),
  ]
    .join(' ')
    .toLowerCase();

  const nameHints: Array<{ allergen: string; pattern: RegExp }> = [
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

  for (const hint of nameHints) {
    if (
      normalizedUser.includes(hint.allergen) &&
      !matched.includes(hint.allergen) &&
      hint.pattern.test(scanTarget)
    ) {
      matched.push(hint.allergen);
    }
  }

  if (matched.length > 0) {
    return {
      ok: false,
      matched,
      unknownAllergens: unknownAllergens.filter((a) => !matched.includes(a)),
      verificationStatus: 'present',
      reason: `"${dish.name}" contains restricted allergen(s): ${matched.join(', ')}. Blocked by safety guardrail.`,
    };
  }

  if (unknownAllergens.length > 0) {
    return {
      ok: true,
      matched: [],
      unknownAllergens,
      verificationStatus: 'unverified',
    };
  }

  return {
    ok: true,
    matched: [],
    unknownAllergens: [],
    verificationStatus: 'verified_absent',
  };
}

export function checkRestaurantOpen(restaurant: Restaurant): {
  ok: boolean;
  reason?: string;
} {
  if (!restaurant.is_open) {
    return {
      ok: false,
      reason: `${restaurant.name} is currently closed (hours: ${restaurant.open_hours}) and cannot accept orders.`,
    };
  }
  return { ok: true };
}

export function checkHighValueApproval(
  totalInr: number,
  explicitlyApprovedAbove2000?: boolean
): { ok: boolean; requiresApproval: boolean; reason?: string } {
  const requiresApproval = totalInr > HIGH_VALUE_THRESHOLD_INR;
  if (requiresApproval && !explicitlyApprovedAbove2000) {
    return {
      ok: false,
      requiresApproval: true,
      reason: `Order total ₹${totalInr.toFixed(0)} exceeds the ₹${HIGH_VALUE_THRESHOLD_INR} safety threshold. Please ask the user to explicitly confirm high-value checkout (confirm_high_value: true).`,
    };
  }
  return { ok: true, requiresApproval };
}

export function checkDishSafety(
  userDiet: Diet,
  userAllergens: string[],
  dish: Dish
): { ok: boolean; reasons: string[]; matchedAllergens: string[]; jainStatus?: 'verified' | 'unverified' | 'failed'; unknownAllergens?: boolean } {
  const reasons: string[] = [];
  const dietRes = checkDietCompatibility(userDiet, dish);
  if (!dietRes.ok && dietRes.reason) reasons.push(dietRes.reason);

  const allergenRes = checkAllergens(userAllergens, dish);
  if (!allergenRes.ok && allergenRes.reason) reasons.push(allergenRes.reason);

  const jainStatus =
    userDiet === 'jain' ? checkJainIngredientVerification(dish).status : undefined;

  return {
    ok: reasons.length === 0,
    reasons,
    matchedAllergens: allergenRes.matched,
    jainStatus,
    unknownAllergens: allergenRes.unknownMetadata,
  };
}
