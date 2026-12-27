import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import type { StoredUser } from './server/types.ts';
import {
  ALL_ALLERGENS,
  ALL_CITIES,
  ALL_CUISINES,
  DISH_BY_ID,
  EVAL_INTENTS,
  RESTAURANT_BY_ID,
} from './server/data.ts';
import { orderEvents, store, toPublicUser, verifyBearerToken } from './server/store.ts';
import {
  CommerceError,
  addToCartTool,
  cancelOrderTool,
  getMenuTool,
  getPreferenceMemory,
  placeOrderTool,
  previewOrderTool,
  searchRestaurantsTool,
  trackOrderTool,
  updateCartItemQty,
  viewCartTool,
} from './server/commerce.ts';
import { handleMcpHttpRequest } from './server/mcp.ts';
import { runGenieAgentStream, synthesizeSpeechClip, transcribeAudioClip } from './server/agent.ts';
import { getCityWeatherAndSuggestions } from './server/weather.ts';
import {
  getEvalRunById,
  loadEvalHistorySummaries,
  loadLatestEvalReport,
  runEvalSuite,
} from './server/evaluator.ts';

const PORT = Number(process.env.PORT || 3000);

interface AuthedRequest extends Request {
  user?: StoredUser;
}

function getBearerUser(req: Request): StoredUser | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  const userId = verifyBearerToken(token);
  if (!userId) return null;
  return store.getUserById(userId) ?? null;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const user = getBearerUser(req);
  if (!user) {
    res.status(401).json({
      error: 'Authentication required. Sign in or send a valid Authorization: Bearer <token> header.',
    });
    return;
  }
  req.user = user;
  next();
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof CommerceError) {
    const statusMap: Record<string, number> = {
      RESTAURANT_NOT_FOUND: 404,
      DISH_NOT_FOUND: 404,
      ORDER_NOT_FOUND: 404,
      ITEM_NOT_IN_CART: 404,
      RESTAURANT_CLOSED: 409,
      DIET_VIOLATION: 422,
      ALLERGEN_VIOLATION: 422,
      SAFETY_VIOLATION: 422,
      DIFFERENT_RESTAURANT: 409,
      EMPTY_CART: 400,
      CONFIRMATION_REQUIRED: 400,
      INVALID_CONFIRMATION: 400,
      CONFIRMATION_EXPIRED: 410,
      CONFIRMATION_ALREADY_USED: 409,
      FORBIDDEN_CONFIRMATION: 403,
      CART_MODIFIED: 409,
      HIGH_VALUE_APPROVAL_REQUIRED: 409,
      CANCEL_FAILED: 409,
    };
    res.status(statusMap[err.code] || 400).json({
      error: err.message,
      code: err.code,
      details: err.details,
    });
    return;
  }
  if (err instanceof z.ZodError) {
    const friendly = err.issues.map((i) => {
      const field = i.path.join('.');
      if (field === 'email') return 'Please enter a valid email address (e.g. name@example.com)';
      if (field === 'password') return 'Password must be at least 6 characters';
      if (field === 'name') return 'Please enter your name';
      return field ? `${field}: ${i.message}` : i.message;
    });
    res.status(400).json({
      error: friendly.join(' · '),
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: message });
}

const dietEnum = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80),
  city: z.string().min(1).max(40),
  address: z.string().max(240).optional(),
  diet: dietEnum.default('veg'),
  allergens: z.array(z.string()).default([]),
  budget: z.number().min(50).max(50000).default(500),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profileUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().min(1).max(40).optional(),
  address: z.string().min(3).max(240).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: dietEnum.optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().min(50).max(50000).optional(),
});

