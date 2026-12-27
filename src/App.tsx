import React, { useEffect, useState } from 'react';
import { LogOut, ShoppingBag, UtensilsCrossed, X } from 'lucide-react';
import type {
  Cart,
  ChatMessage,
  Order,
  OrderPreview,
  PreferenceMemory,
  User,
} from './types.ts';
import { api, setAuthToken } from './lib/api.ts';
import { GenieChatView } from './components/GenieChatView.tsx';
import { CartPanel } from './components/CartPanel.tsx';
import { ExploreView } from './components/ExploreView.tsx';
import { OrdersView } from './components/OrdersView.tsx';
import { McpConsoleView } from './components/McpConsoleView.tsx';
import { EvalsView } from './components/EvalsView.tsx';
import { ProfileModal } from './components/ProfileModal.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { GroupOrderJoinModal } from './components/GroupOrderJoinModal.tsx';
import { AnimatedFoodBackdrop } from './components/AnimatedFoodBackdrop.tsx';

type NavTab = 'genie' | 'explore' | 'orders' | 'mcp' | 'evals';

const NAV_ITEMS: Array<{ id: NavTab; label: string }> = [
  { id: 'genie', label: 'Genie' },
  { id: 'explore', label: 'Explore' },
  { id: 'orders', label: 'Orders' },
  { id: 'mcp', label: 'MCP & API' },
  { id: 'evals', label: 'Evals' },
];

const EMPTY_CART: Cart = {
  user_id: '',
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
  updated_at: '',
};

