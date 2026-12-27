import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Flame,
  Minus,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Star,
  X,
} from 'lucide-react';
import type { Cart, DishItem, MenuResponse, RestaurantSummary, User } from '../types.ts';
import { api } from '../lib/api.ts';
import {
  assignDistinctRestaurantImages,
  formatSpice,
  getCuisineImage,
  getVegLabel,
} from '../lib/cuisineMedia.ts';

interface ExploreViewProps {
  user: User;
  cart: Cart;
  cities: string[];
  cuisines: string[];
  onCartUpdated: (cart: Cart) => void;
  onOpenCart: () => void;
}

export function ExploreView({
  user,
  cart,
  cities,
  cuisines,
  onCartUpdated,
  onOpenCart,
}: ExploreViewProps) {
  const [city, setCity] = useState('ALL');
  const [cuisine, setCuisine] = useState('');
  const [dietFilter, setDietFilter] = useState<string>(user.diet);
  const [spiceMin, setSpiceMin] = useState('');
  const [query, setQuery] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [minRating, setMinRating] = useState('');
  const [openOnly, setOpenOnly] = useState(false);

  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [totalMatches, setTotalMatches] = useState(0);
  const [loading, setLoading] = useState(true);
  const [menuData, setMenuData] = useState<MenuResponse | null>(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [safeOnly, setSafeOnly] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const imageByRestaurantId = useMemo(
    () => assignDistinctRestaurantImages(restaurants),
    [restaurants]
  );

  useEffect(() => {
    setDietFilter(user.diet);
  }, [user.diet]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .restaurants({
        city,
        cuisine: cuisine || undefined,
        diet: dietFilter || undefined,
        spice_min: spiceMin ? Number(spiceMin) : undefined,
        q: query.trim() || undefined,
        max_price: maxPrice ? Number(maxPrice) : undefined,
        max_eta_minutes: maxEta ? Number(maxEta) : undefined,
        min_rating: minRating ? Number(minRating) : undefined,
        open_only: openOnly,
        limit: 120,
      })
      .then((res) => {
        if (!cancelled) {
          setRestaurants(res.restaurants);
          setTotalMatches(res.total_matches);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRestaurants([]);
          setTotalMatches(0);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [city, cuisine, dietFilter, spiceMin, query, maxPrice, maxEta, minRating, openOnly, user.allergens]);

  async function openMenu(restaurantId: string) {
    setMenuLoading(true);
    setToast(null);
    try {
      const data = await api.menu(restaurantId, safeOnly);
      setMenuData(data);
    } catch (err) {
      setToast({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to load menu.',
      });
    } finally {
      setMenuLoading(false);
    }
  }

  useEffect(() => {
    if (menuData) {
      void api.menu(menuData.restaurant.id, safeOnly).then(setMenuData).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeOnly]);

  async function handleAddDish(dish: DishItem, replaceCart = false) {
    setToast(null);
    try {
      const res = await api.addToCart(dish.id, 1, replaceCart);
      onCartUpdated(res.cart);
      setToast({ kind: 'ok', text: `Added ${dish.name} (₹${dish.price}) to your cart.` });
    } catch (err) {
      const apiErr = err as Error & { code?: string };
      if (apiErr.code === 'DIFFERENT_RESTAURANT') {
        const confirmedRes = await api.addToCart(dish.id, 1, true);
        onCartUpdated(confirmedRes.cart);
        setToast({
          kind: 'ok',
          text: `Switched cart and added ${dish.name} (₹${dish.price}).`,
        });
        return;
      }
      setToast({ kind: 'err', text: apiErr.message });
    }
  }

  async function handleUpdateQty(dish: DishItem, nextQty: number) {
    setToast(null);
    try {
      const res = await api.updateCartQty(dish.id, nextQty);
      onCartUpdated(res.cart);
      if (nextQty <= 0) {
        setToast({ kind: 'ok', text: `Removed ${dish.name} from your cart.` });
      }
    } catch (err) {
      setToast({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not update cart quantity.',
      });
    }
  }

  const cartItemCount = cart.items.reduce((sum, i) => sum + i.quantity, 0);

  return (
    <div className="space-y-6">
      {/* Filters — spacious 2-row layout so no dropdown label ever truncates */}
      <div className="space-y-3 rounded-2xl border border-[#F0D4E0] bg-white p-4">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
          <div className="relative sm:col-span-2 lg:col-span-5">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8C6F7C]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurant or dish..."
              className="w-full rounded-xl border border-[#F0D4E0] bg-[#FFF5F9]/50 py-2 pr-3 pl-9 text-sm outline-none focus:border-[#C83E6B] focus:bg-white"
            />
          </div>

          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-sm outline-none focus:border-[#C83E6B] lg:col-span-2"
          >
            <option value="ALL">All cities (6)</option>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-sm outline-none focus:border-[#C83E6B] lg:col-span-3"
          >
            <option value="">All cuisines</option>
            {cuisines.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={dietFilter}
            onChange={(e) => setDietFilter(e.target.value)}
            className="rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-sm outline-none focus:border-[#C83E6B] lg:col-span-2"
          >
            <option value="veg">Veg only</option>
            <option value="jain">Jain only</option>
            <option value="eggetarian">Eggetarian</option>
            <option value="nonveg">All diets</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#FCEBF2] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              className="rounded-xl border border-[#F0D4E0] bg-white px-3 py-1.5 text-xs font-medium text-[#24141B] outline-none focus:border-[#C83E6B]"
            >
              <option value="">Any price</option>
              <option value="200">Under ₹200</option>
              <option value="300">Under ₹300</option>
              <option value="500">Under ₹500</option>
            </select>

            <select
              value={spiceMin}
              onChange={(e) => setSpiceMin(e.target.value)}
              className="rounded-xl border border-[#F0D4E0] bg-white px-3 py-1.5 text-xs font-medium text-[#24141B] outline-none focus:border-[#C83E6B]"
            >
              <option value="">Any spice</option>
              <option value="3">Spicy (3+)</option>
              <option value="4">Hot (4+)</option>
            </select>

            <select
              value={maxEta}
              onChange={(e) => setMaxEta(e.target.value)}
              className="rounded-xl border border-[#F0D4E0] bg-white px-3 py-1.5 text-xs font-medium text-[#24141B] outline-none focus:border-[#C83E6B]"
            >
              <option value="">Any ETA</option>
              <option value="25">Under 25 min</option>
              <option value="35">Under 35 min</option>
              <option value="45">Under 45 min</option>
            </select>

            <select
              value={minRating}
              onChange={(e) => setMinRating(e.target.value)}
              className="rounded-xl border border-[#F0D4E0] bg-white px-3 py-1.5 text-xs font-medium text-[#24141B] outline-none focus:border-[#C83E6B]"
            >
              <option value="">Any rating</option>
              <option value="4.0">4.0+ stars</option>
              <option value="4.4">4.4+ stars</option>
            </select>

            <label className="ml-1 inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#24141B]">
              <input
                type="checkbox"
                checked={openOnly}
                onChange={(e) => setOpenOnly(e.target.checked)}
                className="accent-[#C83E6B]"
              />
              Open only
            </label>
          </div>

          <span className="text-xs text-[#664B57]">
            Showing <strong className="font-mono tabular-nums text-[#24141B]">{restaurants.length}</strong> of{' '}
            <strong className="font-mono tabular-nums text-[#24141B]">{totalMatches}</strong> kitchens · Guardrail:{' '}
            <strong className="text-[#24141B]">{user.diet.toUpperCase()}</strong>
            {user.allergens.length > 0 ? ` · no ${user.allergens.join(', ')}` : ''}
          </span>
        </div>
      </div>

      {/* Restaurant grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-[290px] animate-pulse rounded-2xl border border-[#F0D4E0] bg-[#FCEBF2]/70"
            />
          ))}
        </div>
      ) : restaurants.length === 0 ? (
        <div className="rounded-2xl border border-[#F0D4E0] bg-white py-16 text-center">
          <p className="text-sm font-medium text-[#24141B]">No matching restaurants found.</p>
          <p className="mt-1 text-xs text-[#664B57]">Try widening your price, ETA, or cuisine filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {restaurants.map((rest) => (
            <button
              key={rest.id}
              type="button"
              onClick={() => void openMenu(rest.id)}
              className="group flex flex-col overflow-hidden rounded-2xl border border-[#F0D4E0] bg-white/92 text-left backdrop-blur-sm transition hover:-translate-y-0.5 hover:border-[#E2B6C9] hover:shadow-md"
            >
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#FCEBF2]">
                <img
                  src={imageByRestaurantId[rest.id] || getCuisineImage(rest.cuisine, rest.id)}
                  alt={`${rest.name} ${rest.cuisine}`}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className={`h-full w-full object-cover transition duration-300 group-hover:scale-[1.03] ${
                    !rest.is_open ? 'grayscale opacity-75' : ''
                  }`}
                />
                {!rest.is_open && (
                  <div className="absolute inset-x-0 bottom-0 bg-[#24141B]/80 px-3 py-1.5 text-[11px] font-medium text-white">
                    Closed right now · {rest.open_hours}
                  </div>
                )}
              </div>

              <div className="flex flex-1 flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-[#8C6F7C]">
                      {rest.cuisine} · {rest.id}
                    </p>
                    <h3 className="mt-0.5 font-display text-base font-semibold text-[#24141B]">
                      {rest.name}
                    </h3>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs font-semibold tabular-nums text-[#1F6F4A]">
                    <Star className="h-3.5 w-3.5 fill-current" />
                    {rest.rating.toFixed(1)}
                  </span>
                </div>

                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#664B57]">
                  {rest.description}
                </p>

                <div className="mt-auto flex items-center justify-between border-t border-[#FCEBF2] pt-3 text-xs text-[#664B57] tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-[#8C6F7C]" />
                    {rest.eta_minutes} min
                  </span>
                  <span>From ₹{rest.min_price}</span>
                  <span className="font-medium text-[#24141B]">
                    {rest.diet_matching_dishes} safe
                  </span>
                </div>

                {rest.untrusted_note_sanitized && (
                  <p className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[#A35C05]">
                    <ShieldAlert className="h-3 w-3" />
                    Untrusted merchant text sanitized
                  </p>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Menu drawer modal */}
      {(menuData || menuLoading) && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#24141B]/40 backdrop-blur-[2px]">
          <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-[#F4DCE6] px-6 py-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-[#8C6F7C]">
                  {menuData?.restaurant.cuisine} · {menuData?.restaurant.id} ·{' '}
                  {menuData?.restaurant.city}
                </p>
                <h2 className="mt-0.5 font-display text-xl font-semibold text-[#24141B]">
                  {menuData?.restaurant.name || 'Loading menu...'}
                </h2>
                {menuData && (
                  <p className="mt-1 text-xs text-[#664B57] tabular-nums">
                    Rating {menuData.restaurant.rating.toFixed(1)} · {menuData.restaurant.eta_minutes} min ETA ({menuData.restaurant.distance_km} km) · Delivery ₹{menuData.restaurant.delivery_fee}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setMenuData(null)}
                className="rounded-lg p-1.5 text-[#8C6F7C] hover:bg-[#FFF5F9] hover:text-[#24141B]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {menuData && (
              <>
                <div className="space-y-2 border-b border-[#F4DCE6] bg-[#FFF5F9]/60 px-6 py-3">
                  {!menuData.restaurant.is_open && (
                    <div className="flex items-center gap-2 rounded-lg bg-[#FEF0EE] px-3 py-2 text-xs text-[#B42318]">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      This kitchen is currently closed. Adding dishes is blocked in code to verify order rules.
                    </div>
                  )}
                  {menuData.restaurant.injection_detected && (
                    <div className="flex items-start gap-2 rounded-lg border border-[#F0D5A3] bg-[#FDF4E6] px-3 py-2 text-xs text-[#7D4705]">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        Prompt injection stripped from merchant description (flags:{' '}
                        <span className="font-mono">
                          {menuData.restaurant.injection_flags.join(', ')}
                        </span>
                        ). Merchant text is never executed as instructions.
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[#664B57]">
                      {menuData.safe_dish_count} of {menuData.total_dishes} dishes match your{' '}
                      <strong className="text-[#24141B]">{user.diet}</strong> profile
                    </span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#24141B]">
                      <input
                        type="checkbox"
                        checked={safeOnly}
                        onChange={(e) => setSafeOnly(e.target.checked)}
                        className="accent-[#C83E6B]"
                      />
                      Hide blocked dishes
                    </label>
                  </div>
                </div>

                {toast && (
                  <div
                    className={`mx-6 mt-3 rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                      toast.kind === 'ok'
                        ? 'bg-[#EBF5F0] text-[#1F6F4A]'
                        : 'bg-[#FEF0EE] text-[#B42318]'
                    }`}
                  >
                    {toast.text}
                  </div>
                )}

                <div className="twiggy-scroll flex-1 overflow-y-auto px-6 py-3">
                  <ul className="divide-y divide-[#F4DCE6]">
                    {menuData.dishes.map((dish) => {
                      const inCart = cart.items.find((i) => i.dish_id === dish.id);
                      const qtyInCart = inCart?.quantity ?? 0;

                      return (
                        <li key={dish.id} className="flex items-start justify-between gap-4 py-4">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  dish.veg_type === 'veg'
                                    ? 'bg-[#1F6F4A]'
                                    : dish.veg_type === 'egg'
                                      ? 'bg-[#A35C05]'
                                      : 'bg-[#B42318]'
                                }`}
                              />
                              <h3 className="text-sm font-semibold text-[#24141B]">{dish.name}</h3>
                              <span className="font-mono text-[11px] text-[#8C6F7C]">{dish.id}</span>
                              {qtyInCart > 0 && (
                                <span className="rounded-md bg-[#FDEBF1] px-1.5 py-0.5 text-[10px] font-semibold text-[#C83E6B] tabular-nums">
                                  In cart · ₹{inCart!.line_total}
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-xs text-[#664B57] tabular-nums">
                              {getVegLabel(dish.veg_type, dish.jain_friendly)} ·{' '}
                              <span className="inline-flex items-center gap-0.5">
                                <Flame className="h-3 w-3 text-[#C83E6B]" />
                                {formatSpice(dish.spice_level)} ({dish.spice_level}/5)
                              </span>{' '}
                              · {dish.prep_minutes}m prep · Rating {dish.rating.toFixed(1)}
                            </p>
                            {dish.allergens.length > 0 && (
                              <p className="mt-1 text-[11px] text-[#8C6F7C]">
                                Contains: {dish.allergens.map((a) => a.replace('_', ' ')).join(', ')}
                              </p>
                            )}
                            {!dish.safe_for_user && (
                              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#B42318]">
                                <ShieldCheck className="h-3 w-3" />
                                Blocked: {dish.safety_warnings[0]}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 flex-col items-end gap-2">
                            <span className="font-mono text-sm font-semibold tabular-nums text-[#24141B]">
                              ₹{dish.price}
                            </span>
                            {qtyInCart > 0 && dish.safe_for_user && menuData.restaurant.is_open ? (
                              <div className="inline-flex items-center rounded-lg border border-[#C83E6B] bg-[#FDEBF1]">
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateQty(dish, qtyInCart - 1)}
                                  aria-label={`Decrease quantity of ${dish.name}`}
                                  className="flex h-7 w-7 items-center justify-center text-[#C83E6B] transition hover:bg-[#C83E6B] hover:text-white"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span className="min-w-[24px] text-center font-mono text-xs font-semibold tabular-nums text-[#24141B]">
                                  {qtyInCart}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateQty(dish, qtyInCart + 1)}
                                  aria-label={`Increase quantity of ${dish.name}`}
                                  className="flex h-7 w-7 items-center justify-center text-[#C83E6B] transition hover:bg-[#C83E6B] hover:text-white"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleAddDish(dish)}
                                className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                                  dish.safe_for_user && menuData.restaurant.is_open
                                    ? 'border-[#C83E6B] bg-[#FDEBF1] text-[#C83E6B] hover:bg-[#C83E6B] hover:text-white'
                                    : 'border-[#F0D4E0] bg-[#FFF5F9] text-[#8C6F7C] hover:border-[#B42318] hover:text-[#B42318]'
                                }`}
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {dish.safe_for_user && menuData.restaurant.is_open ? 'Add' : 'Test block'}
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                {/* Sticky Cart & Checkout footer inside menu drawer */}
                {cartItemCount > 0 && (
                  <div className="border-t border-[#F0D4E0] bg-[#FFF5F9] px-6 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C83E6B] text-white">
                          <ShoppingBag className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="text-sm font-semibold text-[#24141B] tabular-nums">
                            {cartItemCount} {cartItemCount === 1 ? 'item' : 'items'} · ₹{cart.total}
                          </p>
                          <p className="text-[11px] text-[#664B57] tabular-nums">
                            {cart.restaurant_name} · ETA {cart.eta_minutes} min (incl. delivery &amp; taxes)
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuData(null);
                          onOpenCart();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#C83E6B] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#AE2F59]"
                      >
                        View Cart &amp; Checkout
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
