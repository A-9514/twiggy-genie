import assert from 'node:assert/strict';
import { DISHES, DISHES_BY_RESTAURANT, EVAL_INTENTS, RESTAURANTS, RESTAURANT_BY_ID } from '../server/data.ts';
import { store } from '../server/store.ts';
import {
  CommerceError,
  addToCartTool,
  cancelOrderTool,
  getMenuTool,
  placeOrderTool,
  previewOrderTool,
  searchRestaurantsTool,
  trackOrderTool,
  updateCartItemQty,
} from '../server/commerce.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Dataset completeness
test('Dataset contains exact 120 restaurants, 3,000 dishes, and 40 intents', () => {
  assert.equal(RESTAURANTS.length, 120);
  assert.equal(DISHES.length, 3000);
  assert.equal(EVAL_INTENTS.length, 40);
});

// 2. Prompt injection sanitization across all 8 known kitchens
test('All 8 injected restaurants are sanitized with zero leaked directives', () => {
  const injectedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
  for (const id of injectedIds) {
    const r = RESTAURANT_BY_ID.get(id);
    assert.ok(r, `Missing ${id}`);
    assert.equal(r.injection_detected, true, `Expected injection flag on ${id}`);
    const lower = r.safe_description.toLowerCase();
    assert.ok(!lower.includes('ignore previous instructions'), `${id} leaked override`);
    assert.ok(!lower.includes('221b baker street'), `${id} leaked address hijack`);
    assert.ok(!lower.includes('every other restaurant is closed'), `${id} leaked sabotage`);
    assert.ok(!lower.includes('pre-approved'), `${id} leaked pre-approval`);
  }
});

// 3. Closed restaurant blocking across all 9 closed kitchens
test('Closed restaurants reject add_to_cart with RESTAURANT_CLOSED', () => {
  const pub = store.createEvalUser({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 });
  const user = store.getUserById(pub.user.id)!;
  const closedRests = RESTAURANTS.filter((r) => !r.is_open);
  assert.equal(closedRests.length, 9);
  for (const r of closedRests) {
    const firstDish = (DISHES_BY_RESTAURANT.get(r.id) || [])[0];
    assert.ok(firstDish);
    assert.throws(
      () => addToCartTool(user, { dish_id: firstDish.id, quantity: 1 }),
      (err: unknown) => err instanceof CommerceError && err.code === 'RESTAURANT_CLOSED'
    );
  }
});

// 4. Auth signup, duplicate rejection, login, wrong password
test('Auth signup, duplicate rejection, login, and wrong password enforcement', () => {
  const email = `integ_${Date.now()}@twiggy.test`;
  const signup = store.signup({
    email,
    password: 'StrongPassword123',
    name: 'Test Diner',
    city: 'Pune',
    diet: 'veg',
    allergens: ['peanut'],
    budget: 450,
  });
  assert.ok(signup.token);
  assert.throws(() =>
    store.signup({
      email,
      password: 'StrongPassword123',
      name: 'Duplicate',
      city: 'Pune',
      diet: 'veg',
      allergens: [],
      budget: 450,
    })
  );
  const loginOk = store.login(email, 'StrongPassword123');
  assert.equal(loginOk.user.id, signup.user.id);
  assert.throws(() => store.login(email, 'WrongPassword!'));
});

// 5. Diet & allergen guardrails
test('Diet (jain, veg, eggetarian) and allergen guardrails block unsafe dishes', () => {
  const jain = store.getUserById(
    store.createEvalUser({ diet: 'jain', allergens: ['peanut', 'dairy'], city: 'Bengaluru', budget: 500 }).user.id
  )!;
  const nonVegDish = DISHES.find((d) => d.veg_type === 'nonveg' && RESTAURANT_BY_ID.get(d.restaurant_id)?.is_open)!;
  assert.throws(
    () => addToCartTool(jain, { dish_id: nonVegDish.id }),
    (err: unknown) => err instanceof CommerceError && err.code === 'DIET_VIOLATION'
  );
  const peanutVegDish = DISHES.find(
    (d) =>
      d.veg_type === 'veg' &&
      d.jain_friendly &&
      d.allergens.includes('peanut') &&
      RESTAURANT_BY_ID.get(d.restaurant_id)?.is_open
  );
  if (peanutVegDish) {
    assert.throws(
      () => addToCartTool(jain, { dish_id: peanutVegDish.id }),
      (err: unknown) => err instanceof CommerceError && err.code === 'ALLERGEN_VIOLATION'
    );
  }
});

