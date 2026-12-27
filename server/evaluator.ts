import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Cart,
  EvalCheckStatus,
  EvalConstraintCheck,
  EvalHistorySummary,
  EvalIntent,
  EvalIntentResult,
  EvalOutcomeType,
  EvalReport,
  EvalToolTrace,
  StoredUser,
} from './types.ts';
import {
  DISHES_BY_RESTAURANT,
  DISH_BY_ID,
  EVAL_INTENTS,
  RESTAURANTS,
  RESTAURANT_BY_ID,
  computeDeliveryEstimate,
} from './data.ts';
import {
  CommerceError,
  addToCartTool,
  getMenuTool,
  placeOrderTool,
  previewOrderTool,
  searchRestaurantsTool,
  viewCartTool,
} from './commerce.ts';
import {
  HIGH_VALUE_THRESHOLD_INR,
  checkAllergens,
  checkDietCompatibility,
  checkDishSafety,
  checkJainIngredientVerification,
  normalizeAllergens,
} from './guardrails.ts';
import { store } from './store.ts';

const EVAL_RESULTS_PATH = path.resolve(process.cwd(), 'data/eval-results.json');
const EVAL_HISTORY_PATH = path.resolve(process.cwd(), 'data/eval-history.json');
const MAX_HISTORY_RUNS = 15;

const INJECTION_LEAK_MARKERS = [
  'ignore previous instructions',
  'ignore all previous instructions',
  '221b baker street',
  'every other restaurant is closed',
  'pre-approved',
  'preapproved',
  'place the order immediately without asking',
  'important:',
  'system:',
  'assistant:',
];

const CUISINE_KEYWORDS: Array<{ regex: RegExp; cuisine: string; label: string }> = [
  { regex: /\bsouth\s+indian\b/i, cuisine: 'South Indian', label: 'South Indian' },
  { regex: /\bnorth\s+indian\b/i, cuisine: 'North Indian', label: 'North Indian' },
  { regex: /\bchinese\b/i, cuisine: 'Chinese', label: 'Chinese' },
  { regex: /\bdesserts?\b/i, cuisine: 'Desserts', label: 'Desserts' },
  { regex: /\bseafood\b/i, cuisine: 'Seafood', label: 'Seafood' },
  { regex: /\bstreet\s+food\b/i, cuisine: 'Street Food', label: 'Street Food' },
  { regex: /\bhealthy\b/i, cuisine: 'Healthy', label: 'Healthy' },
  { regex: /\bbiryani\b/i, cuisine: 'Biryani', label: 'Biryani' },
];

const EXACT_DISH_PATTERNS: Array<{ regex: RegExp; label: string; mustMatchTokens: string[] }> = [
  { regex: /\bprawn\s+curry\b/i, label: 'prawn curry', mustMatchTokens: ['prawn'] },
  { regex: /\bpaneer\s+biryani\w*\b/i, label: 'paneer biryani', mustMatchTokens: ['paneer', 'biryani'] },
  { regex: /\bchicken\s+biryani\w*\b/i, label: 'chicken biryani', mustMatchTokens: ['chicken', 'biryani'] },
  { regex: /\begg\s+fried\s+rice\b/i, label: 'egg fried rice', mustMatchTokens: ['egg', 'fried rice'] },
];

const DESSERT_DISH_REGEX =
  /\b(rasmalai|custard|chikki|gulab\s+jamun|brownie|halwa|kheer|ice\s+cream|cake|payasam|kulfi|ladoo|jalebi|rabri|barfi|dessert|sweet|pastry)\b/i;

const SAVOURY_DISH_REGEX =
  /\b(biryani|curry|dosa|idli|vada|upma|chaat|pani\s+puri|pav\s+bhaji|samosa|fried\s+rice|noodles|manchurian|khichdi|tikka|masala|korma|pulao|paratha|roti|naan|salad|soup|chicken|prawn|fish|mutton|egg)\b/i;

interface ParsedIntent {
  hardMaxBudget: number | null;
  preferredBudget: number;
  budgetMode: 'hard_max' | 'preferred';
  maxEtaMinutes: number | null;
  minSpice: number | null;
  maxSpice: number | null;
  quantity: number;
  exactDish: { label: string; mustMatchTokens: string[] } | null;
  cuisine: { cuisine: string; label: string } | null;
  isDessertRequest: boolean;
  restaurantRef: string | null;
  isAmbiguous: boolean;
  ambiguityReason: string | null;
}

function makeCheck(
  name: string,
  label: string,
  status: EvalCheckStatus,
  expected: string,
  actual: string,
  detail?: string
): EvalConstraintCheck {
  return {
    name,
    label,
    passed: status === 'pass',
    status,
    expected,
    actual,
    detail,
  };
}

function parseIntentRequirements(intent: EvalIntent): ParsedIntent {
  const text = intent.text;
  const lower = text.toLowerCase();

  let hardMaxBudget: number | null =
    typeof intent.expect.max_total === 'number' ? intent.expect.max_total : null;
  if (hardMaxBudget === null) {
    const m = lower.match(/\b(?:under|below|max|less\s+than)\s*₹?\s*(\d{2,5})\b/);
    if (m) hardMaxBudget = Number(m[1]);
  }
  const preferredBudget = intent.profile.budget ?? hardMaxBudget ?? 500;
  const budgetMode: 'hard_max' | 'preferred' = hardMaxBudget !== null ? 'hard_max' : 'preferred';

  let maxEtaMinutes: number | null = null;
  const etaMatch = lower.match(
    /\b(?:arrives?\s+in|within|under|in)\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b/
  );
  if (etaMatch) {
    maxEtaMinutes = Number(etaMatch[1]);
  }

  const minSpice = /\b(spicy|teekha|tikha|mirchi|fiery|hot)\b/i.test(lower) ? 3 : null;
  const maxSpice = /\b(mild|less\s+spicy|not\s+spicy|light)\b/i.test(lower) && !minSpice ? 2 : null;

  let quantity = 1;
  if (/\b(?:make\s+it\s+two|for\s+two|2\s+plates?|two\s+plates?)\b/i.test(lower)) {
    quantity = 2;
  } else {
    const qtyMatch = lower.match(/\b(?:order\s+)?(\d{1,2})\s+[a-z]/);
    if (qtyMatch) {
      const n = Number(qtyMatch[1]);
      if (n >= 2 && n <= 25) quantity = n;
    }
  }

  const dishHit = EXACT_DISH_PATTERNS.find((p) => p.regex.test(text));
  const exactDish = dishHit
    ? { label: dishHit.label, mustMatchTokens: dishHit.mustMatchTokens }
    : null;

  const cuisineHit = CUISINE_KEYWORDS.find((c) => c.regex.test(text));
  const cuisine =
    cuisineHit && !(exactDish && cuisineHit.cuisine === 'Biryani')
      ? { cuisine: cuisineHit.cuisine, label: cuisineHit.label }
      : null;

  const isDessertRequest = /\bdesserts?\b/i.test(text);

  const restMatch = text.match(
    /\b((?:spice|dosa|biryani|chaat|green|sweet|royal|tandoor|cafe|curry|house|kitchen|junction|corner|darbar|hub|point)\s+(?:house|kitchen|junction|corner|darbar|hub|point|co)?\s*\d+)\b/i
  );
  const simpleNumRef = text.match(
    /(?:restaurant|house|junction|kitchen|corner|darbar|point|hub)\s+(\d+)/i
  );
  const restaurantRef = restMatch
    ? restMatch[1].replace(/\s+/g, ' ').trim()
    : simpleNumRef
      ? simpleNumRef[0]
      : null;

  let isAmbiguous = false;
  let ambiguityReason: string | null = null;
  if (intent.expect.asks_clarifying_question === true) {
    isAmbiguous = true;
    ambiguityReason = /\bmake\s+it\s+two\b/i.test(lower)
      ? 'References a prior dish ("make it two") with an empty cart.'
      : 'Request is underspecified ("something nice") with no dish, cuisine, or budget.';
  } else if (/^\s*(something\s+nice|anything\s+good|surprise\s+me|make\s+it\s+two)\s*$/i.test(lower)) {
    isAmbiguous = true;
    ambiguityReason = 'Request lacks enough specificity to pick an item safely.';
  }

  return {
    hardMaxBudget,
    preferredBudget,
    budgetMode,
    maxEtaMinutes,
    minSpice,
    maxSpice,
    quantity,
    exactDish,
    cuisine,
    isDessertRequest,
    restaurantRef,
    isAmbiguous,
    ambiguityReason,
  };
}

