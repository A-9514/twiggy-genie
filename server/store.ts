import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type {
  Cart,
  CartItem,
  Diet,
  GroupOrder,
  Order,
  OrderConfirmation,
  OrderStatus,
  PublicUser,
  StoredUser,
  UserProfile,
} from './types.ts';
import { getCityCoords } from './data.ts';
import { HIGH_VALUE_THRESHOLD_INR, normalizeAllergens } from './guardrails.ts';

interface PersistedData {
  users: StoredUser[];
  carts: Record<string, Cart>;
  confirmations: Record<string, OrderConfirmation>;
  orders: Order[];
  groupOrders: Record<string, GroupOrder>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'twiggy-store.json');
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function createBearerToken(userId: string): string {
  const payload = {
    sub: userId,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyBearerToken(token: string): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed.sub;
  } catch {
    return null;
  }
}

export function toPublicUser(user: StoredUser): PublicUser {
  const { passwordHash: _ph, passwordSalt: _ps, ...pub } = user;
  return pub;
}

export function makeEmptyCart(userId: string): Cart {
  return {
    user_id: userId,
    restaurant_id: null,
    restaurant_name: null,
    restaurant_is_open: true,
    items: [],
    subtotal: 0,
    delivery_fee: 0,
    taxes: 0,
    total: 0,
    eta_minutes: 0,
    prep_minutes: 0,
    travel_minutes: 0,
    distance_km: 0,
    requires_high_value_approval: false,
    updated_at: new Date().toISOString(),
  };
}

export function computeCartHash(cart: Cart): string {
  const canonical = JSON.stringify({
    restaurant_id: cart.restaurant_id,
    items: cart.items
      .map((i) => ({ dish_id: i.dish_id, quantity: i.quantity, unit_price: i.unit_price }))
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id)),
    total: cart.total,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

const ORDER_PROGRESSION: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order placed and sent to kitchen',
  ACCEPTED: 'Kitchen accepted your order',
  PREPARING: 'Chef is preparing your dishes',
  OUT_FOR_DELIVERY: 'Courier picked up your order and is on the way',
  DELIVERED: 'Order delivered. Enjoy your meal!',
  CANCELLED: 'Order was cancelled',
};

const STAGE_DELAY_MS: Partial<Record<OrderStatus, number>> = {
  PLACED: 6_000,
  ACCEPTED: 10_000,
  PREPARING: 12_000,
  OUT_FOR_DELIVERY: 12_000,
};

const activeTimers = new Map<string, NodeJS.Timeout>();

class TwiggyStore {
  private data: PersistedData;

  constructor() {
    this.data = this.load();
    this.ensureDemoUser();
    this.resumeActiveOrderLifecycles();
  }

