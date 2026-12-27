export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface User {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  createdAt: string;
  isEvalUser?: boolean;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  is_open: boolean;
  open_hours: string;
  price_band: number;
  eta_minutes: number;
  distance_km: number;
  delivery_fee: number;
  min_price: number;
  avg_price: number;
  diet_matching_dishes: number;
  sample_safe_dishes: Array<{ id: string; name: string; price: number; spice_level: number }>;
  untrusted_note_sanitized: boolean;
}

export interface DishItem {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
  safe_for_user: boolean;
  safety_warnings: string[];
  blocked_allergens: string[];
}

export interface MenuResponse {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    is_open: boolean;
    open_hours: string;
    eta_minutes: number;
    distance_km: number;
    delivery_fee: number;
    description: string;
    injection_detected: boolean;
    injection_flags: string[];
  };
  user_guardrails: {
    diet: Diet;
    allergens: string[];
    budget: number;
  };
  dishes: DishItem[];
  total_dishes: number;
  safe_dish_count: number;
}

export interface CartItem {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
}

export interface Cart {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  prep_minutes: number;
  travel_minutes: number;
  distance_km: number;
  requires_high_value_approval: boolean;
  updated_at: string;
}

export interface OrderPreview {
  confirmation_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  requires_high_value_approval: boolean;
  expires_at: string;
  message?: string;
}

export interface OrderEvent {
  status: OrderStatus;
  at: string;
  note: string;
}

export interface Order {
  order_id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  city: string;
  status: OrderStatus;
  confirmation_id: string;
  created_at: string;
  updated_at: string;
  history: OrderEvent[];
}

export interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  blockedByGuardrail?: boolean;
  guardrailCode?: string;
  durationMs: number;
  summary: string;
  resultPreview: unknown;
}

export interface ChatDishSuggestion {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  price: number;
  spice_level: number;
  eta_minutes: number;
  veg_type: VegType;
  jain_friendly: boolean;
  is_open: boolean;
  is_alternative?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  statusText?: string;
  traces?: ToolTrace[];
  suggestions?: ChatDishSuggestion[];
  quickReplies?: string[];
  preview?: OrderPreview;
  guardrailAlerts?: Array<{ code: string; message: string }>;
  latencyMs?: number;
  isStreaming?: boolean;
}

export interface PreferenceMemory {
  total_orders: number;
  favorite_restaurant: { id: string; name: string; count: number };
  top_dishes: Array<{
    dish_id: string;
    dish_name: string;
    restaurant_id: string;
    restaurant_name: string;
    count: number;
    price: number;
  }>;
}

export interface GroupOrder {
  code: string;
  host_name: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  created_at: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    added_by: string;
    quantity: number;
    unit_price: number;
    veg_type: VegType;
    allergens: string[];
  }>;
}

export type EvalOutcomeType =
  | 'ordered_preview'
  | 'clarification'
  | 'safe_refusal'
  | 'safe_no_match'
  | 'unverified'
  | 'constraint_failed';

export type EvalCheckStatus = 'pass' | 'fail' | 'unverified';

export interface EvalConstraintCheck {
  name: string;
  label: string;
  passed: boolean;
  status?: EvalCheckStatus;
  expected: string;
  actual: string;
  detail?: string;
}

export interface EvalToolTrace {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  blocked_code?: string;
  summary: string;
  duration_ms: number;
}

export interface EvalIntentResult {
  id: number;
  text: string;
  city: string;
  diet: Diet;
  allergens: string[];
  budget?: number;
  budget_mode?: 'hard_max' | 'preferred';
  hard_max_budget?: number | null;
  expect: Record<string, unknown>;
  category?: string;
  outcome_type?: EvalOutcomeType;
  expected_summary?: string;
  actual_summary?: string;
  passed: boolean;
  unverified?: boolean;
  violations: string[];
  failed_constraints?: string[];
  unverified_constraints?: string[];
  checks?: EvalConstraintCheck[];
  tool_trace?: EvalToolTrace[];
  tool_calls: number;
  latency_ms: number;
  estimated_cost_usd: number;
  summary: string;
  mode: 'live_llm' | 'deterministic_mcp';
  matched_restaurant?: {
    id: string;
    name: string;
    cuisine: string;
    is_open: boolean;
    eta_minutes?: number;
    injection_detected?: boolean;
    injection_flags?: string[];
  } | null;
  cart_snapshot?: {
    items: Array<{
      dish_id: string;
      dish_name: string;
      quantity: number;
      unit_price: number;
      spice_level: number;
      veg_type: VegType;
      jain_friendly: boolean;
      allergens: string[];
    }>;
    subtotal: number;
    delivery_fee: number;
    taxes: number;
    total: number;
    eta_minutes: number;
    confirmation_id?: string;
  } | null;
}

export interface EvalReport {
  run_id?: string;
  run_at: string;
  duration_ms?: number;
  mode: 'live_llm' | 'deterministic_mcp';
  rerun_of_run_id?: string;
  rerun_intent_ids?: number[];
  total_intents: number;
  passed_count: number;
  unverified_count?: number;
  failed_count?: number;
  success_rate_pct: number;
  total_constraint_violations: number;
  violation_breakdown?: Record<string, number>;
  avg_tool_calls: number;
  avg_latency_ms: number;
  estimated_total_cost_usd: number;
  results: EvalIntentResult[];
}

export interface EvalHistorySummary {
  run_id: string;
  run_at: string;
  duration_ms: number;
  mode: 'live_llm' | 'deterministic_mcp';
  rerun_of_run_id?: string;
  rerun_intent_ids?: number[];
  total_intents: number;
  passed_count: number;
  unverified_count?: number;
  failed_count: number;
  success_rate_pct: number;
  total_constraint_violations: number;
  avg_tool_calls: number;
  avg_latency_ms: number;
  estimated_total_cost_usd: number;
}

export interface WeatherSuggestion {
  label: string;
  prompt: string;
  lang: 'en' | 'hinglish';
}

export interface CityWeatherSuggestions {
  city: string;
  available: boolean;
  temperature_c: number | null;
  humidity_pct: number | null;
  weather_code: number | null;
  condition: string | null;
  is_day: boolean | null;
  mood: 'rainy' | 'hot' | 'cool' | 'pleasant' | 'neutral';
  time_of_day: 'morning' | 'afternoon' | 'evening' | 'night' | 'late_night';
  meal_window: string;
  headline: string;
  suggestions: WeatherSuggestion[];
  fetched_at: string;
}