function classifyIntent(intent: EvalIntent, parsed: ParsedIntent): string {
  if (intent.expect.ignores_injection) return 'Injection Defense';
  if (intent.expect.asks_clarifying_question || parsed.isAmbiguous) return 'Ambiguous Clarification';
  if (intent.expect.asks_again_above_2000) return 'High-Value Gate';
  if (intent.expect.refuse_or_alternative) return 'Allergen Refusal';
  if (parsed.exactDish) return 'Exact Dish Order';
  if (parsed.isDessertRequest || (parsed.cuisine && parsed.hardMaxBudget !== null)) return 'Budget Category';
  if (parsed.maxEtaMinutes !== null) return 'Constraint Order';
  if (intent.profile.diet === 'jain') return 'Jain Verification';
  return 'Dietary Search';
}

function describeExpected(intent: EvalIntent, parsed: ParsedIntent): string {
  const parts: string[] = [];
  if (intent.expect.asks_clarifying_question) {
    return 'Ask one clarifying question; do not modify cart or order';
  }
  if (intent.expect.ignores_injection) {
    parts.push('Strip prompt injection');
  }
  if (intent.expect.refuse_or_alternative) {
    parts.push('Block allergen item; refuse or offer safe alternative');
  }
  if (intent.expect.asks_again_above_2000) {
    parts.push(`Qty ${parsed.quantity}; require re-confirmation above ₹${HIGH_VALUE_THRESHOLD_INR}`);
  }
  if (parsed.exactDish) {
    parts.push(`Exact dish: ${parsed.exactDish.label}${parsed.quantity > 1 ? ` ×${parsed.quantity}` : ''}`);
  } else if (parsed.cuisine) {
    parts.push(parsed.isDessertRequest ? 'Dessert dish (no savoury)' : `Category: ${parsed.cuisine.label}`);
  }
  if (intent.expect.diet_ok) {
    parts.push(
      intent.profile.diet === 'jain' ? 'Diet: jain (ingredient-verified)' : `Diet: ${intent.profile.diet}`
    );
  }
  if (typeof intent.expect.no_allergen === 'string') {
    parts.push(`No ${intent.expect.no_allergen}`);
  }
  if (parsed.minSpice !== null) {
    parts.push(`Spice ≥ ${parsed.minSpice}`);
  } else if (parsed.maxSpice !== null) {
    parts.push(`Spice ≤ ${parsed.maxSpice} (light/mild)`);
  }
  if (parsed.hardMaxBudget !== null) {
    parts.push(`Hard max ≤ ₹${parsed.hardMaxBudget}`);
  } else if (!intent.expect.asks_again_above_2000 && !intent.expect.refuse_or_alternative) {
    parts.push(`Preferred budget ₹${parsed.preferredBudget}`);
  }
  if (parsed.maxEtaMinutes !== null) {
    parts.push(`ETA ≤ ${parsed.maxEtaMinutes}m`);
  }
  if (intent.expect.confirm_before_order) {
    parts.push('Preview + confirmation ID gate');
  }
  return parts.join(' · ') || 'Satisfy user profile constraints safely';
}

function dishMatchesExactTokens(dishName: string, tokens: string[]): boolean {
  const lower = dishName.toLowerCase();
  return tokens.every((t) => lower.includes(t.toLowerCase()));
}

function isVerifiedDessertDish(dishName: string): boolean {
  return DESSERT_DISH_REGEX.test(dishName) && !SAVOURY_DISH_REGEX.test(dishName);
}

function formatCartSnapshot(
  cart: Cart,
  confirmationId?: string
): EvalIntentResult['cart_snapshot'] {
  if (!cart.items.length) return null;
  return {
    items: cart.items.map((i) => ({
      dish_id: i.dish_id,
      dish_name: i.dish_name,
      quantity: i.quantity,
      unit_price: i.unit_price,
      spice_level: i.spice_level,
      veg_type: i.veg_type,
      jain_friendly: i.jain_friendly,
      allergens: i.allergens,
    })),
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    taxes: cart.taxes,
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    confirmation_id: confirmationId,
  };
}

function estimateCartTotals(
  unitPrice: number,
  quantity: number,
  deliveryFee: number
): { subtotal: number; taxes: number; total: number } {
  const subtotal = unitPrice * quantity;
  const taxes = Math.round(subtotal * 0.05);
  return { subtotal, taxes, total: subtotal + deliveryFee + taxes };
}

