import type {
  Cart,
  CityWeatherSuggestions,
  Diet,
  EvalHistorySummary,
  EvalReport,
  GroupOrder,
  MenuResponse,
  Order,
  OrderPreview,
  PreferenceMemory,
  RestaurantSummary,
  User,
} from '../types.ts';

let activeToken: string | null = null;

export function setAuthToken(token: string | null): void {
  activeToken = token;
}

export function getAuthToken(): string | null {
  return activeToken;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }
  const res = await fetch(path, { ...init, headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body?.error || `Request failed (${res.status})`) as Error & {
      code?: string;
      status?: number;
      details?: unknown;
    };
    err.code = body?.code;
    err.status = res.status;
    err.details = body?.details;
    throw err;
  }
  return body as T;
}

export const api = {
  bootstrapDemo: () => request<{ token: string; user: User }>('/api/auth/demo', { method: 'POST' }),
  signup: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    address?: string;
    diet: Diet;
    allergens: string[];
    budget: number;
  }) => request<{ token: string; user: User }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),
  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  me: () =>
    request<{ user: User; cart: Cart; memory: PreferenceMemory | null }>('/api/auth/me'),
  updateProfile: (patch: Partial<User>) =>
    request<{ user: User }>('/api/profile', { method: 'PUT', body: JSON.stringify(patch) }),

  meta: () =>
    request<{
      cities: string[];
      cuisines: string[];
      allergens: string[];
      restaurant_count: number;
      closed_restaurant_count?: number;
      injected_restaurant_count?: number;
      dish_count: number;
      intent_count: number;
    }>('/api/meta'),

  restaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== false) {
        qs.set(k, String(v));
      }
    }
    return request<{ total_matches: number; restaurants: RestaurantSummary[] }>(
      `/api/restaurants?${qs.toString()}`
    );
  },

  menu: (restaurantId: string, safeOnly = false) =>
    request<MenuResponse>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${safeOnly ? '?safe_only=true' : ''}`
    ),

  getCart: () => request<{ cart: Cart }>('/api/cart'),
  addToCart: (dishId: string, quantity = 1, replaceCart = false) =>
    request<{ cart: Cart; warnings: string[] }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id: dishId, quantity, replace_cart: replaceCart }),
    }),
  updateCartQty: (dishId: string, quantity: number) =>
    request<{ cart: Cart }>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  clearCart: () => request<{ cart: Cart }>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => request<OrderPreview>('/api/orders/preview', { method: 'POST' }),
  placeOrder: (confirmationId: string, confirmHighValue = false) =>
    request<{ order: Order }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id: confirmationId, confirm_high_value: confirmHighValue }),
    }),
  orders: () => request<{ orders: Order[] }>('/api/orders'),
  cancelOrder: (orderId: string, reason?: string) =>
    request<{ order: Order }>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  listGroupOrders: (city?: string) =>
    request<{ groups: GroupOrder[] }>(
      `/api/group-orders${city ? `?city=${encodeURIComponent(city)}` : ''}`
    ),
  createGroupOrder: (restaurantId: string) =>
    request<{ group: GroupOrder }>('/api/group-orders', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id: restaurantId }),
    }),
  getGroupOrder: (code: string) =>
    request<{ group: GroupOrder }>(`/api/group-orders/${encodeURIComponent(code)}`),
  addGroupOrderItem: (code: string, dishId: string, addedBy: string, quantity = 1) =>
    request<{ group: GroupOrder }>(`/api/group-orders/${encodeURIComponent(code)}/items`, {
      method: 'POST',
      body: JSON.stringify({ dish_id: dishId, added_by: addedBy, quantity }),
    }),
  mergeGroupOrder: (code: string) =>
    request<{
      cart: Cart;
      added_count: number;
      skipped: Array<{ dish_name: string; added_by: string; reason: string }>;
    }>(`/api/group-orders/${encodeURIComponent(code)}/merge`, { method: 'POST' }),

  weather: (city: string) =>
    request<CityWeatherSuggestions>(`/api/weather?city=${encodeURIComponent(city)}`),

  speak: (text: string) =>
    request<{ audioBase64: string; mimeType: string }>('/api/agent/speak', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),

  evalToken: (profile: { diet: Diet; allergens: string[]; city: string; budget: number }) =>
    request<{ token: string; user: User }>('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify(profile),
    }),

  testMcpTool: (tool: string, args: Record<string, unknown>) =>
    request<{
      ok: boolean;
      blocked_by_guardrail?: boolean;
      code?: string;
      error?: string;
      duration_ms?: number;
      result?: unknown;
    }>('/api/mcp/test-tool', {
      method: 'POST',
      body: JSON.stringify({ tool, args }),
    }),

  latestEvals: () => request<EvalReport | null>('/api/evals/latest'),
  evalHistory: () => request<{ runs: EvalHistorySummary[] }>('/api/evals/history'),
  evalRunById: (runId: string) =>
    request<EvalReport>(`/api/evals/runs/${encodeURIComponent(runId)}`),
  runEvals: (intentIds?: number[]) =>
    request<EvalReport>('/api/evals/run', {
      method: 'POST',
      body: JSON.stringify(intentIds?.length ? { intent_ids: intentIds } : {}),
    }),
  runEvalsStream: async (
    opts: {
      intentIds?: number[];
      onProgress?: (ev: {
        completed: number;
        total: number;
        intent_id: number;
        intent_text: string;
        city: string;
        passed: boolean;
        unverified?: boolean;
        passed_so_far: number;
        unverified_so_far?: number;
        failed_so_far: number;
      }) => void;
    } = {}
  ): Promise<EvalReport> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (activeToken) {
      headers.Authorization = `Bearer ${activeToken}`;
    }
    const res = await fetch('/api/evals/run-stream', {
      method: 'POST',
      headers,
      body: JSON.stringify(opts.intentIds?.length ? { intent_ids: opts.intentIds } : {}),
    });
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.error || `Evaluation stream failed (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalReport: EvalReport | null = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        const line = block.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        const payload = JSON.parse(line.slice(5).trim());
        if (payload.type === 'progress') {
          opts.onProgress?.(payload);
        } else if (payload.type === 'complete') {
          finalReport = payload.report as EvalReport;
        } else if (payload.type === 'error') {
          throw new Error(payload.error || 'Evaluation failed.');
        }
      }
    }
    if (!finalReport) {
      throw new Error('Evaluation stream ended before completing.');
    }
    return finalReport;
  },
};