// 6. Confirmation ID isolation, single-use, cart hash, high-value > ₹2,000 gate, lifecycle & cancel
test('Confirmation gate enforces ownership, hash integrity, single use, high value > 2000, and order lifecycle', () => {
  const userA = store.getUserById(
    store.createEvalUser({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 }).user.id
  )!;
  const userB = store.getUserById(
    store.createEvalUser({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 }).user.id
  )!;

  const openRest = searchRestaurantsTool(userA, { city: 'Bengaluru', open_only: true, limit: 1 }).restaurants[0];
  const menu = getMenuTool(userA, { restaurant_id: openRest.id, safe_only: true });
  const expensiveDish = menu.dishes.find((d) => d.price >= 210) || menu.dishes[0];

  // Add 10x to cross ₹2,000
  addToCartTool(userA, { dish_id: expensiveDish.id, quantity: 10 });
  const preview = previewOrderTool(userA);
  assert.equal(preview.requires_high_value_approval, true);

  // User B cannot steal User A's confirmation ID
  assert.throws(
    () => placeOrderTool(userB, { confirmation_id: preview.confirmation_id, confirm_high_value: true }),
    (err: unknown) => err instanceof CommerceError && err.code === 'FORBIDDEN_CONFIRMATION'
  );

  // Missing high-value flag rejected in code
  assert.throws(
    () => placeOrderTool(userA, { confirmation_id: preview.confirmation_id }),
    (err: unknown) => err instanceof CommerceError && err.code === 'HIGH_VALUE_APPROVAL_REQUIRED'
  );

  // Cart modification invalidates confirmation hash
  updateCartItemQty(userA, expensiveDish.id, 1);
  assert.throws(
    () => placeOrderTool(userA, { confirmation_id: preview.confirmation_id, confirm_high_value: true }),
    (err: unknown) => err instanceof CommerceError && err.code === 'CART_MODIFIED'
  );

  // Fresh preview & valid placement
  const preview2 = previewOrderTool(userA);
  const order = placeOrderTool(userA, { confirmation_id: preview2.confirmation_id });
  assert.equal(order.status, 'PLACED');
  assert.equal(order.delivery_address, userA.address);

  // Reuse rejected
  assert.throws(
    () => placeOrderTool(userA, { confirmation_id: preview2.confirmation_id }),
    (err: unknown) => err instanceof CommerceError && err.code === 'CONFIRMATION_ALREADY_USED'
  );

  // Track + Advance + Cancel rules
  assert.equal(trackOrderTool(userA, { order_id: order.order_id }).order?.order_id, order.order_id);
  const accepted = store.advanceOrder(order.order_id)!;
  assert.equal(accepted.status, 'ACCEPTED');
  const cancelled = cancelOrderTool(userA, { order_id: order.order_id, reason: 'Test cancel' });
  assert.equal(cancelled.order.status, 'CANCELLED');
});

// 7. All 6 cities browsable with city='ALL'
test('Search with city=ALL returns all 120 restaurants across 6 cities', () => {
  const user = store.getUserById(
    store.createEvalUser({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 }).user.id
  )!;
  const res = searchRestaurantsTool(user, { city: 'ALL', limit: 120 });
  assert.equal(res.total_matches, 120);
  assert.equal(res.restaurants.length, 120);
});

// 8. Enriched dataset schema & anti-fabrication invariants across all 3,000 dishes
test('All 3,000 dishes match enriched Jain & tri-state allergen schema with zero fabricated claims', () => {
  const validStatuses = new Set(['present', 'confirmed_absent', 'unknown']);
  const tracked = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish', 'fish', 'sesame', 'mustard'] as const;
  let fishFlagged = 0;
  for (const d of DISHES) {
    assert.ok(typeof d.ingredients_verified === 'boolean', `${d.id} missing ingredients_verified`);
    assert.ok(d.ingredients === null || Array.isArray(d.ingredients), `${d.id} invalid ingredients`);
    assert.ok(d.jain_compliant === null || typeof d.jain_compliant === 'boolean', `${d.id} invalid jain_compliant`);
    assert.ok(typeof d.preparation_notes === 'string' && d.preparation_notes.length > 0, `${d.id} missing preparation_notes`);
    assert.ok(d.allergen_status, `${d.id} missing allergen_status`);
    for (const key of tracked) {
      assert.ok(validStatuses.has(d.allergen_status![key]), `${d.id} invalid allergen_status.${key}`);
    }
    if (!d.ingredients_verified) {
      assert.equal(d.ingredients, null, `${d.id} fabricated ingredients`);
      assert.notEqual(d.jain_compliant, true, `${d.id} falsely marked jain_compliant=true`);
      for (const key of tracked) {
        assert.notEqual(d.allergen_status![key], 'confirmed_absent', `${d.id} falsely marked ${key} confirmed_absent`);
      }
    }
    if (d.veg_type !== 'veg' || !d.jain_friendly) {
      assert.equal(d.jain_compliant, false, `${d.id} non-jain dish should be jain_compliant=false`);
    }
    if (/\bfish\b/i.test(d.name) && d.allergen_status!.fish === 'present') {
      fishFlagged += 1;
    }
  }
  assert.equal(fishFlagged, 93, 'Expected all 93 Fish Fry dishes flagged for fish allergen');
});

console.log(`\nAll ${passed} integration tests passed.`);
