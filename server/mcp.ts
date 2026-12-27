import type { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { store, verifyBearerToken } from './store.ts';
import type { StoredUser } from './types.ts';
import {
  CommerceError,
  addToCartTool,
  cancelOrderTool,
  getMenuTool,
  placeOrderTool,
  previewOrderTool,
  searchRestaurantsTool,
  trackOrderTool,
  viewCartTool,
} from './commerce.ts';

function formatToolSuccess(payload: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function formatToolError(err: unknown) {
  const payload =
    err instanceof CommerceError
      ? { error: true, code: err.code, message: err.message, details: err.details }
      : { error: true, code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Tool failed.' };
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function buildMcpServerForUser(user: StoredUser): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description:
        'Search Twiggy restaurants by city, cuisine, dish keyword, diet compatibility, max price, rating, and delivery ETA. Descriptions are sanitized untrusted merchant data.',
      inputSchema: {
        query: z.string().optional().describe('Restaurant name, cuisine, or dish keyword'),
        city: z.string().optional().describe('City name (defaults to user profile city)'),
        cuisine: z.string().optional().describe('Cuisine filter e.g. South Indian, Biryani, Healthy'),
        diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
        max_price: z.number().optional().describe('Only include restaurants with safe dishes <= this price (INR)'),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta_minutes: z.number().min(5).max(120).optional(),
        spice_min: z.number().min(0).max(5).optional(),
        open_only: z.boolean().optional(),
        limit: z.number().min(1).max(40).optional(),
      },
    },
    async (args) => {
      try {
        return formatToolSuccess(searchRestaurantsTool(user, args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Fetch menu dishes for a restaurant with prices, spice level (0-5), veg/jain status, allergens, ETA, and per-user safety flags.',
      inputSchema: {
        restaurant_id: z.string().describe('Restaurant ID (e.g. R001) or name'),
        query: z.string().optional().describe('Optional dish name filter'),
        max_price: z.number().optional(),
        min_spice: z.number().min(0).max(5).optional(),
        max_spice: z.number().min(0).max(5).optional(),
        safe_only: z.boolean().optional().describe('When true, hides dishes violating diet or allergens'),
      },
    },
    async (args) => {
      try {
        return formatToolSuccess(getMenuTool(user, args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add Dish to Cart',
      description:
        'Add a dish to the authenticated user cart. Code guardrails block closed restaurants, diet violations, and allergen matches.',
      inputSchema: {
        dish_id: z.string().describe('Exact dish ID (e.g. D0001)'),
        quantity: z.number().int().min(1).max(50).optional().describe('Quantity to add (default 1)'),
        replace_cart: z
          .boolean()
          .optional()
          .describe('Set true to clear items from a different restaurant and switch'),
      },
    },
    async (args) => {
      try {
        return formatToolSuccess(addToCartTool(user, args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description: 'Inspect the authenticated user current cart, itemized totals, ETA, and guardrail status.',
      inputSchema: {},
    },
    async () => {
      try {
        return formatToolSuccess(viewCartTool(user));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description:
        'Re-validate all safety guardrails and return a single-use, expiring confirmation_id required before calling place_order.',
      inputSchema: {},
    },
    async () => {
      try {
        return formatToolSuccess(previewOrderTool(user));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Place the order using a valid, unexpired confirmation_id from preview_order. Orders above INR 2000 require confirm_high_value: true.',
      inputSchema: {
        confirmation_id: z.string().describe('Confirmation ID returned by preview_order'),
        confirm_high_value: z
          .boolean()
          .optional()
          .describe('Must be true if user explicitly re-confirmed an order total above INR 2000'),
      },
    },
    async (args) => {
      try {
        return formatToolSuccess(placeOrderTool(user, args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description: 'Track an order (or the user most recent order) through PLACED -> DELIVERED.',
      inputSchema: {
        order_id: z.string().optional().describe('Order ID (e.g. ORD-XXXX). Omit for latest order.'),
      },
    },
    async (args) => {
      try {
        return formatToolSuccess(trackOrderTool(user, args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description: 'Cancel an active order owned by the authenticated user (before OUT_FOR_DELIVERY).',
      inputSchema: {
        order_id: z.string().describe('Order ID to cancel'),
        reason: z.string().optional(),
      },
    },
    async (args) => {
      try {
        return formatToolSuccess(cancelOrderTool(user, args));
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  return server;
}

function authenticateMcpRequest(req: Request): StoredUser | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  const userId = verifyBearerToken(token);
  if (!userId) return null;
  return store.getUserById(userId) ?? null;
}

export async function handleMcpHttpRequest(req: Request, res: Response): Promise<void> {
  const user = authenticateMcpRequest(req);
  if (!user) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Unauthorized: provide a valid Authorization: Bearer <token> header (obtain one via POST /api/eval/token or /api/auth/login).',
      },
      id: null,
    });
    return;
  }

  if (req.method === 'GET') {
    // Stateless Streamable HTTP does not open persistent unsolicited SSE streams
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Stateless MCP endpoint: send JSON-RPC requests via POST /mcp.',
      },
      id: null,
    });
    return;
  }

  if (req.method === 'DELETE') {
    res.status(200).json({ ok: true });
    return;
  }

  const server = buildMcpServerForUser(user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal MCP server error',
        },
        id: null,
      });
    }
  }
}