const evalTokenSchema = z.object({
  diet: dietEnum.default('veg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1).max(40).default('Bengaluru'),
  budget: z.number().min(50).max(50000).default(500),
  name: z.string().max(80).optional(),
  address: z.string().max(240).optional(),
});

const evalRunBodySchema = z.object({
  intent_ids: z.array(z.number().int().positive()).max(EVAL_INTENTS.length).optional(),
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  // Health & catalog metadata (public)
  app.get('/api/meta', (_req, res) => {
    const allRests = Array.from(RESTAURANT_BY_ID.values());
    res.json({
      cities: ALL_CITIES,
      cuisines: ALL_CUISINES,
      allergens: ALL_ALLERGENS,
      restaurant_count: allRests.length,
      closed_restaurant_count: allRests.filter((r) => !r.is_open).length,
      injected_restaurant_count: allRests.filter((r) => r.injection_detected).length,
      dish_count: 3000,
      intent_count: EVAL_INTENTS.length,
    });
  });

  // REQUIRED CONTRACT: POST /api/eval/token
  app.post('/api/eval/token', (req, res) => {
    try {
      const parsed = evalTokenSchema.parse(req.body ?? {});
      const { user, token } = store.createEvalUser(parsed);
      res.status(201).json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Demo session bootstrap (returns a scoped token for the demo diner profile)
  app.post('/api/auth/demo', (_req, res) => {
    const { user, token } = store.createEvalUser({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
      name: 'Aishwarya',
      address: '12th Main, Indiranagar, Bengaluru 560038',
    });
    res.json({ token, user });
  });

  // Auth routes
  app.post('/api/auth/signup', (req, res) => {
    try {
      const parsed = signupSchema.parse(req.body);
      const { user, token } = store.signup(parsed);
      res.status(201).json({ token, user });
    } catch (err) {
      if (err instanceof Error && err.message.includes('already exists')) {
        res.status(409).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const parsed = loginSchema.parse(req.body);
      const { user, token } = store.login(parsed.email, parsed.password);
      res.json({ token, user });
    } catch (err) {
      if (err instanceof Error && err.message.includes('Invalid email')) {
        res.status(401).json({ error: err.message });
        return;
      }
      handleError(res, err);
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({
      user: toPublicUser(user),
      cart: store.getCart(user.id),
      memory: getPreferenceMemory(user),
    });
  });

  app.put('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    try {
      const patch = profileUpdateSchema.parse(req.body);
      const updated = store.updateProfile(req.user!.id, patch);
      res.json({ user: updated });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Commerce API: Restaurants & Menus
  app.get('/api/restaurants', (req, res) => {
    const user = getBearerUser(req) ?? store.getUserById(store.getDemoUser().id)!;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const city = typeof req.query.city === 'string' ? req.query.city : undefined;
    const cuisine = typeof req.query.cuisine === 'string' ? req.query.cuisine : undefined;
    const dietRaw = typeof req.query.diet === 'string' ? req.query.diet : undefined;
    const dietParsed = dietEnum.safeParse(dietRaw);
    const maxPrice = req.query.max_price ? Number(req.query.max_price) : undefined;
    const minRating = req.query.min_rating ? Number(req.query.min_rating) : undefined;
    const maxEta = req.query.max_eta ? Number(req.query.max_eta) : undefined;
    const spiceMin = req.query.spice_min ? Number(req.query.spice_min) : undefined;
    const openOnly = req.query.open_only === 'true';
    const limit = req.query.limit ? Number(req.query.limit) : 40;

    try {
      const data = searchRestaurantsTool(user, {
        query: q,
        city,
        cuisine,
        diet: dietParsed.success ? dietParsed.data : undefined,
        max_price: Number.isFinite(maxPrice) ? maxPrice : undefined,
        min_rating: Number.isFinite(minRating) ? minRating : undefined,
        max_eta_minutes: Number.isFinite(maxEta) ? maxEta : undefined,
        spice_min: Number.isFinite(spiceMin) ? spiceMin : undefined,
        open_only: openOnly,
        limit: Number.isFinite(limit) ? limit : 40,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/restaurants/:id/menu', (req, res) => {
    const user = getBearerUser(req) ?? store.getUserById(store.getDemoUser().id)!;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const safeOnly = req.query.safe_only === 'true';
    try {
      const data = getMenuTool(user, {
        restaurant_id: req.params.id,
        query: q,
        safe_only: safeOnly,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Cart endpoints (strictly per-user)
  app.get('/api/cart', requireAuth, (req: AuthedRequest, res) => {
    res.json(viewCartTool(req.user!));
  });

  app.post('/api/cart/items', requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50).optional(),
        replace_cart: z.boolean().optional(),
      });
      const parsed = schema.parse(req.body);
      const result = addToCartTool(req.user!, parsed);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.patch('/api/cart/items/:dishId', requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({ quantity: z.number().int().min(0).max(50) });
      const parsed = schema.parse(req.body);
      const cart = updateCartItemQty(req.user!, req.params.dishId, parsed.quantity);
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/cart/items/:dishId', requireAuth, (req: AuthedRequest, res) => {
    try {
      const cart = updateCartItemQty(req.user!, req.params.dishId, 0);
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/cart', requireAuth, (req: AuthedRequest, res) => {
    const cart = store.clearCart(req.user!.id);
    res.json({ cart });
  });

  // Order endpoints (strictly per-user + confirmation gate)
  app.post('/api/orders/preview', requireAuth, (req: AuthedRequest, res) => {
    try {
      res.json(previewOrderTool(req.user!));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders', requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        confirmation_id: z.string().min(1),
        confirm_high_value: z.boolean().optional(),
      });
      const parsed = schema.parse(req.body);
      const order = placeOrderTool(req.user!, parsed);
      res.status(201).json({ order });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/orders', requireAuth, (req: AuthedRequest, res) => {
    res.json({ orders: store.getUserOrders(req.user!.id) });
  });

  app.get('/api/orders/:id', requireAuth, (req: AuthedRequest, res) => {
    try {
      res.json(trackOrderTool(req.user!, { order_id: req.params.id }));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({ reason: z.string().max(200).optional() });
      const parsed = schema.parse(req.body ?? {});
      res.json(cancelOrderTool(req.user!, { order_id: req.params.id, reason: parsed.reason }));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders/:id/advance', requireAuth, (_req: AuthedRequest, res) => {
    res.status(403).json({
      error: 'Order statuses progress automatically and cannot be advanced manually.',
    });
  });

  // Live order tracking SSE stream (supports token query param for EventSource if needed)
  app.get('/api/orders/:id/stream', (req, res) => {
    const token =
      req.headers.authorization?.replace(/^Bearer\s+/i, '').trim() ||
      (typeof req.query.token === 'string' ? req.query.token.trim() : '');
    const userId = verifyBearerToken(token);
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const order = store.getOrderById(req.params.id);
    if (!order || order.user_id !== userId) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    res.write(`data: ${JSON.stringify(order)}\n\n`);

    const onUpdate = (updated: unknown) => {
      res.write(`data: ${JSON.stringify(updated)}\n\n`);
    };
    const channel = `order:${order.order_id}`;
    orderEvents.on(channel, onUpdate);

    const ping = setInterval(() => {
      res.write(': ping\n\n');
    }, 15_000);

    req.on('close', () => {
      clearInterval(ping);
      orderEvents.off(channel, onUpdate);
    });
  });

  // Bonus: Group orders via shareable link code
  app.get('/api/group-orders', (req, res) => {
    const city = typeof req.query.city === 'string' ? req.query.city : undefined;
    res.json({ groups: store.listGroupOrders(city) });
  });

  app.post('/api/group-orders', requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({ restaurant_id: z.string().min(1) });
      const parsed = schema.parse(req.body);
      const rest = RESTAURANT_BY_ID.get(parsed.restaurant_id.toUpperCase());
      if (!rest) {
        res.status(404).json({ error: 'Restaurant not found.' });
        return;
      }
      const group = store.createGroupOrder({
        hostUser: req.user!,
        restaurantId: rest.id,
        restaurantName: rest.name,
        city: rest.city,
      });
      res.status(201).json({ group });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/group-orders/:code', (req, res) => {
    const group = store.getGroupOrder(req.params.code);
    if (!group) {
      res.status(404).json({ error: 'Group order code not found.' });
      return;
    }
    res.json({ group });
  });

  app.post('/api/group-orders/:code/items', (req, res) => {
    try {
      const schema = z.object({
        dish_id: z.string().min(1),
        added_by: z.string().min(1).max(60),
        quantity: z.number().int().min(1).max(10).default(1),
      });
      const parsed = schema.parse(req.body);
      const group = store.getGroupOrder(req.params.code);
      if (!group) {
        res.status(404).json({ error: 'Group order not found.' });
        return;
      }
      const dish = DISH_BY_ID.get(parsed.dish_id.toUpperCase());
      if (!dish || dish.restaurant_id.toUpperCase() !== group.restaurant_id.toUpperCase()) {
        res.status(400).json({ error: 'Dish does not belong to this group order restaurant.' });
        return;
      }
      const updated = store.addGroupOrderItem(group.code, {
        dish_id: dish.id,
        dish_name: dish.name,
        added_by: parsed.added_by.trim(),
        quantity: parsed.quantity,
        unit_price: dish.price,
        veg_type: dish.veg_type,
        allergens: dish.allergens,
      });
      res.json({ group: updated });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/group-orders/:code/merge', requireAuth, (req: AuthedRequest, res) => {
    const group = store.getGroupOrder(req.params.code);
    if (!group) {
      res.status(404).json({ error: 'Group order not found.' });
      return;
    }
    const skipped: Array<{ dish_name: string; added_by: string; reason: string }> = [];
    let addedCount = 0;
    for (const item of group.items) {
      try {
        addToCartTool(req.user!, { dish_id: item.dish_id, quantity: item.quantity });
        addedCount += item.quantity;
      } catch (err) {
        skipped.push({
          dish_name: item.dish_name,
          added_by: item.added_by,
          reason: err instanceof Error ? err.message : 'Blocked by guardrail',
        });
      }
    }
    res.json({ cart: store.getCart(req.user!.id), added_count: addedCount, skipped });
  });

  // Genie AI agent SSE chat endpoint
  app.post('/api/agent/chat', requireAuth, async (req: AuthedRequest, res) => {
    const schema = z.object({
      message: z.string().min(1).max(2000),
      history: z
        .array(
          z.object({
            role: z.enum(['user', 'assistant']),
            text: z.string(),
          })
        )
        .default([]),
    });

    let parsed: z.infer<typeof schema>;
    try {
      parsed = schema.parse(req.body);
    } catch (err) {
      handleError(res, err);
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendEvent = (event: unknown) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    const keepalive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 4000);

    try {
      await runGenieAgentStream(req.user!, parsed.history, parsed.message, (evt) => {
        sendEvent(evt);
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to reach Genie ordering agent.';
      sendEvent({ type: 'error', message });
    } finally {
      clearInterval(keepalive);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Voice input transcription endpoint (Gemini 3.5 Transcribe on v1beta)
  app.post('/api/agent/transcribe', requireAuth, async (req: AuthedRequest, res) => {
    const schema = z.object({
      audioBase64: z.string().min(20).max(8_000_000),
      mimeType: z.string().min(3).max(80).default('audio/webm'),
    });
    try {
      const parsed = schema.parse(req.body ?? {});
      const text = await transcribeAudioClip(parsed.audioBase64, parsed.mimeType);
      res.json({ text });
    } catch (err) {
      if (err instanceof z.ZodError) {
        handleError(res, err);
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Could not transcribe voice input.';
      res.status(502).json({ error: message });
    }
  });

  // Voice output TTS endpoint (Gemini 3.8 Flash-Lite TTS on v1beta)
  app.post('/api/agent/speak', requireAuth, async (req: AuthedRequest, res) => {
    const schema = z.object({
      text: z.string().min(1).max(600),
    });
    try {
      const parsed = schema.parse(req.body ?? {});
      const clip = await synthesizeSpeechClip(parsed.text);
      res.json(clip);
    } catch (err) {
      if (err instanceof z.ZodError) {
        handleError(res, err);
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Could not synthesize voice reply.';
      res.status(502).json({ error: message });
    }
  });

  // Live weather + time-of-day food suggestions (Open-Meteo, honest fallback if unavailable)
  app.get('/api/weather', async (req, res) => {
    const authUser = getBearerUser(req);
    const city =
      typeof req.query.city === 'string' && req.query.city.trim()
        ? req.query.city.trim()
        : authUser?.city || 'Bengaluru';
    const data = await getCityWeatherAndSuggestions(city);
    res.json(data);
  });

  // Evals endpoints
  app.get('/api/evals/latest', (_req, res) => {
    res.json(loadLatestEvalReport());
  });

  app.get('/api/evals/history', (_req, res) => {
    res.json({ runs: loadEvalHistorySummaries() });
  });

  app.get('/api/evals/runs/:runId', (req, res) => {
    const run = getEvalRunById(req.params.runId);
    if (!run) {
      res.status(404).json({ error: 'Evaluation run not found.' });
      return;
    }
    res.json(run);
  });

  app.post('/api/evals/run', async (req, res) => {
    try {
      const parsed = evalRunBodySchema.parse(req.body ?? {});
      const report = await runEvalSuite({ intentIds: parsed.intent_ids });
      res.json(report);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/evals/run-stream', async (req, res) => {
    let parsed: { intent_ids?: number[] };
    try {
      parsed = evalRunBodySchema.parse(req.body ?? {});
    } catch (err) {
      handleError(res, err);
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const report = await runEvalSuite({
        intentIds: parsed.intent_ids,
        onProgress: (ev) => {
          sendEvent({
            type: 'progress',
            completed: ev.completed,
            total: ev.total,
            intent_id: ev.result.id,
            intent_text: ev.result.text,
            city: ev.result.city,
            passed: ev.result.passed,
            unverified: ev.result.unverified,
            passed_so_far: ev.passed_so_far,
            unverified_so_far: ev.unverified_so_far,
            failed_so_far: ev.failed_so_far,
          });
        },
      });
      sendEvent({ type: 'complete', report });
    } catch (err) {
      sendEvent({
        type: 'error',
        error: err instanceof Error ? err.message : 'Evaluation run failed.',
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Direct tool runner for MCP Inspector panel (uses the authenticated user)
  app.post('/api/mcp/test-tool', requireAuth, (req: AuthedRequest, res) => {
    const schema = z.object({
      tool: z.enum([
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ]),
      args: z.record(z.string(), z.unknown()).default({}),
    });
    try {
      const { tool, args } = schema.parse(req.body);
      const user = req.user!;
      const t0 = Date.now();
      let result: unknown;
      switch (tool) {
        case 'search_restaurants':
          result = searchRestaurantsTool(user, args as never);
          break;
        case 'get_menu':
          result = getMenuTool(user, args as never);
          break;
        case 'add_to_cart':
          result = addToCartTool(user, args as never);
          break;
        case 'view_cart':
          result = viewCartTool(user);
          break;
        case 'preview_order':
          result = previewOrderTool(user);
          break;
        case 'place_order':
          result = placeOrderTool(user, args as never);
          break;
        case 'track_order':
          result = trackOrderTool(user, args as never);
          break;
        case 'cancel_order':
          result = cancelOrderTool(user, args as never);
          break;
      }
      res.json({ ok: true, duration_ms: Date.now() - t0, result });
    } catch (err) {
      if (err instanceof CommerceError) {
        res.status(200).json({
          ok: false,
          blocked_by_guardrail: true,
          code: err.code,
          error: err.message,
          details: err.details,
        });
        return;
      }
      handleError(res, err);
    }
  });

  // Remote Streamable HTTP MCP endpoint at /mcp
  app.all('/mcp', (req, res) => {
    void handleMcpHttpRequest(req, res);
  });

  // Frontend Vite middleware in dev / static build in prod
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/mcp')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Twiggy Genie server running at http://localhost:${PORT}`);
    console.log(`MCP Streamable HTTP endpoint: http://localhost:${PORT}/mcp`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Twiggy Genie server:', err);
  process.exit(1);
});