export default function App() {
  const [tab, setTab] = useState<NavTab>('genie');
  const [user, setUser] = useState<User | null>(null);
  const [isDemoUser, setIsDemoUser] = useState(true);
  const [signedOut, setSignedOut] = useState(true);
  const [authScreenMode, setAuthScreenMode] = useState<'login' | 'signup'>('login');

  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [orders, setOrders] = useState<Order[]>([]);
  const [memory, setMemory] = useState<PreferenceMemory | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingPreview, setPendingPreview] = useState<OrderPreview | null>(null);

  const [cities, setCities] = useState<string[]>([
    'Bengaluru',
    'Mumbai',
    'Delhi',
    'Hyderabad',
    'Chennai',
    'Pune',
  ]);
  const [cuisines, setCuisines] = useState<string[]>([]);
  const [allergens, setAllergens] = useState<string[]>([]);
  const [datasetStats, setDatasetStats] = useState({
    restaurants: 120,
    dishes: 3000,
    intents: 40,
    closed: 9,
    injected: 8,
  });

  const [profileModalTab, setProfileModalTab] = useState<'profile' | 'login' | 'signup' | null>(null);
  const [showCartDrawer, setShowCartDrawer] = useState(false);
  const [recentOrderId, setRecentOrderId] = useState<string | null>(null);
  const [groupCode, setGroupCode] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    // Check if opened via a shared group-order link (/?group=TWG-XXXX)
    const params = new URLSearchParams(window.location.search);
    const gc = params.get('group');
    if (gc && /^TWG-[A-Z0-9]+$/i.test(gc.trim())) {
      setGroupCode(gc.trim().toUpperCase());
    }

    let active = true;
    async function loadMeta() {
      try {
        const metaRes = await api.meta();
        if (!active) return;
        setCities(metaRes.cities);
        setCuisines(metaRes.cuisines);
        setAllergens(metaRes.allergens);
        setDatasetStats({
          restaurants: metaRes.restaurant_count,
          dishes: metaRes.dish_count,
          intents: metaRes.intent_count,
          closed: metaRes.closed_restaurant_count ?? 9,
          injected: metaRes.injected_restaurant_count ?? 8,
        });
      } catch (err) {
        if (active) {
          setBootError(err instanceof Error ? err.message : 'Unable to connect to Twiggy backend.');
        }
      }
    }
    void loadMeta();
    return () => {
      active = false;
    };
  }, []);

  async function refreshUserData(nextUser: User, nextToken?: string, demoFlag?: boolean) {
    if (nextToken) {
      setAuthToken(nextToken);
      setMessages([]);
      setPendingPreview(null);
      setRecentOrderId(null);
    }
    if (demoFlag !== undefined) {
      setIsDemoUser(demoFlag);
    }
    setSignedOut(false);
    setUser(nextUser);
    try {
      const [meRes, ordersRes] = await Promise.all([api.me(), api.orders()]);
      setCart(meRes.cart);
      setMemory(meRes.memory);
      setOrders(ordersRes.orders);
    } catch {
      // keep optimistic user state
    }
  }

  function handleLogout() {
    setAuthToken(null);
    setUser(null);
    setCart(EMPTY_CART);
    setOrders([]);
    setMessages([]);
    setPendingPreview(null);
    setMemory(null);
    setProfileModalTab(null);
    setShowCartDrawer(false);
    setRecentOrderId(null);
    setAuthScreenMode('login');
    setSignedOut(true);
  }

  function handleOrderPlaced(order: Order) {
    setOrders((prev) => {
      const exists = prev.some((o) => o.order_id === order.order_id);
      if (exists) {
        return prev.map((o) => (o.order_id === order.order_id ? order : o));
      }
      return [order, ...prev];
    });
    void api.me().then((res) => setMemory(res.memory)).catch(() => {});
  }

  function handleOrderCreatedAndNavigate(order: Order) {
    handleOrderPlaced(order);
    setRecentOrderId(order.order_id);
    setShowCartDrawer(false);
    setTab('orders');
  }

  async function handleReorderDish(dishId: string, quantity: number) {
    const res = await api.addToCart(dishId, quantity, true);
    setCart(res.cart);
    setPendingPreview(null);
    setShowCartDrawer(true);
  }

  async function handleReorderOrder(order: Order) {
    if (order.items.length === 0) return;
    let latestCart: Cart | null = null;
    for (let idx = 0; idx < order.items.length; idx += 1) {
      const item = order.items[idx];
      const res = await api.addToCart(item.dish_id, item.quantity, idx === 0);
      latestCart = res.cart;
    }
    if (latestCart) {
      setCart(latestCart);
      setPendingPreview(null);
      setShowCartDrawer(true);
    }
  }

  const cartItemCount = cart.items.reduce((sum, i) => sum + i.quantity, 0);
  const activeOrdersCount = orders.filter(
    (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
  ).length;

  if (bootError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FFF5F9] p-6">
        <div className="max-w-md rounded-2xl border border-[#F0D4E0] bg-white p-6 text-center">
          <h1 className="font-display text-lg font-semibold text-[#24141B]">Twiggy Genie</h1>
          <p className="mt-2 text-sm text-[#B42318]">{bootError}</p>
        </div>
      </div>
    );
  }

  if (signedOut) {
    return (
      <AuthScreen
        cities={cities}
        allAllergens={allergens}
        datasetStats={datasetStats}
        initialMode={authScreenMode}
        onAuthenticated={(nextUser, nextToken, isDemo) => {
          void refreshUserData(nextUser, nextToken, isDemo);
        }}
      />
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FFF5F9]">
        <div className="flex items-center gap-2.5 text-sm font-medium text-[#664B57]">
          <UtensilsCrossed className="h-5 w-5 text-[#C83E6B]" />
          Loading Twiggy Genie...
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-gradient-to-br from-[#FFF4F8] via-[#FFF9FB] to-[#FCE8F0]">
      {/* Subtle extra-slow animated food backdrop shared across all signed-in pages */}
      <AnimatedFoodBackdrop variant="ambient" />

      {/* Single-row header with clear Sign in / Create account / Profile / Log out controls */}
      <header className="sticky top-0 z-30 border-b border-[#F1D2DF] bg-[#FFF6FA]/82 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-[1220px] items-center justify-between gap-4 px-5 sm:px-6">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={() => setTab('genie')}
            className="flex shrink-0 items-center gap-2 whitespace-nowrap font-display text-lg font-bold tracking-tight text-[#24141B]"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#D94B7A] to-[#B5305C] text-white shadow-xs">
              <UtensilsCrossed className="h-4 w-4" />
            </span>
            <span className="hidden sm:inline">Twiggy Genie</span>
          </button>

          {/* Zone 2: Primary navigation */}
          <nav className="flex items-center gap-1 overflow-x-auto sm:gap-1.5">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              const badge =
                item.id === 'orders' && activeOrdersCount > 0 ? activeOrdersCount : undefined;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium transition sm:px-3 ${
                    active
                      ? 'border border-[#F0D4E0] bg-white text-[#24141B]'
                      : 'text-[#664B57] hover:text-[#24141B]'
                  }`}
                >
                  {item.label}
                  {badge !== undefined && (
                    <span className="ml-1.5 font-mono text-[11px] font-semibold text-[#C83E6B] tabular-nums">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Persistent Cart button + Auth/Profile actions */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCartDrawer(true)}
              aria-label={`Open cart (${cartItemCount} items)`}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold transition ${
                cartItemCount > 0
                  ? 'border-[#C83E6B]/40 bg-[#FDEBF1] text-[#C83E6B] hover:bg-[#C83E6B] hover:text-white'
                  : 'border-[#F0D4E0] bg-white text-[#24141B] hover:border-[#C83E6B]/40'
              }`}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Cart</span>
              <span
                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                  cartItemCount > 0
                    ? 'bg-white/90 text-[#C83E6B]'
                    : 'bg-[#FFF5F9] text-[#664B57]'
                }`}
              >
                {cartItemCount}
              </span>
              {cartItemCount > 0 && (
                <span className="hidden font-mono text-[11px] tabular-nums md:inline">
                  · ₹{cart.total}
                </span>
              )}
            </button>

            {isDemoUser ? (
              <>
                <button
                  type="button"
                  onClick={() => setProfileModalTab('login')}
                  className="whitespace-nowrap rounded-lg border border-[#F0D4E0] bg-white px-3 py-1.5 text-xs font-semibold text-[#24141B] transition hover:border-[#C83E6B]/40"
                >
                  Sign in
                </button>
                <button
                  type="button"
                  onClick={() => setProfileModalTab('signup')}
                  className="hidden whitespace-nowrap rounded-lg bg-[#C83E6B] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#AE2F59] sm:inline-flex"
                >
                  Create account
                </button>
                <button
                  type="button"
                  onClick={() => setProfileModalTab('profile')}
                  title={`Demo profile: ${user.name} (${user.diet})`}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#24141B] text-[10px] font-bold text-white transition hover:bg-[#3B222D]"
                >
                  {user.name
                    .split(' ')
                    .map((p) => p[0])
                    .slice(0, 2)
                    .join('')
                    .toUpperCase()}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setProfileModalTab('profile')}
                  className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#F0D4E0] bg-white px-3 py-1.5 text-xs font-medium text-[#24141B] transition hover:border-[#C83E6B]/40"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#24141B] text-[10px] font-bold text-white">
                    {user.name
                      .split(' ')
                      .map((p) => p[0])
                      .slice(0, 2)
                      .join('')
                      .toUpperCase()}
                  </span>
                  <span className="hidden max-w-[110px] truncate md:inline">{user.name}</span>
                  <span className="text-[#8C6F7C]">{user.diet.toUpperCase()}</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign out"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#F0D4E0] bg-white px-2.5 text-xs font-medium text-[#664B57] transition hover:border-[#B42318] hover:text-[#B42318]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {banner && (
        <div className="relative z-10 mx-auto mt-3 flex w-full max-w-[1220px] items-center justify-between gap-2 px-5 sm:px-6">
          <div className="flex w-full items-center justify-between rounded-xl border border-[#1F6F4A]/25 bg-[#EBF5F0]/95 px-4 py-2 text-xs text-[#1F6F4A] backdrop-blur-sm">
            <span>{banner}</span>
            <button type="button" onClick={() => setBanner(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main workspace — clean centered web layout floating over subtle animated backdrop */}
      <main className="relative z-10 mx-auto w-full max-w-[1220px] flex-1 px-5 py-5 sm:px-6">
        {tab === 'genie' && (
          <div className="grid grid-cols-1 items-stretch gap-4 lg:h-[calc(100vh-7.1rem)] lg:grid-cols-12">
            <div className="min-h-[480px] lg:col-span-8 lg:min-h-0">
              <GenieChatView
                user={user}
                messages={messages}
                memory={memory}
                onMessagesChange={setMessages}
                onCartUpdated={setCart}
                onPreviewCreated={setPendingPreview}
                onOrderPlaced={handleOrderPlaced}
              />
            </div>
            <div className="min-h-[420px] lg:col-span-4 lg:min-h-0">
              <CartPanel
                user={user}
                cart={cart}
                pendingPreview={pendingPreview}
                onPreviewCreated={setPendingPreview}
                onCartUpdated={setCart}
                onOrderPlaced={handleOrderCreatedAndNavigate}
                onOpenExplore={() => setTab('explore')}
                onOpenGroupJoin={(code) => setGroupCode(code)}
                onGroupBanner={(msg) => setBanner(msg)}
              />
            </div>
          </div>
        )}

        {tab === 'explore' && (
          <ExploreView
            user={user}
            cart={cart}
            cities={cities}
            cuisines={cuisines}
            onCartUpdated={(nextCart) => {
              setCart(nextCart);
              setPendingPreview(null);
            }}
            onOpenCart={() => setShowCartDrawer(true)}
          />
        )}

        {tab === 'orders' && (
          <OrdersView
            orders={orders}
            recentOrderId={recentOrderId}
            onDismissBanner={() => setRecentOrderId(null)}
            onOrdersUpdated={setOrders}
            onOrderSingleUpdate={handleOrderPlaced}
            onReorderDish={handleReorderDish}
            onReorderOrder={handleReorderOrder}
          />
        )}

        {tab === 'mcp' && (
          <McpConsoleView user={user} cities={cities} allAllergens={allergens} />
        )}

        {tab === 'evals' && <EvalsView />}
      </main>

      {/* Clean dataset footer confirming exact seeded dataset counts */}
      <footer className="relative z-10 border-t border-[#F1D2DF] bg-[#FFF5F9]/75 px-5 py-2.5 text-center text-[11px] text-[#8C6F7C] backdrop-blur-sm tabular-nums">
        <div className="mx-auto w-full max-w-[1220px]">
          Seeded dataset: {datasetStats.restaurants} restaurants · {datasetStats.dishes.toLocaleString()} dishes · {cities.length} cities · {datasetStats.intents} eval intents · {datasetStats.closed} closed kitchens · {datasetStats.injected} sanitized prompt-injection records
        </div>
      </footer>

      {/* Slide-over Live Cart Drawer accessible from every tab */}
      {showCartDrawer && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#24141B]/40 backdrop-blur-[2px]"
          onClick={() => setShowCartDrawer(false)}
        >
          <div
            className="h-full w-full max-w-md bg-white p-3 shadow-2xl sm:p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <CartPanel
              user={user}
              cart={cart}
              pendingPreview={pendingPreview}
              onPreviewCreated={setPendingPreview}
              onCartUpdated={setCart}
              onOrderPlaced={handleOrderCreatedAndNavigate}
              onOpenExplore={() => {
                setShowCartDrawer(false);
                setTab('explore');
              }}
              onOpenGroupJoin={(code) => {
                setShowCartDrawer(false);
                setGroupCode(code);
              }}
              onGroupBanner={(msg) => setBanner(msg)}
              onClose={() => setShowCartDrawer(false)}
            />
          </div>
        </div>
      )}

      {profileModalTab && (
        <ProfileModal
          user={user}
          cities={cities}
          allAllergens={allergens}
          initialTab={profileModalTab}
          isDemoUser={isDemoUser}
          onClose={() => setProfileModalTab(null)}
          onUserChanged={(nextUser, nextToken, demoFlag) => {
            void refreshUserData(nextUser, nextToken, demoFlag ?? (nextToken ? false : isDemoUser));
          }}
          onLogout={handleLogout}
        />
      )}

      {groupCode && (
        <GroupOrderJoinModal
          code={groupCode}
          defaultName={user.name}
          onClose={() => {
            setGroupCode(null);
            const url = new URL(window.location.href);
            url.searchParams.delete('group');
            window.history.replaceState({}, '', url.toString());
          }}
          onMergedToCart={(nextCart, summary) => {
            setCart(nextCart);
            setBanner(summary);
            setPendingPreview(null);
            setShowCartDrawer(true);
          }}
        />
      )}
    </div>
  );
}