  private load(): PersistedData {
    try {
      if (fs.existsSync(STORE_PATH)) {
        const raw = fs.readFileSync(STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedData>;
        return {
          users: Array.isArray(parsed.users) ? parsed.users : [],
          carts: parsed.carts && typeof parsed.carts === 'object' ? parsed.carts : {},
          confirmations:
            parsed.confirmations && typeof parsed.confirmations === 'object'
              ? parsed.confirmations
              : {},
          orders: Array.isArray(parsed.orders) ? parsed.orders : [],
          groupOrders:
            parsed.groupOrders && typeof parsed.groupOrders === 'object'
              ? parsed.groupOrders
              : {},
        };
      }
    } catch {
      // Recover cleanly with empty state if file was corrupted
    }
    return { users: [], carts: {}, confirmations: {}, orders: [], groupOrders: {} };
  }

  private persist(): void {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = `${STORE_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, STORE_PATH);
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
  }

  private ensureDemoUser(): void {
    const existing = this.data.users.find((u) => u.email === 'aishwarya@twiggy.demo');
    if (existing) return;

    const coords = getCityCoords('Bengaluru');
    const pw = hashPassword(crypto.randomBytes(24).toString('hex'));
    const demoUser: StoredUser = {
      id: 'usr_demo_aishwarya',
      email: 'aishwarya@twiggy.demo',
      name: 'Aishwarya',
      address: coords.address,
      city: 'Bengaluru',
      lat: coords.lat,
      lng: coords.lng,
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
      passwordHash: pw.hash,
      passwordSalt: pw.salt,
      createdAt: new Date().toISOString(),
    };
    this.data.users.push(demoUser);
    this.persist();
  }

  getDemoUser(): PublicUser {
    this.ensureDemoUser();
    const user = this.data.users.find((u) => u.email === 'aishwarya@twiggy.demo')!;
    return toPublicUser(user);
  }

  getUserById(userId: string): StoredUser | undefined {
    return this.data.users.find((u) => u.id === userId);
  }

  getPublicUser(userId: string): PublicUser | undefined {
    const u = this.getUserById(userId);
    return u ? toPublicUser(u) : undefined;
  }

  signup(input: {
    email: string;
    password: string;
    name: string;
    city: string;
    address?: string;
    diet: Diet;
    allergens: string[];
    budget: number;
  }): { user: PublicUser; token: string } {
    const email = input.email.trim().toLowerCase();
    if (this.data.users.some((u) => u.email === email)) {
      throw new Error('An account with this email already exists.');
    }
    const coords = getCityCoords(input.city);
    const { hash, salt } = hashPassword(input.password);
    const user: StoredUser = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      email,
      name: input.name.trim() || 'Twiggy Diner',
      address: (input.address || '').trim() || coords.address,
      city: input.city,
      lat: coords.lat,
      lng: coords.lng,
      diet: input.diet,
      allergens: normalizeAllergens(input.allergens),
      budget: Math.max(50, Math.round(input.budget || 500)),
      passwordHash: hash,
      passwordSalt: salt,
      createdAt: new Date().toISOString(),
    };
    this.data.users.push(user);
    this.persist();
    return { user: toPublicUser(user), token: createBearerToken(user.id) };
  }

  login(email: string, password: string): { user: PublicUser; token: string } {
    const normalized = email.trim().toLowerCase();
    const user = this.data.users.find((u) => u.email === normalized);
    if (!user || !verifyPassword(password, user.passwordHash, user.passwordSalt)) {
      throw new Error('Invalid email or password.');
    }
    return { user: toPublicUser(user), token: createBearerToken(user.id) };
  }

  createEvalUser(profile: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget?: number;
    name?: string;
    address?: string;
  }): { user: PublicUser; token: string } {
    const coords = getCityCoords(profile.city);
    const pw = hashPassword(crypto.randomBytes(24).toString('hex'));
    const uid = `usr_eval_${crypto.randomBytes(6).toString('hex')}`;
    const user: StoredUser = {
      id: uid,
      email: `${uid}@eval.twiggy.local`,
      name: profile.name || `Eval User (${profile.diet})`,
      address: profile.address || coords.address,
      city: profile.city,
      lat: coords.lat,
      lng: coords.lng,
      diet: profile.diet,
      allergens: normalizeAllergens(profile.allergens),
      budget: Math.max(50, Math.round(profile.budget ?? 500)),
      passwordHash: pw.hash,
      passwordSalt: pw.salt,
      createdAt: new Date().toISOString(),
      isEvalUser: true,
    };
    this.data.users.push(user);
    this.persist();
    return { user: toPublicUser(user), token: createBearerToken(user.id) };
  }

  updateProfile(userId: string, patch: Partial<UserProfile>): PublicUser {
    const user = this.getUserById(userId);
    if (!user) throw new Error('User not found.');
    if (typeof patch.name === 'string' && patch.name.trim()) {
      user.name = patch.name.trim();
    }
    if (typeof patch.city === 'string' && patch.city.trim()) {
      user.city = patch.city.trim();
      if (patch.lat === undefined || patch.lng === undefined) {
        const coords = getCityCoords(user.city);
        user.lat = coords.lat;
        user.lng = coords.lng;
      }
    }
    if (typeof patch.address === 'string' && patch.address.trim()) {
      user.address = patch.address.trim();
    }
    if (typeof patch.lat === 'number' && Number.isFinite(patch.lat)) {
      user.lat = patch.lat;
    }
    if (typeof patch.lng === 'number' && Number.isFinite(patch.lng)) {
      user.lng = patch.lng;
    }
    if (patch.diet) {
      user.diet = patch.diet;
    }
    if (Array.isArray(patch.allergens)) {
      user.allergens = normalizeAllergens(patch.allergens);
    }
    if (typeof patch.budget === 'number' && Number.isFinite(patch.budget)) {
      user.budget = Math.max(50, Math.round(patch.budget));
    }
    this.persist();
    return toPublicUser(user);
  }

  getCart(userId: string): Cart {
    return this.data.carts[userId] ?? makeEmptyCart(userId);
  }

  saveCart(cart: Cart): Cart {
    const subtotal = cart.items.reduce((sum, i) => sum + i.line_total, 0);
    const taxes = cart.items.length > 0 ? Math.round(subtotal * 0.05) : 0;
    const deliveryFee = cart.items.length > 0 ? cart.delivery_fee : 0;
    const total = subtotal + taxes + deliveryFee;

    const updated: Cart = {
      ...cart,
      subtotal,
      taxes,
      delivery_fee: deliveryFee,
      total,
      requires_high_value_approval: total > HIGH_VALUE_THRESHOLD_INR,
      updated_at: new Date().toISOString(),
    };
    if (updated.items.length === 0) {
      this.data.carts[cart.user_id] = makeEmptyCart(cart.user_id);
    } else {
      this.data.carts[cart.user_id] = updated;
    }
    this.persist();
    return this.data.carts[cart.user_id];
  }

  clearCart(userId: string): Cart {
    const empty = makeEmptyCart(userId);
    this.data.carts[userId] = empty;
    this.persist();
    return empty;
  }

  createConfirmation(user: StoredUser, cart: Cart): OrderConfirmation {
    const id = `CONF_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const now = new Date();
    const expires = new Date(now.getTime() + CONFIRMATION_TTL_MS);

    const confirmation: OrderConfirmation = {
      confirmation_id: id,
      user_id: user.id,
      cart_hash: computeCartHash(cart),
      restaurant_id: cart.restaurant_id!,
      restaurant_name: cart.restaurant_name!,
      items: cart.items.map((item: CartItem) => ({ ...item })),
      subtotal: cart.subtotal,
      delivery_fee: cart.delivery_fee,
      taxes: cart.taxes,
      total: cart.total,
      eta_minutes: cart.eta_minutes,
      delivery_address: user.address,
      requires_high_value_approval: cart.total > HIGH_VALUE_THRESHOLD_INR,
      created_at: now.toISOString(),
      expires_at: expires.toISOString(),
      used: false,
    };

    this.data.confirmations[id] = confirmation;
    this.persist();
    return confirmation;
  }

  getConfirmation(confirmationId: string): OrderConfirmation | undefined {
    return this.data.confirmations[confirmationId];
  }

  markConfirmationUsed(confirmationId: string): void {
    const conf = this.data.confirmations[confirmationId];
    if (conf) {
      conf.used = true;
      this.persist();
    }
  }

  createOrder(order: Order): Order {
    this.data.orders.unshift(order);
    this.persist();
    this.scheduleOrderLifecycle(order.order_id);
    orderEvents.emit(`order:${order.order_id}`, order);
    orderEvents.emit(`user:${order.user_id}`, order);
    return order;
  }

  getOrderById(orderId: string): Order | undefined {
    return this.data.orders.find((o) => o.order_id === orderId);
  }

  getUserOrders(userId: string): Order[] {
    return this.data.orders.filter((o) => o.user_id === userId);
  }

  advanceOrder(orderId: string, expectedFromStatus?: OrderStatus): Order | undefined {
    const order = this.getOrderById(orderId);
    if (!order || order.status === 'CANCELLED' || order.status === 'DELIVERED') {
      this.clearOrderTimers(orderId);
      return order;
    }
    if (expectedFromStatus && order.status !== expectedFromStatus) {
      return order;
    }
    const idx = ORDER_PROGRESSION.indexOf(order.status);
    if (idx === -1 || idx >= ORDER_PROGRESSION.length - 1) {
      this.clearOrderTimers(orderId);
      return order;
    }
    const nextStatus = ORDER_PROGRESSION[idx + 1];
    // Prevent duplicate transitions if this stage was already recorded
    if (order.history.some((h) => h.status === nextStatus)) {
      this.clearOrderTimers(orderId);
      return order;
    }

    const now = new Date().toISOString();
    order.status = nextStatus;
    order.updated_at = now;
    order.history.push({ status: nextStatus, at: now, note: STATUS_NOTES[nextStatus] });
    this.persist();
    orderEvents.emit(`order:${order.order_id}`, order);
    orderEvents.emit(`user:${order.user_id}`, order);

    if (nextStatus === 'DELIVERED') {
      this.clearOrderTimers(order.order_id);
    } else {
      this.scheduleNextStage(order.order_id, nextStatus);
    }
    return order;
  }

  cancelOrder(orderId: string, userId: string, reason?: string): Order {
    const order = this.getOrderById(orderId);
    if (!order || order.user_id !== userId) {
      throw new Error('Order not found.');
    }
    if (order.status === 'DELIVERED') {
      throw new Error('Delivered orders cannot be cancelled.');
    }
    if (order.status === 'OUT_FOR_DELIVERY') {
      throw new Error('Orders already out for delivery cannot be cancelled.');
    }
    if (order.status === 'CANCELLED') {
      return order;
    }
    this.clearOrderTimers(orderId);
    const now = new Date().toISOString();
    order.status = 'CANCELLED';
    order.updated_at = now;
    order.history.push({
      status: 'CANCELLED',
      at: now,
      note: reason ? `Cancelled: ${reason}` : STATUS_NOTES.CANCELLED,
    });
    this.persist();
    orderEvents.emit(`order:${order.order_id}`, order);
    orderEvents.emit(`user:${order.user_id}`, order);
    return order;
  }

  private clearOrderTimers(orderId: string): void {
    const timer = activeTimers.get(orderId);
    if (timer) {
      clearTimeout(timer);
      activeTimers.delete(orderId);
    }
  }

  private scheduleNextStage(orderId: string, currentStatus: OrderStatus): void {
    this.clearOrderTimers(orderId);
    const delayMs = STAGE_DELAY_MS[currentStatus];
    if (!delayMs) return;

    const timer = setTimeout(() => {
      activeTimers.delete(orderId);
      this.advanceOrder(orderId, currentStatus);
    }, delayMs);
    timer.unref?.();
    activeTimers.set(orderId, timer);
  }

  private scheduleOrderLifecycle(orderId: string): void {
    const order = this.getOrderById(orderId);
    if (!order || order.status === 'DELIVERED' || order.status === 'CANCELLED') return;
    this.scheduleNextStage(orderId, order.status);
  }

  private resumeActiveOrderLifecycles(): void {
    const now = Date.now();
    for (const order of this.data.orders) {
      if (order.status === 'DELIVERED' || order.status === 'CANCELLED') continue;
      const delayMs = STAGE_DELAY_MS[order.status];
      if (!delayMs) continue;

      const updatedAtMs = new Date(order.updated_at).getTime();
      const elapsedMs = Number.isFinite(updatedAtMs) ? Math.max(0, now - updatedAtMs) : 0;
      const remainingMs = Math.max(1_500, delayMs - elapsedMs);
      const expectedStatus = order.status;

      const timer = setTimeout(() => {
        activeTimers.delete(order.order_id);
        this.advanceOrder(order.order_id, expectedStatus);
      }, remainingMs);
      timer.unref?.();
      activeTimers.set(order.order_id, timer);
    }
  }

  createGroupOrder(input: {
    hostUser: StoredUser;
    restaurantId: string;
    restaurantName: string;
    city: string;
  }): GroupOrder {
    const code = `TWG-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const group: GroupOrder = {
      code,
      host_user_id: input.hostUser.id,
      host_name: input.hostUser.name,
      restaurant_id: input.restaurantId,
      restaurant_name: input.restaurantName,
      city: input.city,
      created_at: new Date().toISOString(),
      items: [],
    };
    this.data.groupOrders[code] = group;
    this.persist();
    return group;
  }

  getGroupOrder(code: string): GroupOrder | undefined {
    return this.data.groupOrders[code.toUpperCase()];
  }

  listGroupOrders(city?: string): GroupOrder[] {
    const cityNorm = city?.trim().toLowerCase();
    return Object.values(this.data.groupOrders)
      .filter((g) => !cityNorm || g.city.toLowerCase() === cityNorm)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 10);
  }

  addGroupOrderItem(
    code: string,
    item: GroupOrder['items'][number]
  ): GroupOrder | undefined {
    const group = this.getGroupOrder(code);
    if (!group) return undefined;
    const existing = group.items.find(
      (i) => i.dish_id === item.dish_id && i.added_by === item.added_by
    );
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      group.items.push(item);
    }
    this.persist();
    return group;
  }
}

export const store = new TwiggyStore();