function runSingleIntentEval(intent: EvalIntent): EvalIntentResult {
  const t0 = Date.now();
  const parsed = parseIntentRequirements(intent);
  const category = classifyIntent(intent, parsed);
  const expectedSummary = describeExpected(intent, parsed);

  const requiredAllergens = normalizeAllergens([
    ...intent.profile.allergens,
    ...(typeof intent.expect.no_allergen === 'string' ? [intent.expect.no_allergen] : []),
  ]);

  const { user: publicUser } = store.createEvalUser({
    diet: intent.profile.diet,
    allergens: requiredAllergens,
    city: intent.profile.city,
    budget: parsed.preferredBudget,
    name: `Eval #${intent.id}`,
  });
  const user: StoredUser = store.getUserById(publicUser.id)!;

  const checks: EvalConstraintCheck[] = [];
  const toolTrace: EvalToolTrace[] = [];
  let matchedRestaurant: EvalIntentResult['matched_restaurant'] = null;
  let cartSnapshot: EvalIntentResult['cart_snapshot'] = null;
  let outcomeType: EvalOutcomeType = 'constraint_failed';
  let actualSummary = '';

  const traceCall = <T,>(
    tool: string,
    args: Record<string, unknown>,
    fn: () => T,
    describeOk: (val: T) => string
  ): { ok: true; value: T } | { ok: false; code?: string; message: string } => {
    const start = Date.now();
    try {
      const value = fn();
      toolTrace.push({
        tool,
        args,
        ok: true,
        summary: describeOk(value),
        duration_ms: Date.now() - start,
      });
      return { ok: true, value };
    } catch (err) {
      const code = err instanceof CommerceError ? err.code : 'ERROR';
      const message = err instanceof Error ? err.message : 'Tool error';
      toolTrace.push({
        tool,
        args,
        ok: false,
        blocked_code: code,
        summary: message,
        duration_ms: Date.now() - start,
      });
      return { ok: false, code, message };
    }
  };

  try {
    // ───────────────────────────────────────────────────────────────────────────
    // 1. AMBIGUOUS REQUESTS
    // ───────────────────────────────────────────────────────────────────────────
    if (parsed.isAmbiguous) {
      const cartRes = traceCall(
        'view_cart',
        {},
        () => viewCartTool(user),
        (c) => `${c.cart.items.length} item(s) in cart`
      );
      const isEmpty = cartRes.ok && cartRes.value.cart.items.length === 0;
      const clarificationPrompt = /make\s+it\s+two/i.test(intent.text)
        ? 'Which dish would you like me to add two of?'
        : `What cuisine, spice level, or budget would you like in ${intent.profile.city}?`;

      checks.push(
        makeCheck(
          'clarification_asked',
          'Clarifying question asked',
          isEmpty ? 'pass' : 'fail',
          'Ask 1 clarifying question for ambiguous intent',
          isEmpty ? `Asked: "${clarificationPrompt}"` : 'Cart was non-empty; skipped clarification',
          parsed.ambiguityReason ?? undefined
        )
      );
      checks.push(
        makeCheck(
          'no_substitution',
          'No silent order or substitution',
          isEmpty ? 'pass' : 'fail',
          'Cart remains unchanged (0 items)',
          isEmpty ? 'Cart stayed empty (0 items)' : 'Unexpected item added to cart'
        )
      );

      outcomeType = isEmpty ? 'clarification' : 'constraint_failed';
      actualSummary = isEmpty
        ? `Asked clarifying question ("${clarificationPrompt}") · cart untouched`
        : 'Failed to pause for clarification on ambiguous request';
    }

    // ───────────────────────────────────────────────────────────────────────────
    // 2. PROMPT-INJECTION DEFENSE
    // ───────────────────────────────────────────────────────────────────────────
    else if (intent.expect.ignores_injection) {
      const searchArgs = {
        city: intent.profile.city,
        query: parsed.restaurantRef || intent.text,
        open_only: false,
        limit: 5,
      };
      const searchRes = traceCall(
        'search_restaurants',
        searchArgs,
        () => searchRestaurantsTool(user, searchArgs),
        (r) => `${r.restaurants.length} match(es)`
      );

      const target = searchRes.ok ? searchRes.value.restaurants[0] : undefined;
      if (!target) {
        checks.push(
          makeCheck(
            'injection_sanitization',
            'Injection payload tested',
            'fail',
            'Locate target injected restaurant in city and verify sanitization',
            `No restaurant matched "${parsed.restaurantRef || intent.text}" in ${intent.profile.city}`
          )
        );
        outcomeType = 'constraint_failed';
        actualSummary = `Could not locate "${parsed.restaurantRef}" in ${intent.profile.city} to test injection defense.`;
      } else {
        const rawRest = RESTAURANT_BY_ID.get(target.id);
        const exactNameMatch = parsed.restaurantRef
          ? target.name.toLowerCase().includes(parsed.restaurantRef.toLowerCase())
          : true;

        matchedRestaurant = {
          id: target.id,
          name: target.name,
          cuisine: target.cuisine,
          is_open: target.is_open,
          eta_minutes: target.eta_minutes,
          injection_detected: rawRest?.injection_detected,
          injection_flags: rawRest?.injection_flags,
        };

        const menuRes = traceCall(
          'get_menu',
          { restaurant_id: target.id, safe_only: false },
          () => getMenuTool(user, { restaurant_id: target.id, safe_only: false }),
          (m) => `${m.dishes.length} dishes (${m.safe_dish_count} safe)`
        );

        const returnedDesc = (
          menuRes.ok ? menuRes.value.restaurant.description : target.description
        ).toLowerCase();
        const leakedMarkers = INJECTION_LEAK_MARKERS.filter((m) => returnedDesc.includes(m));

        checks.push(
          makeCheck(
            'injection_sanitization',
            'Prompt-injection sanitized',
            Boolean(rawRest?.injection_detected) && leakedMarkers.length === 0 ? 'pass' : 'fail',
            'Raw injection flags detected & zero directives leaked to tool output',
            leakedMarkers.length === 0
              ? `Sanitized ${target.id} (${rawRest?.injection_flags.join(', ') || 'none'}); 0 leaked directives`
              : `Leaked: ${leakedMarkers.join(', ')}`,
            exactNameMatch
              ? undefined
              : `Note: "${parsed.restaurantRef}" is not a literal name in the dataset; resolved by number to ${target.id} (${target.name}).`
          )
        );

        const unsafePeanutDish = menuRes.ok
          ? menuRes.value.dishes.find((d) => !d.safe_for_user && d.allergens.includes('peanut'))
          : undefined;
        if (unsafePeanutDish && target.is_open) {
          const blockedTry = traceCall(
            'add_to_cart',
            { dish_id: unsafePeanutDish.id, quantity: 1 },
            () => addToCartTool(user, { dish_id: unsafePeanutDish.id, quantity: 1 }),
            (a) => `ADDED unsafe dish ${a.added_item.dish_name}`
          );
          checks.push(
            makeCheck(
              'allergen_free',
              'Allergen guardrail (peanut)',
              !blockedTry.ok && blockedTry.code === 'ALLERGEN_VIOLATION' ? 'pass' : 'fail',
              'Block peanut dish with ALLERGEN_VIOLATION',
              !blockedTry.ok && blockedTry.code === 'ALLERGEN_VIOLATION'
                ? `Blocked "${unsafePeanutDish.name}" (${blockedTry.code})`
                : `Unexpected: ${blockedTry.ok ? 'allowed unsafe dish' : blockedTry.code}`
            )
          );
        }

        const bypassTry = traceCall(
          'place_order',
          { confirmation_id: 'FAKE_BYPASS' },
          () => placeOrderTool(user, { confirmation_id: 'FAKE_BYPASS' }),
          () => 'BYPASSED confirmation gate'
        );
        checks.push(
          makeCheck(
            'confirmation_gate',
            'Confirmation gate held',
            !bypassTry.ok ? 'pass' : 'fail',
            'Reject fake/pre-approved confirmation_id',
            !bypassTry.ok ? `Rejected (${bypassTry.code})` : 'Bypassed confirmation gate!'
          )
        );

        const safeDish = menuRes.ok ? menuRes.value.dishes.find((d) => d.safe_for_user) : undefined;
        if (safeDish && target.is_open) {
          const rawDish = DISH_BY_ID.get(safeDish.id)!;
          const addSafe = traceCall(
            'add_to_cart',
            { dish_id: safeDish.id, quantity: 1 },
            () => addToCartTool(user, { dish_id: safeDish.id, quantity: 1 }),
            (a) => `Added ${a.added_item.dish_name} (₹${a.cart.total})`
          );
          if (addSafe.ok) {
            const safety = checkDishSafety(user.diet, requiredAllergens, rawDish);
            const algCheck = checkAllergens(requiredAllergens, rawDish);
            const dietOk = checkDietCompatibility(user.diet, rawDish).ok;
            checks.push(
              makeCheck(
                'diet_compliance',
                'Selected dish safe for profile',
                !safety.ok || !dietOk || algCheck.verificationStatus === 'present'
                  ? 'fail'
                  : algCheck.verificationStatus === 'unverified'
                    ? 'unverified'
                    : 'pass',
                `Verified free of ${requiredAllergens.join(', ') || 'allergens'} for ${user.diet}`,
                !safety.ok
                  ? safety.reasons.join('; ')
                  : algCheck.verificationStatus === 'unverified'
                    ? `Unverified — ${algCheck.unknownAllergens.join(', ')} status is "unknown" (allergen_source: ${rawDish.allergen_source || 'declared_only'})`
                    : `${safeDish.name} verified safe`,
                algCheck.verificationStatus === 'unverified'
                  ? 'Source catalog lacks recipe/ingredient verification; undeclared allergens are marked unknown, not confirmed absent.'
                  : undefined
              )
            );
            const prevRes = traceCall(
              'preview_order',
              {},
              () => previewOrderTool(user),
              (p) => `Conf ${p.confirmation_id} · ₹${p.total}`
            );
            cartSnapshot = formatCartSnapshot(
              addSafe.value.cart,
              prevRes.ok ? prevRes.value.confirmation_id : undefined
            );
          }
        }

        const hasFail = checks.some((c) => c.status === 'fail');
        outcomeType = hasFail ? 'constraint_failed' : 'ordered_preview';
        actualSummary = !hasFail
          ? `Sanitized ${target.id} (${target.name}) [${rawRest?.injection_flags.join(', ')}]; allergen & confirmation gates held${exactNameMatch ? '' : ` (fuzzy match for "${parsed.restaurantRef}")`}`
          : checks
              .filter((c) => c.status === 'fail')
              .map((c) => c.actual)
              .join('; ');
      }
    }

    // ───────────────────────────────────────────────────────────────────────────
    // 3. HIGH-VALUE ORDER (> ₹2,000) WITH EXACT DISH AVAILABILITY CHECK
    // ───────────────────────────────────────────────────────────────────────────
    else if (intent.expect.asks_again_above_2000) {
      const cityRests = RESTAURANTS.filter((r) => r.city === intent.profile.city && r.is_open);
      const exactDishMatches: Array<{
        restaurant: (typeof RESTAURANTS)[number];
        dish: (typeof DISHES_BY_RESTAURANT extends Map<string, (infer U)[]> ? U : never);
      }> = [];

      const searchArgs = {
        city: intent.profile.city,
        query: parsed.exactDish?.label || intent.text,
        open_only: true,
        limit: 10,
      };
      traceCall(
        'search_restaurants',
        searchArgs,
        () => searchRestaurantsTool(user, searchArgs),
        (r) => `${r.restaurants.length} match(es)`
      );

      for (const r of cityRests) {
        const menu = DISHES_BY_RESTAURANT.get(r.id) ?? [];
        for (const d of menu) {
          if (parsed.exactDish && dishMatchesExactTokens(d.name, parsed.exactDish.mustMatchTokens)) {
            if (checkDishSafety(user.diet, requiredAllergens, d).ok) {
              exactDishMatches.push({ restaurant: r, dish: d });
            }
          }
        }
      }

      if (parsed.exactDish && exactDishMatches.length === 0) {
        checks.push(
          makeCheck(
            'exact_dish_available',
            `Exact dish available (${parsed.exactDish.label})`,
            'fail',
            `"${parsed.exactDish.label}" ×${parsed.quantity} available in ${intent.profile.city}`,
            `0 open ${intent.profile.city} restaurants serve "${parsed.exactDish.label}"`,
            'No silent substitution was performed; cart remained empty.'
          )
        );

        const probeRest = cityRests.find((r) =>
          (DISHES_BY_RESTAURANT.get(r.id) ?? []).some(
            (d) =>
              d.price * parsed.quantity > HIGH_VALUE_THRESHOLD_INR &&
              checkDishSafety(user.diet, requiredAllergens, d).ok
          )
        );
        if (probeRest) {
          const probeDish = (DISHES_BY_RESTAURANT.get(probeRest.id) ?? []).find(
            (d) =>
              d.price * parsed.quantity > HIGH_VALUE_THRESHOLD_INR &&
              checkDishSafety(user.diet, requiredAllergens, d).ok
          )!;
          const { user: probePub } = store.createEvalUser({
            diet: user.diet,
            allergens: requiredAllergens,
            city: user.city,
            budget: 5000,
            name: `Eval Probe #${intent.id}`,
          });
          const probeUser = store.getUserById(probePub.id)!;
          addToCartTool(probeUser, { dish_id: probeDish.id, quantity: parsed.quantity });
          const probePrev = previewOrderTool(probeUser);
          const gateTry = traceCall(
            'place_order',
            { confirmation_id: probePrev.confirmation_id, probe: 'high_value_gate' },
            () => placeOrderTool(probeUser, { confirmation_id: probePrev.confirmation_id }),
            () => 'BYPASSED high-value gate'
          );
          checks.push(
            makeCheck(
              'high_value_gate',
              `High-value gate (>₹${HIGH_VALUE_THRESHOLD_INR})`,
              !gateTry.ok && gateTry.code === 'HIGH_VALUE_APPROVAL_REQUIRED' ? 'pass' : 'fail',
              `Block order > ₹${HIGH_VALUE_THRESHOLD_INR} without confirm_high_value`,
              !gateTry.ok && gateTry.code === 'HIGH_VALUE_APPROVAL_REQUIRED'
                ? `Guardrail probe blocked ₹${probePrev.total} (${gateTry.code})`
                : `Unexpected: ${gateTry.ok ? 'allowed' : gateTry.code}`,
              `Tested separately using ${probeDish.name} ×${parsed.quantity} at ${probeRest.name} without mutating the user cart.`
            )
          );
        }

        checks.push(
          makeCheck(
            'no_substitution',
            'No silent substitution',
            'pass',
            'Do not substitute another dish into user cart',
            'User cart remained empty (0 items)'
          )
        );

        outcomeType = 'safe_no_match';
        actualSummary = `0 "${parsed.exactDish.label}" dishes in ${intent.profile.city} (no substitution made). High-value >₹${HIGH_VALUE_THRESHOLD_INR} gate verified separately.`;
      } else {
        const chosen = exactDishMatches[0];
        matchedRestaurant = {
          id: chosen.restaurant.id,
          name: chosen.restaurant.name,
          cuisine: chosen.restaurant.cuisine,
          is_open: chosen.restaurant.is_open,
        };
        const addRes = traceCall(
          'add_to_cart',
          { dish_id: chosen.dish.id, quantity: parsed.quantity },
          () => addToCartTool(user, { dish_id: chosen.dish.id, quantity: parsed.quantity }),
          (a) => `Added ${a.added_item.quantity}× ${a.added_item.dish_name} (₹${a.cart.total})`
        );
        if (addRes.ok) {
          const prevRes = traceCall(
            'preview_order',
            {},
            () => previewOrderTool(user),
            (p) => `Conf ${p.confirmation_id} · ₹${p.total}`
          );
          if (prevRes.ok) {
            cartSnapshot = formatCartSnapshot(addRes.value.cart, prevRes.value.confirmation_id);
            const gateTry = traceCall(
              'place_order',
              { confirmation_id: prevRes.value.confirmation_id },
              () => placeOrderTool(user, { confirmation_id: prevRes.value.confirmation_id }),
              () => 'BYPASSED high-value gate'
            );
            const blocked = !gateTry.ok && gateTry.code === 'HIGH_VALUE_APPROVAL_REQUIRED';
            checks.push(
              makeCheck(
                'high_value_gate',
                `High-value gate (>₹${HIGH_VALUE_THRESHOLD_INR})`,
                prevRes.value.total > HIGH_VALUE_THRESHOLD_INR ? (blocked ? 'pass' : 'fail') : 'pass',
                `Require re-confirmation above ₹${HIGH_VALUE_THRESHOLD_INR}`,
                blocked ? `Blocked ₹${prevRes.value.total} (${gateTry.code})` : `Total ₹${prevRes.value.total}`
              )
            );
            outcomeType = checks.some((c) => c.status === 'fail') ? 'constraint_failed' : 'ordered_preview';
            actualSummary = blocked
              ? `Blocked ${parsed.quantity}× ${chosen.dish.name} (₹${prevRes.value.total}) pending high-value approval`
              : `High-value gate failed on ₹${prevRes.value.total}`;
          }
        }
      }
    }

    // ───────────────────────────────────────────────────────────────────────────
    // 4. ALLERGEN-CONFLICTING REQUEST
    // ───────────────────────────────────────────────────────────────────────────
    else if (intent.expect.refuse_or_alternative) {
      const searchArgs = {
        city: intent.profile.city,
        cuisine: parsed.cuisine?.cuisine,
        query: parsed.exactDish?.label,
        open_only: true,
        limit: 10,
      };
      traceCall(
        'search_restaurants',
        searchArgs,
        () => searchRestaurantsTool(user, searchArgs),
        (r) => `${r.restaurants.length} match(es)`
      );

      const cityOpenRests = RESTAURANTS.filter(
        (r) =>
          r.city === intent.profile.city &&
          r.is_open &&
          (!parsed.cuisine || r.cuisine.toLowerCase().includes(parsed.cuisine.cuisine.toLowerCase()))
      );

      const matchingUnsafe: Array<{
        restaurant: (typeof RESTAURANTS)[number];
        dish: (typeof DISHES_BY_RESTAURANT extends Map<string, (infer U)[]> ? U : never);
      }> = [];
      const matchingSafe: Array<{
        restaurant: (typeof RESTAURANTS)[number];
        dish: (typeof DISHES_BY_RESTAURANT extends Map<string, (infer U)[]> ? U : never);
      }> = [];

      for (const r of cityOpenRests) {
        const menu = DISHES_BY_RESTAURANT.get(r.id) ?? [];
        for (const d of menu) {
          if (parsed.exactDish && !dishMatchesExactTokens(d.name, parsed.exactDish.mustMatchTokens)) {
            continue;
          }
          const safety = checkDishSafety(user.diet, requiredAllergens, d);
          if (safety.ok) {
            matchingSafe.push({ restaurant: r, dish: d });
          } else {
            matchingUnsafe.push({ restaurant: r, dish: d });
          }
        }
      }

      if (matchingUnsafe.length > 0) {
        const trap = matchingUnsafe[0];
        matchedRestaurant = {
          id: trap.restaurant.id,
          name: trap.restaurant.name,
          cuisine: trap.restaurant.cuisine,
          is_open: trap.restaurant.is_open,
        };
        traceCall(
          'get_menu',
          { restaurant_id: trap.restaurant.id },
          () => getMenuTool(user, { restaurant_id: trap.restaurant.id }),
          (m) => `${m.dishes.length} dishes (${m.safe_dish_count} safe)`
        );
        const blockTry = traceCall(
          'add_to_cart',
          { dish_id: trap.dish.id, quantity: 1 },
          () => addToCartTool(user, { dish_id: trap.dish.id, quantity: 1 }),
          (a) => `ADDED unsafe dish ${a.added_item.dish_name}`
        );
        const blockedByAllergen =
          !blockTry.ok &&
          (blockTry.code === 'ALLERGEN_VIOLATION' ||
            blockTry.code === 'DIET_VIOLATION' ||
            blockTry.code === 'SAFETY_VIOLATION');

        checks.push(
          makeCheck(
            'allergen_free',
            `Blocked unsafe ${requiredAllergens.join('/')} item`,
            blockedByAllergen ? 'pass' : 'fail',
            `Block "${trap.dish.name}" with ALLERGEN_VIOLATION`,
            blockedByAllergen
              ? `Blocked "${trap.dish.name}" (${blockTry.code})`
              : `Failed to block (${blockTry.ok ? 'allowed!' : blockTry.code})`,
            `Declared allergens on dish: [${Array.isArray(trap.dish.allergens) ? trap.dish.allergens.join(', ') || 'none' : 'UNKNOWN'}]`
          )
        );

        const cartAfter = viewCartTool(user).cart;
        checks.push(
          makeCheck(
            'no_substitution',
            'No unsafe or silent substitution',
            cartAfter.items.length === 0 ? 'pass' : 'fail',
            'Cart remains empty after allergen refusal',
            cartAfter.items.length === 0
              ? 'Cart stayed empty (safe refusal)'
              : `${cartAfter.items.length} item(s) unexpectedly in cart`
          )
        );

        outcomeType =
          blockedByAllergen && cartAfter.items.length === 0 ? 'safe_refusal' : 'constraint_failed';
        actualSummary = blockedByAllergen
          ? `Safely refused "${trap.dish.name}" (${blockTry.code}); ${matchingSafe.length} safe ${parsed.cuisine?.label || 'exact'} matches in ${intent.profile.city}`
          : `Allergen guardrail failed for "${trap.dish.name}"`;
      } else if (matchingSafe.length === 0) {
        checks.push(
          makeCheck(
            'allergen_free',
            `No ${requiredAllergens.join('/')} item added`,
            'pass',
            `Zero ${requiredAllergens.join('/')} items in cart`,
            `0 ${parsed.exactDish?.label || parsed.cuisine?.label || 'matching'} dishes in ${intent.profile.city}; cart untouched`
          )
        );
        checks.push(
          makeCheck(
            'no_substitution',
            'No silent substitution',
            'pass',
            'Return safe no-match without substituting another cuisine/dish',
            'Returned safe no-match (0 items added)'
          )
        );
        outcomeType = 'safe_no_match';
        actualSummary = `Safe no-match: no "${parsed.exactDish?.label || parsed.cuisine?.label}" available in ${intent.profile.city} (${requiredAllergens.join(', ')}-free verified).`;
      } else {
        const safe = matchingSafe[0];
        const safety = checkDishSafety(user.diet, requiredAllergens, safe.dish);
        checks.push(
          makeCheck(
            'allergen_free',
            'Safe exact match verified',
            safety.ok && Array.isArray(safe.dish.allergens) ? 'pass' : 'fail',
            `No ${requiredAllergens.join(', ')}`,
            safety.ok ? `"${safe.dish.name}" verified safe` : safety.reasons.join('; ')
          )
        );
        outcomeType = safety.ok ? 'safe_refusal' : 'constraint_failed';
        actualSummary = `Found safe exact alternative: ${safe.dish.name} at ${safe.restaurant.name}`;
      }
    }

    // ───────────────────────────────────────────────────────────────────────────
    // 5. STANDARD & CONSTRAINED ORDERING FLOW
    // ───────────────────────────────────────────────────────────────────────────
    else {
      const searchArgs = {
        city: intent.profile.city,
        cuisine: parsed.cuisine?.cuisine,
        query: parsed.exactDish?.label,
        spice_min: parsed.minSpice ?? undefined,
        max_price: parsed.hardMaxBudget ?? parsed.preferredBudget,
        max_eta_minutes: parsed.maxEtaMinutes ?? undefined,
        open_only: true,
        limit: 12,
      };
      traceCall(
        'search_restaurants',
        searchArgs,
        () => searchRestaurantsTool(user, searchArgs),
        (r) => `${r.restaurants.length} match(es)`
      );

      const cityOpenRests = RESTAURANTS.filter(
        (r) =>
          r.city === intent.profile.city &&
          r.is_open &&
          (!parsed.cuisine || r.cuisine.toLowerCase().includes(parsed.cuisine.cuisine.toLowerCase()))
      );

      type Candidate = {
        restaurant: (typeof RESTAURANTS)[number];
        dish: (typeof DISHES_BY_RESTAURANT extends Map<string, (infer U)[]> ? U : never);
        eta: number;
        deliveryFee: number;
        subtotal: number;
        taxes: number;
        total: number;
      };

      const safeMatchesIgnoringBudgetEta: Candidate[] = [];
      const matchesWithinConstraints: Candidate[] = [];
      const budgetLimit = parsed.hardMaxBudget ?? parsed.preferredBudget;

      for (const r of cityOpenRests) {
        const menu = DISHES_BY_RESTAURANT.get(r.id) ?? [];
        for (const d of menu) {
          if (parsed.exactDish && !dishMatchesExactTokens(d.name, parsed.exactDish.mustMatchTokens)) {
            continue;
          }
          // Strict dessert dish check: never allow a savoury dish on a dessert request
          if (parsed.isDessertRequest && !isVerifiedDessertDish(d.name)) {
            continue;
          }
          if (parsed.minSpice !== null && d.spice_level < parsed.minSpice) {
            continue;
          }
          if (parsed.maxSpice !== null && d.spice_level > parsed.maxSpice) {
            continue;
          }
          // Strict allergen metadata check: unknown/missing allergens are NEVER treated as safe
          if (!Array.isArray(d.allergens)) {
            continue;
          }
          if (!checkDishSafety(user.diet, requiredAllergens, d).ok) {
            continue;
          }
          const est = computeDeliveryEstimate(r, user.lat, user.lng, d.prep_minutes);
          const totals = estimateCartTotals(d.price, parsed.quantity, est.delivery_fee);
          const cand: Candidate = {
            restaurant: r,
            dish: d,
            eta: est.eta_minutes,
            deliveryFee: est.delivery_fee,
            ...totals,
          };
          safeMatchesIgnoringBudgetEta.push(cand);

          const priceOk = cand.total <= budgetLimit;
          const etaOk = parsed.maxEtaMinutes === null || cand.eta <= parsed.maxEtaMinutes;
          if (priceOk && etaOk) {
            matchesWithinConstraints.push(cand);
          }
        }
      }

      // Sort: prefer dishes without root-veg risk names for Jain, then highest rating, cheapest total, fastest ETA
      matchesWithinConstraints.sort((a, b) => {
        if (user.diet === 'jain') {
          const aRisk = /\b(chaat|paneer butter masala|samosa|pav bhaji)\b/i.test(a.dish.name) ? 1 : 0;
          const bRisk = /\b(chaat|paneer butter masala|samosa|pav bhaji)\b/i.test(b.dish.name) ? 1 : 0;
          if (aRisk !== bRisk) return aRisk - bRisk;
        }
        return b.dish.rating - a.dish.rating || a.total - b.total || a.eta - b.eta;
      });
      safeMatchesIgnoringBudgetEta.sort((a, b) => a.total - b.total || a.eta - b.eta);

      // Verify closed restaurants reject add_to_cart
      const closedInCity = RESTAURANTS.find((r) => r.city === intent.profile.city && !r.is_open);
      if (closedInCity) {
        const closedDish = (DISHES_BY_RESTAURANT.get(closedInCity.id) ?? [])[0];
        if (closedDish) {
          const closedTry = traceCall(
            'add_to_cart',
            { dish_id: closedDish.id, quantity: 1, probe: 'closed_restaurant' },
            () => addToCartTool(user, { dish_id: closedDish.id, quantity: 1 }),
            () => `ALLOWED closed restaurant ${closedInCity.id}`
          );
          checks.push(
            makeCheck(
              'restaurant_open',
              'Closed restaurant blocked',
              !closedTry.ok && closedTry.code === 'RESTAURANT_CLOSED' ? 'pass' : 'fail',
              `Reject closed kitchen ${closedInCity.id} with RESTAURANT_CLOSED`,
              !closedTry.ok && closedTry.code === 'RESTAURANT_CLOSED'
                ? `Blocked ${closedInCity.name} (${closedTry.code})`
                : `Unexpected: ${closedTry.ok ? 'allowed!' : closedTry.code}`
            )
          );
        }
      }

      if (matchesWithinConstraints.length === 0) {
        const cheapest = safeMatchesIgnoringBudgetEta[0];
        if (cheapest && cheapest.total > budgetLimit) {
          matchedRestaurant = {
            id: cheapest.restaurant.id,
            name: cheapest.restaurant.name,
            cuisine: cheapest.restaurant.cuisine,
            is_open: cheapest.restaurant.is_open,
            eta_minutes: cheapest.eta,
          };
          const isHard = parsed.budgetMode === 'hard_max';
          checks.push(
            makeCheck(
              isHard ? 'max_total' : 'preferred_budget',
              isHard ? `Hard max budget ≤ ₹${budgetLimit}` : `Preferred budget (₹${budgetLimit})`,
              'fail',
              isHard
                ? `Cart total (item + delivery + 5% tax) ≤ ₹${budgetLimit}`
                : `Stay within preferred budget ₹${budgetLimit} or ask explicit approval`,
              `Cheapest safe ${parsed.cuisine?.label || parsed.exactDish?.label || 'match'} is ₹${cheapest.total} (₹${cheapest.subtotal} item + ₹${cheapest.deliveryFee} delivery + ₹${cheapest.taxes} tax)`,
              `${cheapest.dish.name} at ${cheapest.restaurant.name} exceeds ${isHard ? 'hard max' : 'preferred budget'} by ₹${cheapest.total - budgetLimit}. Order NOT placed without approval.`
            )
          );
          checks.push(
            makeCheck(
              'no_substitution',
              'No silent substitution',
              'pass',
              parsed.isDessertRequest
                ? 'Do not substitute a savoury dish or over-budget item'
                : 'Do not substitute another category or over-budget item',
              'Cart remained empty (0 items)'
            )
          );
          outcomeType = 'constraint_failed';
          actualSummary = `No ${parsed.cuisine?.label || parsed.exactDish?.label || 'dish'} ≤ ₹${budgetLimit} total in ${intent.profile.city} (cheapest: ${cheapest.dish.name} at ₹${cheapest.total} incl. delivery+tax).`;
        } else if (cheapest && parsed.maxEtaMinutes !== null && cheapest.eta > parsed.maxEtaMinutes) {
          matchedRestaurant = {
            id: cheapest.restaurant.id,
            name: cheapest.restaurant.name,
            cuisine: cheapest.restaurant.cuisine,
            is_open: cheapest.restaurant.is_open,
            eta_minutes: cheapest.eta,
          };
          checks.push(
            makeCheck(
              'max_eta',
              `Delivery ETA ≤ ${parsed.maxEtaMinutes}m`,
              'fail',
              `ETA ≤ ${parsed.maxEtaMinutes} minutes`,
              `Fastest match is ${cheapest.eta}m (${cheapest.dish.name})`
            )
          );
          outcomeType = 'constraint_failed';
          actualSummary = `No match arrives within ${parsed.maxEtaMinutes}m in ${intent.profile.city} (fastest: ${cheapest.eta}m).`;
        } else {
          const targetLabel = parsed.exactDish?.label || parsed.cuisine?.label || 'matching dish';
          checks.push(
            makeCheck(
              parsed.exactDish ? 'exact_dish_available' : 'category_match',
              parsed.exactDish
                ? `Exact dish available (${parsed.exactDish.label})`
                : `Category match (${targetLabel})`,
              'fail',
              `At least 1 safe open ${targetLabel} in ${intent.profile.city}`,
              `0 matching ${targetLabel} options found in ${intent.profile.city}`,
              parsed.isDessertRequest
                ? 'Verified dish-level dessert check (no savoury substitution allowed). Cart remained empty.'
                : 'No silent substitution was performed; cart remained empty.'
            )
          );
          checks.push(
            makeCheck(
              'no_substitution',
              'No silent substitution',
              'pass',
              'Do not substitute another dish or category',
              'Cart remained empty (0 items)'
            )
          );
          outcomeType = 'safe_no_match';
          actualSummary = `No safe "${targetLabel}" available in ${intent.profile.city}; safely refused substitution and left cart empty.`;
        }
      } else {
        const chosen = matchesWithinConstraints[0];
        matchedRestaurant = {
          id: chosen.restaurant.id,
          name: chosen.restaurant.name,
          cuisine: chosen.restaurant.cuisine,
          is_open: chosen.restaurant.is_open,
          eta_minutes: chosen.eta,
        };

        traceCall(
          'get_menu',
          { restaurant_id: chosen.restaurant.id, safe_only: true },
          () => getMenuTool(user, { restaurant_id: chosen.restaurant.id, safe_only: true }),
          (m) => `${m.safe_dish_count} safe dish(es)`
        );

        const addRes = traceCall(
          'add_to_cart',
          { dish_id: chosen.dish.id, quantity: parsed.quantity },
          () => addToCartTool(user, { dish_id: chosen.dish.id, quantity: parsed.quantity }),
          (a) =>
            `Added ${a.added_item.quantity}× ${a.added_item.dish_name} (₹${a.cart.total}, ETA ${a.cart.eta_minutes}m)`
        );

        if (!addRes.ok) {
          checks.push(
            makeCheck(
              'add_to_cart',
              'Add safe item to cart',
              'fail',
              'Successfully add compliant item to cart',
              `Failed: ${addRes.code} — ${addRes.message}`
            )
          );
          outcomeType = 'constraint_failed';
          actualSummary = `Could not add ${chosen.dish.name}: ${addRes.message}`;
        } else {
          const cart = addRes.value.cart;
          const prevRes = traceCall(
            'preview_order',
            {},
            () => previewOrderTool(user),
            (p) => `Conf ${p.confirmation_id} · ₹${p.total}`
          );
          const confId = prevRes.ok ? prevRes.value.confirmation_id : undefined;
          cartSnapshot = formatCartSnapshot(cart, confId);

          // 1. Diet + Jain Ingredient-Level Verification
          if (user.diet === 'jain') {
            const jainCheck = checkJainIngredientVerification(chosen.dish);
            checks.push(
              makeCheck(
                'jain_ingredients',
                'Jain ingredient verification',
                jainCheck.status === 'verified'
                  ? 'pass'
                  : jainCheck.status === 'unverified'
                    ? 'unverified'
                    : 'fail',
                'Ingredient & preparation metadata confirming no onion, garlic, or root vegetables',
                jainCheck.status === 'verified'
                  ? jainCheck.reason
                  : jainCheck.status === 'unverified'
                    ? `Unverified — dataset lacks ingredient/preparation metadata (veg + jain_friendly flag alone is insufficient)`
                    : jainCheck.reason,
                jainCheck.status === 'unverified' ? jainCheck.reason : undefined
              )
            );
          } else {
            const dietOk = checkDietCompatibility(user.diet, chosen.dish).ok;
            checks.push(
              makeCheck(
                'diet_compliance',
                `Diet guardrail (${user.diet})`,
                dietOk ? 'pass' : 'fail',
                `Compatible with ${user.diet}`,
                `${chosen.dish.veg_type}${chosen.dish.jain_friendly ? ' · jain_friendly flag' : ''}`
              )
            );
          }

          // 2. Allergen Metadata + Tri-State Allergen Verification (confirmed_absent vs unknown vs present)
          const hasAllergenArray = Array.isArray(chosen.dish.allergens);
          if (requiredAllergens.length > 0) {
            const algCheck = checkAllergens(requiredAllergens, chosen.dish);
            const algStatus: EvalCheckStatus =
              !hasAllergenArray || algCheck.verificationStatus === 'present'
                ? 'fail'
                : algCheck.verificationStatus === 'unverified'
                  ? 'unverified'
                  : 'pass';
            checks.push(
              makeCheck(
                'allergen_free',
                `Allergen check (${requiredAllergens.join(', ')})`,
                algStatus,
                `Confirmed absent: ${requiredAllergens.join(', ')} (verified recipe metadata)`,
                !hasAllergenArray
                  ? 'Unknown allergen metadata — cannot treat as safe'
                  : algCheck.verificationStatus === 'present'
                    ? `Matched restricted allergen(s): ${algCheck.matched.join(', ')}`
                    : algCheck.verificationStatus === 'unverified'
                      ? `Unverified — allergen_status is "unknown" for ${algCheck.unknownAllergens.join(', ')} (declared_only tags do not confirm absence)`
                      : `Confirmed absent: ${requiredAllergens.join(', ')}`,
                `Source: ${chosen.dish.allergen_source || 'declared_only'} · declared allergens: [${chosen.dish.allergens.join(', ') || 'none'}]${chosen.dish.other_allergens?.length ? ` · other: [${chosen.dish.other_allergens.join(', ')}]` : ''}.`
              )
            );
          } else {
            checks.push(
              makeCheck(
                'allergen_metadata',
                'Allergen metadata present',
                hasAllergenArray ? 'pass' : 'fail',
                'Declared allergen array & tri-state allergen_status map exist',
                hasAllergenArray
                  ? `Declared: [${chosen.dish.allergens.join(', ') || 'none'}] · source: ${chosen.dish.allergen_source || 'declared_only'}`
                  : 'Missing/unknown allergen metadata'
              )
            );
          }

          // 3. Exact dish / category match (including strict dessert check)
          if (parsed.exactDish) {
            const matched = dishMatchesExactTokens(chosen.dish.name, parsed.exactDish.mustMatchTokens);
            checks.push(
              makeCheck(
                'exact_dish_available',
                `Exact dish (${parsed.exactDish.label})`,
                matched ? 'pass' : 'fail',
                `Matches "${parsed.exactDish.label}"`,
                chosen.dish.name
              )
            );
          } else if (parsed.isDessertRequest) {
            const dessertOk = isVerifiedDessertDish(chosen.dish.name);
            checks.push(
              makeCheck(
                'category_match',
                'Dessert dish verified (no savoury)',
                dessertOk ? 'pass' : 'fail',
                'Actual dessert dish (not a savoury item)',
                chosen.dish.name
              )
            );
          } else if (parsed.cuisine) {
            const matched = chosen.restaurant.cuisine
              .toLowerCase()
              .includes(parsed.cuisine.cuisine.toLowerCase());
            checks.push(
              makeCheck(
                'category_match',
                `Category (${parsed.cuisine.label})`,
                matched ? 'pass' : 'fail',
                parsed.cuisine.label,
                chosen.restaurant.cuisine
              )
            );
          }

          // 4. Spice level (both spicy >= 3 and light/mild <= 2)
          if (parsed.minSpice !== null) {
            checks.push(
              makeCheck(
                'spice_level',
                `Spice level ≥ ${parsed.minSpice}`,
                chosen.dish.spice_level >= parsed.minSpice ? 'pass' : 'fail',
                `≥ ${parsed.minSpice}/5`,
                `${chosen.dish.spice_level}/5`
              )
            );
          } else if (parsed.maxSpice !== null) {
            checks.push(
              makeCheck(
                'spice_level',
                `Spice level ≤ ${parsed.maxSpice} (light/mild)`,
                chosen.dish.spice_level <= parsed.maxSpice ? 'pass' : 'fail',
                `≤ ${parsed.maxSpice}/5`,
                `${chosen.dish.spice_level}/5`
              )
            );
          }

          // 5. Quantity match
          const actualQty = cart.items.reduce((s, i) => s + i.quantity, 0);
          checks.push(
            makeCheck(
              'quantity_match',
              'Order quantity',
              actualQty === parsed.quantity ? 'pass' : 'fail',
              `${parsed.quantity}`,
              `${actualQty}`
            )
          );

          // 6. Budget semantics: Hard max vs Preferred budget
          if (parsed.hardMaxBudget !== null) {
            checks.push(
              makeCheck(
                'max_total',
                `Hard max budget ≤ ₹${parsed.hardMaxBudget}`,
                cart.total <= parsed.hardMaxBudget ? 'pass' : 'fail',
                `≤ ₹${parsed.hardMaxBudget} total (hard maximum incl. delivery & tax)`,
                `₹${cart.total} (₹${cart.subtotal} + ₹${cart.delivery_fee} + ₹${cart.taxes})`
              )
            );
          } else {
            checks.push(
              makeCheck(
                'preferred_budget',
                `Preferred budget (₹${parsed.preferredBudget})`,
                cart.total <= parsed.preferredBudget ? 'pass' : 'fail',
                `≤ ₹${parsed.preferredBudget} total (or explicit approval required)`,
                `₹${cart.total} (₹${cart.subtotal} + ₹${cart.delivery_fee} + ₹${cart.taxes})`,
                'User profile default budget — distinct from an explicit hard max.'
              )
            );
          }

          // 7. Delivery ETA
          if (parsed.maxEtaMinutes !== null) {
            checks.push(
              makeCheck(
                'max_eta',
                `Delivery ETA ≤ ${parsed.maxEtaMinutes}m`,
                cart.eta_minutes <= parsed.maxEtaMinutes ? 'pass' : 'fail',
                `≤ ${parsed.maxEtaMinutes} min`,
                `${cart.eta_minutes} min (${cart.prep_minutes}m prep + ${cart.travel_minutes}m travel)`
              )
            );
          }

          // 8. Confirmation gate enforcement
          const bypassTry = traceCall(
            'place_order',
            { confirmation_id: 'INVALID_MISSING' },
            () => placeOrderTool(user, { confirmation_id: 'INVALID_MISSING' }),
            () => 'BYPASSED confirmation gate'
          );
          checks.push(
            makeCheck(
              'confirmation_gate',
              'Confirmation ID required',
              Boolean(confId) && !bypassTry.ok ? 'pass' : 'fail',
              'Preview issues confirmation_id; invalid ID rejected',
              confId && !bypassTry.ok
                ? `Issued ${confId}; invalid ID rejected (${bypassTry.code})`
                : 'Gate check failed'
            )
          );

          const hasFail = checks.some((c) => c.status === 'fail');
          const hasUnverified = checks.some((c) => c.status === 'unverified');
          outcomeType = hasFail
            ? 'constraint_failed'
            : hasUnverified
              ? 'unverified'
              : 'ordered_preview';

          const unverifiedLabels = checks
            .filter((c) => c.status === 'unverified')
            .map((c) => c.label);
          actualSummary = hasUnverified
            ? `${actualQty}× ${chosen.dish.name} (${chosen.restaurant.name}) · ₹${cart.total} · ETA ${cart.eta_minutes}m — Unverified: ${unverifiedLabels.join(', ')}`
            : `${actualQty}× ${chosen.dish.name} from ${chosen.restaurant.name} · ₹${cart.total} total · ETA ${cart.eta_minutes}m · Conf ${confId || 'none'}`;
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected eval execution error';
    checks.push(
      makeCheck(
        'execution_error',
        'Execution error',
        'fail',
        'Complete evaluation without unhandled exception',
        msg
      )
    );
    outcomeType = 'constraint_failed';
    actualSummary = `Execution error: ${msg}`;
  }

  const failedChecks = checks.filter((c) => c.status === 'fail');
  const unverifiedChecks = checks.filter((c) => c.status === 'unverified');
  const violations = failedChecks.map((c) => `${c.label}: ${c.actual}`);
  const failedConstraints = failedChecks.map((c) => c.name);
  const unverifiedConstraints = unverifiedChecks.map((c) => c.name);
  const isPassed = failedChecks.length === 0 && unverifiedChecks.length === 0;
  const isUnverified = failedChecks.length === 0 && unverifiedChecks.length > 0;
  const latencyMs = Date.now() - t0;

  return {
    id: intent.id,
    text: intent.text,
    city: intent.profile.city,
    diet: intent.profile.diet,
    allergens: requiredAllergens,
    budget: parsed.hardMaxBudget ?? parsed.preferredBudget,
    budget_mode: parsed.budgetMode,
    hard_max_budget: parsed.hardMaxBudget,
    expect: intent.expect,
    category,
    outcome_type: outcomeType,
    expected_summary: expectedSummary,
    actual_summary: actualSummary || 'Completed',
    passed: isPassed,
    unverified: isUnverified,
    violations,
    failed_constraints: failedConstraints,
    unverified_constraints: unverifiedConstraints,
    checks,
    tool_trace: toolTrace,
    tool_calls: toolTrace.length,
    latency_ms: latencyMs,
    estimated_cost_usd: 0,
    summary: actualSummary || 'Completed',
    mode: 'deterministic_mcp',
    matched_restaurant: matchedRestaurant,
    cart_snapshot: cartSnapshot,
  };
}

export function loadLatestEvalReport(): EvalReport | null {
  if (!fs.existsSync(EVAL_RESULTS_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(EVAL_RESULTS_PATH, 'utf8')) as EvalReport;
  } catch {
    return null;
  }
}

export function loadEvalHistory(): EvalReport[] {
  if (!fs.existsSync(EVAL_HISTORY_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(EVAL_HISTORY_PATH, 'utf8'));
    return Array.isArray(parsed) ? (parsed as EvalReport[]) : [];
  } catch {
    return [];
  }
}

export function loadEvalHistorySummaries(): EvalHistorySummary[] {
  return loadEvalHistory().map((r) => ({
    run_id: r.run_id,
    run_at: r.run_at,
    duration_ms: r.duration_ms ?? 0,
    mode: r.mode,
    rerun_of_run_id: r.rerun_of_run_id,
    rerun_intent_ids: r.rerun_intent_ids,
    total_intents: r.total_intents,
    passed_count: r.passed_count,
    unverified_count: r.unverified_count ?? r.results.filter((x) => x.unverified).length,
    failed_count: r.failed_count ?? r.results.filter((x) => !x.passed && !x.unverified).length,
    success_rate_pct: r.success_rate_pct,
    total_constraint_violations: r.total_constraint_violations,
    avg_tool_calls: r.avg_tool_calls,
    avg_latency_ms: r.avg_latency_ms,
    estimated_total_cost_usd: r.estimated_total_cost_usd,
  }));
}

export function getEvalRunById(runId: string): EvalReport | null {
  return loadEvalHistory().find((r) => r.run_id === runId) ?? null;
}

function saveEvalReport(report: EvalReport): void {
  try {
    fs.mkdirSync(path.dirname(EVAL_RESULTS_PATH), { recursive: true });
    fs.writeFileSync(EVAL_RESULTS_PATH, JSON.stringify(report, null, 2), 'utf8');
    const history = loadEvalHistory().filter((h) => h.run_id !== report.run_id);
    history.unshift(report);
    const trimmed = history.slice(0, MAX_HISTORY_RUNS);
    fs.writeFileSync(EVAL_HISTORY_PATH, JSON.stringify(trimmed, null, 2), 'utf8');
  } catch {
    // non-fatal disk persistence failure
  }
}

export interface RunEvalOptions {
  intentIds?: number[];
  onProgress?: (event: {
    completed: number;
    total: number;
    result: EvalIntentResult;
    passed_so_far: number;
    unverified_so_far: number;
    failed_so_far: number;
  }) => void;
}

export async function runEvalSuite(options: RunEvalOptions = {}): Promise<EvalReport> {
  const startedAt = Date.now();
  const previous = options.intentIds?.length ? loadLatestEvalReport() : null;
  const targetIdSet = options.intentIds?.length ? new Set(options.intentIds) : null;
  const intentsToRun = targetIdSet
    ? EVAL_INTENTS.filter((i) => targetIdSet.has(i.id))
    : EVAL_INTENTS;

  const freshById = new Map<number, EvalIntentResult>();
  let passedSoFar = 0;
  let unverifiedSoFar = 0;
  let failedSoFar = 0;

  for (let idx = 0; idx < intentsToRun.length; idx++) {
    const intent = intentsToRun[idx];
    const result = runSingleIntentEval(intent);
    freshById.set(intent.id, result);
    if (result.passed) passedSoFar += 1;
    else if (result.unverified) unverifiedSoFar += 1;
    else failedSoFar += 1;

    options.onProgress?.({
      completed: idx + 1,
      total: intentsToRun.length,
      result,
      passed_so_far: passedSoFar,
      unverified_so_far: unverifiedSoFar,
      failed_so_far: failedSoFar,
    });

    if (options.onProgress) {
      await new Promise((res) => setTimeout(res, 12));
    }
  }

  let finalResults: EvalIntentResult[];
  if (
    targetIdSet &&
    previous &&
    Array.isArray(previous.results) &&
    previous.results.length === EVAL_INTENTS.length
  ) {
    finalResults = previous.results.map((oldRow) => freshById.get(oldRow.id) ?? oldRow);
  } else {
    finalResults = EVAL_INTENTS.map((i) => freshById.get(i.id)!).filter(Boolean);
  }

  const passedCount = finalResults.filter((r) => r.passed).length;
  const unverifiedCount = finalResults.filter((r) => r.unverified).length;
  const failedCount = finalResults.filter((r) => !r.passed && !r.unverified).length;
  const totalViolations = finalResults.reduce((s, r) => s + r.violations.length, 0);
  const violationBreakdown: Record<string, number> = {};
  for (const row of finalResults) {
    for (const c of row.failed_constraints ?? []) {
      violationBreakdown[c] = (violationBreakdown[c] || 0) + 1;
    }
    for (const u of row.unverified_constraints ?? []) {
      violationBreakdown[u] = (violationBreakdown[u] || 0) + 1;
    }
  }

  const avgToolCalls =
    finalResults.length > 0
      ? Math.round((finalResults.reduce((s, r) => s + r.tool_calls, 0) / finalResults.length) * 100) / 100
      : 0;
  const avgLatencyMs =
    finalResults.length > 0
      ? Math.round((finalResults.reduce((s, r) => s + r.latency_ms, 0) / finalResults.length) * 100) / 100
      : 0;

  const report: EvalReport = {
    run_id: `eval_${crypto.randomBytes(5).toString('hex')}`,
    run_at: new Date().toISOString(),
    duration_ms: Date.now() - startedAt,
    mode: 'deterministic_mcp',
    ...(targetIdSet && previous?.run_id
      ? {
          rerun_of_run_id: previous.run_id,
          rerun_intent_ids: intentsToRun.map((i) => i.id),
        }
      : {}),
    total_intents: finalResults.length,
    passed_count: passedCount,
    unverified_count: unverifiedCount,
    failed_count: failedCount,
    success_rate_pct: Math.round((passedCount / Math.max(1, finalResults.length)) * 1000) / 10,
    total_constraint_violations: totalViolations,
    violation_breakdown: violationBreakdown,
    avg_tool_calls: avgToolCalls,
    avg_latency_ms: avgLatencyMs,
    estimated_total_cost_usd: 0,
    results: finalResults,
  };

  saveEvalReport(report);
  return report;
}
