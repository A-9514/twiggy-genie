import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  ExternalLink,
  Minus,
  Plus,
  RefreshCw,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { Cart, GroupOrder, Order, OrderPreview, User } from '../types.ts';
import { api } from '../lib/api.ts';

interface CartPanelProps {
  user: User;
  cart: Cart;
  pendingPreview: OrderPreview | null;
  onPreviewCreated: (preview: OrderPreview | null) => void;
  onCartUpdated: (cart: Cart) => void;
  onOrderPlaced: (order: Order) => void;
  onOpenExplore: () => void;
  onOpenGroupJoin?: (code: string) => void;
  onGroupBanner?: (summary: string) => void;
  onClose?: () => void;
}

export function CartPanel({
  user,
  cart,
  pendingPreview,
  onPreviewCreated,
  onCartUpdated,
  onOrderPlaced,
  onOpenExplore,
  onOpenGroupJoin,
  onGroupBanner,
  onClose,
}: CartPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [highValChecked, setHighValChecked] = useState(false);
  const [groupOrder, setGroupOrder] = useState<GroupOrder | null>(null);
  const [activeGroups, setActiveGroups] = useState<GroupOrder[]>([]);
  const [groupFeedback, setGroupFeedback] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [showJoinInput, setShowJoinInput] = useState(false);
  const [showStartPicker, setShowStartPicker] = useState(false);
  const [cityRestaurants, setCityRestaurants] = useState<
    Array<{ id: string; name: string; cuisine: string; eta_minutes: number }>
  >([]);
  const [loadingRestaurants, setLoadingRestaurants] = useState(false);
  const [friendName, setFriendName] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .listGroupOrders(user.city)
      .then((res) => {
        if (active) setActiveGroups(res.groups);
      })
      .catch(() => {
        if (active) setActiveGroups([]);
      });
    return () => {
      active = false;
    };
  }, [user.city, groupOrder]);

  const hasItems = cart.items.length > 0;
  const totalItems = cart.items.reduce((sum, i) => sum + i.quantity, 0);
  const overUserBudget = hasItems && cart.total > user.budget;
  const overHighValue = hasItems && cart.total > 2000;

  async function handleQty(dishId: string, nextQty: number) {
    setBusy(true);
    setError(null);
    try {
      const res = await api.updateCartQty(dishId, nextQty);
      onCartUpdated(res.cart);
      onPreviewCreated(null);
      setHighValChecked(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update quantity.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClear() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.clearCart();
      onCartUpdated(res.cart);
      onPreviewCreated(null);
      setHighValChecked(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear cart.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    setBusy(true);
    setError(null);
    try {
      const preview = await api.previewOrder();
      onPreviewCreated(preview);
      setHighValChecked(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not preview order.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePlaceOrder() {
    if (!pendingPreview) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.placeOrder(
        pendingPreview.confirmation_id,
        pendingPreview.requires_high_value_approval ? highValChecked : false
      );
      onOrderPlaced(res.order);
      onPreviewCreated(null);
      setHighValChecked(false);
      const fresh = await api.getCart();
      onCartUpdated(fresh.cart);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order could not be placed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartGroupOrder(restaurantId?: string) {
    const targetId = restaurantId || cart.restaurant_id;
    if (!targetId) return;
    setBusy(true);
    setError(null);
    setGroupFeedback(null);
    try {
      const res = await api.createGroupOrder(targetId);
      setGroupOrder(res.group);
      setShowStartPicker(false);
      setShowJoinInput(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group link.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleStartPicker() {
    const next = !showStartPicker;
    setShowStartPicker(next);
    setShowJoinInput(false);
    if (next && cityRestaurants.length === 0) {
      setLoadingRestaurants(true);
      try {
        const res = await api.restaurants({ city: user.city, open_only: true, limit: 8 });
        setCityRestaurants(
          res.restaurants.map((r) => ({
            id: r.id,
            name: r.name,
            cuisine: r.cuisine,
            eta_minutes: r.eta_minutes,
          }))
        );
      } catch {
        setError('Could not load open restaurants right now.');
      } finally {
        setLoadingRestaurants(false);
      }
    }
  }

  async function handleRefreshGroup() {
    if (!groupOrder) return;
    setBusy(true);
    setGroupFeedback(null);
    try {
      const res = await api.getGroupOrder(groupOrder.code);
      setGroupOrder(res.group);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh group order.');
    } finally {
      setBusy(false);
    }
  }

  async function handleMergeGroupOrder() {
    if (!groupOrder) return;
    setBusy(true);
    setError(null);
    setGroupFeedback(null);
    try {
      const res = await api.mergeGroupOrder(groupOrder.code);
      onCartUpdated(res.cart);
      onPreviewCreated(null);
      const summary =
        res.skipped.length > 0
          ? `Merged ${res.added_count} safe item(s); skipped ${res.skipped.length} item(s) blocked by diet/allergen guardrails.`
          : `Merged ${res.added_count} group item(s) into your cart.`;
      setGroupFeedback(summary);
      onGroupBanner?.(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not merge group items.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddFriendItem() {
    if (!groupOrder || !cart.items[0] || !friendName.trim()) return;
    setBusy(true);
    setGroupFeedback(null);
    try {
      const res = await api.addGroupOrderItem(
        groupOrder.code,
        cart.items[0].dish_id,
        friendName.trim(),
        1
      );
      setGroupOrder(res.group);
      setFriendName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add friend item.');
    } finally {
      setBusy(false);
    }
  }

  function handleCopyCode() {
    if (!groupOrder) return;
    const shareUrl = `${window.location.origin}/?group=${groupOrder.code}`;
    void navigator.clipboard?.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  function handleOpenJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned || !onOpenGroupJoin) return;
    onOpenGroupJoin(cleaned);
    setJoinCode('');
    setShowJoinInput(false);
  }

  return (
    <aside className="flex h-full flex-col rounded-2xl border border-[#F0D4E0] bg-white/90 shadow-[0_12px_36px_-18px_rgba(200,62,107,0.16)] backdrop-blur-md">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[#F4DCE6] px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-4 w-4 shrink-0 text-[#C83E6B]" />
            <h2 className="font-display text-base font-semibold tracking-tight text-[#24141B]">
              Live Cart
            </h2>
            {hasItems && (
              <span className="rounded-md bg-[#FDEBF1] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#C83E6B] tabular-nums">
                {totalItems}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-[#664B57]">
            {hasItems ? `${cart.restaurant_name} · ${cart.restaurant_id}` : 'Updates live with Genie tools'}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {hasItems && (
            <>
              <button
                type="button"
                onClick={() => void handleStartGroupOrder()}
                disabled={busy}
                title="Start shared group order"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#F0D4E0] px-2.5 text-xs font-medium text-[#664B57] transition hover:bg-[#FFF5F9] hover:text-[#24141B] disabled:opacity-50"
              >
                <Users className="h-3.5 w-3.5" />
                Group
              </button>
              <button
                type="button"
                onClick={handleClear}
                disabled={busy}
                title="Clear cart"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#F0D4E0] px-2 text-xs font-medium text-[#8C6F7C] transition hover:border-[#F2C9C5] hover:bg-[#FEF0EE] hover:text-[#B42318] disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Clear</span>
              </button>
            </>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cart drawer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#F0D4E0] text-[#664B57] transition hover:bg-[#FFF5F9] hover:text-[#24141B]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="twiggy-scroll flex-1 overflow-y-auto px-5 py-4">
        {!hasItems ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center py-4 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#FFF5F9] text-[#8C6F7C]">
              <ShoppingBag className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-[#24141B]">Your cart is empty</p>
            <p className="mt-1 max-w-[230px] text-xs leading-relaxed text-[#664B57]">
              Ask Genie to find dishes matching your diet &amp; allergens, or browse restaurants.
            </p>
            <button
              type="button"
              onClick={onOpenExplore}
              className="mt-4 rounded-lg border border-[#F0D4E0] bg-[#FFF5F9] px-3.5 py-2 text-xs font-medium text-[#24141B] transition hover:border-[#E2B6C9] hover:bg-[#FCEBF2]"
            >
              Explore restaurants
            </button>

            {/* Clear Group Order section — start one or join with a code */}
            <div className="mt-6 w-full rounded-xl border border-[#F0D4E0] bg-[#FFF9FB] p-3.5 text-left">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#24141B]">
                <Users className="h-3.5 w-3.5 text-[#C83E6B]" />
                Order with friends
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#664B57]">
                Start a shared link so friends can add their dishes from one restaurant, then merge safe items into one checkout.
              </p>

              <div className="mt-3 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleToggleStartPicker()}
                  className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                    showStartPicker
                      ? 'bg-[#C83E6B] text-white'
                      : 'border border-[#C83E6B]/30 bg-white text-[#C83E6B] hover:bg-[#FDEBF1]'
                  }`}
                >
                  Start group order
                </button>
                {onOpenGroupJoin && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowJoinInput((v) => !v);
                      setShowStartPicker(false);
                    }}
                    className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                      showJoinInput
                        ? 'bg-[#24141B] text-white'
                        : 'border border-[#F0D4E0] bg-white text-[#24141B] hover:bg-[#FFF5F9]'
                    }`}
                  >
                    Enter code
                  </button>
                )}
              </div>

              {showStartPicker && (
                <div className="mt-2.5 space-y-1.5 border-t border-[#F4DCE6] pt-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8C6F7C]">
                    Pick an open kitchen in {user.city}
                  </p>
                  {loadingRestaurants ? (
                    <p className="py-1 text-[11px] text-[#8C6F7C]">Loading kitchens...</p>
                  ) : (
                    <ul className="max-h-36 space-y-1 overflow-y-auto">
                      {cityRestaurants.map((r) => (
                        <li key={r.id}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleStartGroupOrder(r.id)}
                            className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#F0D4E0] bg-white px-2.5 py-1.5 text-left text-[11px] transition hover:border-[#C83E6B]/40 hover:bg-[#FFF5F9] disabled:opacity-50"
                          >
                            <span className="truncate font-medium text-[#24141B]">{r.name}</span>
                            <span className="shrink-0 text-[#8C6F7C]">{r.eta_minutes}m</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {showJoinInput && onOpenGroupJoin && (
                <form onSubmit={handleOpenJoinByCode} className="mt-2.5 flex gap-1.5 border-t border-[#F4DCE6] pt-2.5">
                  <input
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    placeholder="Paste code, e.g. TWG-A1B2C3"
                    className="flex-1 rounded-lg border border-[#F0D4E0] bg-white px-2.5 py-1.5 font-mono text-[11px] uppercase outline-none focus:border-[#C83E6B]"
                  />
                  <button
                    type="submit"
                    disabled={!joinCode.trim()}
                    className="rounded-lg bg-[#24141B] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
                  >
                    Join
                  </button>
                </form>
              )}

              {!groupOrder && activeGroups.length > 0 && onOpenGroupJoin && (
                <div className="mt-2.5 space-y-1 border-t border-[#F4DCE6] pt-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8C6F7C]">
                    Active in {user.city}
                  </p>
                  {activeGroups.slice(0, 3).map((g) => (
                    <button
                      key={g.code}
                      type="button"
                      onClick={() => onOpenGroupJoin(g.code)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-left text-[11px] ring-1 ring-[#F0D4E0] transition hover:ring-[#C83E6B]/40"
                    >
                      <span className="truncate text-[#24141B]">
                        <span className="font-semibold">{g.host_name}</span> · {g.restaurant_name}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] font-semibold text-[#C83E6B]">
                        {g.code}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {groupOrder && (
                <div className="mt-3 space-y-2 border-t border-[#F4DCE6] pt-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#24141B]">
                      {groupOrder.code} · {groupOrder.restaurant_name}
                    </span>
                    <button
                      type="button"
                      onClick={() => setGroupOrder(null)}
                      className="text-[#8C6F7C] hover:text-[#24141B]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <code className="flex-1 truncate rounded-md border border-[#F0D4E0] bg-white px-2 py-1 font-mono text-[10px] text-[#24141B]">
                      {`${window.location.origin}/?group=${groupOrder.code}`}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#F0D4E0] bg-white px-2 py-1 text-[11px] font-medium text-[#24141B] hover:bg-[#FCEBF2]"
                    >
                      {copied ? (
                        <Check className="h-3 w-3 text-[#1F6F4A]" />
                      ) : (
                        <Share2 className="h-3 w-3" />
                      )}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  {onOpenGroupJoin && (
                    <button
                      type="button"
                      onClick={() => onOpenGroupJoin(groupOrder.code)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#C83E6B] py-1.5 text-xs font-semibold text-white transition hover:bg-[#AE2F59]"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Open group order &amp; add dishes
                    </button>
                  )}
                </div>
              )}

              {error && (
                <p className="mt-2 rounded-lg bg-[#FEF0EE] px-2.5 py-1.5 text-[11px] text-[#B42318]">
                  {error}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* ETA + Guardrail inline bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FFF5F9] px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-[#24141B] tabular-nums">
                <Clock className="h-3.5 w-3.5 text-[#C83E6B]" />
                <span>{cart.eta_minutes} min ETA</span>
                <span className="text-[#8C6F7C]">
                  ({cart.prep_minutes}m prep + {cart.travel_minutes}m travel)
                </span>
              </div>
              <span className="inline-flex items-center gap-1 font-medium text-[#1F6F4A]">
                <ShieldCheck className="h-3.5 w-3.5" />
                {user.diet.toUpperCase()} safe
              </span>
            </div>

            {overUserBudget && !overHighValue && (
              <div className="flex items-start gap-2 rounded-xl border border-[#F0D5A3] bg-[#FDF4E6] px-3.5 py-2.5 text-xs text-[#7D4705]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Cart total <span className="font-mono tabular-nums font-medium">₹{cart.total}</span> exceeds your default budget (<span className="font-mono tabular-nums">₹{user.budget}</span>).
                </span>
              </div>
            )}

            {overHighValue && (
              <div className="flex items-start gap-2 rounded-xl border border-[#F2C9C5] bg-[#FEF0EE] px-3.5 py-2.5 text-xs text-[#912018]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Total exceeds <span className="font-mono tabular-nums font-semibold">₹2,000</span> safety threshold. Explicit re-confirmation is required in code before placing this order.
                </span>
              </div>
            )}

            {/* Items */}
            <ul className="divide-y divide-[#F4DCE6]">
              {cart.items.map((item) => (
                <li key={item.dish_id} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          item.veg_type === 'veg'
                            ? 'bg-[#1F6F4A]'
                            : item.veg_type === 'egg'
                              ? 'bg-[#A35C05]'
                              : 'bg-[#B42318]'
                        }`}
                        title={item.veg_type}
                      />
                      <p className="truncate text-sm font-medium text-[#24141B]">{item.dish_name}</p>
                    </div>
                    <p className="mt-0.5 text-xs text-[#8C6F7C] tabular-nums">
                      ₹{item.unit_price} each · Spice {item.spice_level}/5
                      {item.jain_friendly ? ' · Jain' : ''}
                    </p>
                  </div>

                  <div className="flex flex-col items-end gap-1.5">
                    <span className="font-mono text-sm font-medium text-[#24141B] tabular-nums">
                      ₹{item.line_total}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex items-center rounded-lg border border-[#F0D4E0] bg-[#FFF5F9]">
                        <button
                          type="button"
                          onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                          disabled={busy}
                          className="flex h-6 w-6 items-center justify-center text-[#664B57] hover:text-[#24141B] disabled:opacity-40"
                          aria-label={`Decrease quantity of ${item.dish_name}`}
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-[20px] text-center font-mono text-xs font-medium tabular-nums text-[#24141B]">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                          disabled={busy}
                          className="flex h-6 w-6 items-center justify-center text-[#664B57] hover:text-[#24141B] disabled:opacity-40"
                          aria-label={`Increase quantity of ${item.dish_name}`}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleQty(item.dish_id, 0)}
                        disabled={busy}
                        title={`Remove ${item.dish_name}`}
                        aria-label={`Remove ${item.dish_name}`}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-[#8C6F7C] transition hover:bg-[#FEF0EE] hover:text-[#B42318] disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            {/* Active confirmation preview card */}
            {pendingPreview && (
              <div className="rounded-xl border border-[#C83E6B]/35 bg-[#FDEBF1] p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide text-[#C83E6B]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Preview Ready
                  </span>
                  <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#24141B]">
                    {pendingPreview.confirmation_id}
                  </span>
                </div>

                <div className="mt-2 space-y-1 text-[#664B57]">
                  <p>
                    Restaurant:{' '}
                    <span className="font-medium text-[#24141B]">
                      {pendingPreview.restaurant_name} · ETA {pendingPreview.eta_minutes}m
                    </span>
                  </p>
                  <p>
                    Deliver to:{' '}
                    <span className="font-medium text-[#24141B]">{pendingPreview.delivery_address}</span>
                  </p>
                  <p className="tabular-nums">
                    Expires at:{' '}
                    <span className="font-mono text-[#24141B]">
                      {new Date(pendingPreview.expires_at).toLocaleTimeString()}
                    </span>
                  </p>
                </div>

                <ul className="mt-2.5 space-y-1 border-t border-[#C83E6B]/20 pt-2 text-[11px] text-[#24141B]">
                  {pendingPreview.items.map((pi) => (
                    <li key={pi.dish_id} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {pi.quantity}× {pi.dish_name}
                      </span>
                      <span className="font-mono tabular-nums">₹{pi.line_total}</span>
                    </li>
                  ))}
                  <li className="flex items-center justify-between border-t border-[#C83E6B]/15 pt-1 text-[#664B57]">
                    <span>Delivery + Taxes</span>
                    <span className="font-mono tabular-nums">
                      ₹{pendingPreview.delivery_fee} + ₹{pendingPreview.taxes}
                    </span>
                  </li>
                  <li className="flex items-center justify-between font-semibold text-[#24141B]">
                    <span>Preview Total</span>
                    <span className="font-mono tabular-nums">₹{pendingPreview.total}</span>
                  </li>
                </ul>

                {pendingPreview.requires_high_value_approval && (
                  <label className="mt-2.5 flex cursor-pointer items-start gap-2 rounded-lg border border-[#F2C9C5] bg-white p-2 text-[#912018]">
                    <input
                      type="checkbox"
                      checked={highValChecked}
                      onChange={(e) => setHighValChecked(e.target.checked)}
                      className="mt-0.5 accent-[#C83E6B]"
                    />
                    <span>I explicitly approve placing this order over ₹2,000 (₹{pendingPreview.total}).</span>
                  </label>
                )}
              </div>
            )}

            {/* Group order share box */}
            {groupOrder && (
              <div className="rounded-xl border border-[#F0D4E0] bg-[#FFF5F9] p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#24141B]">
                    Group Order · {groupOrder.code}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleRefreshGroup()}
                      disabled={busy}
                      title="Refresh friend items"
                      className="text-[#8C6F7C] hover:text-[#24141B] disabled:opacity-40"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setGroupOrder(null)}
                      className="text-[#8C6F7C] hover:text-[#24141B]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p className="mt-1 text-[#664B57]">
                  Share this link so friends can add dishes from {groupOrder.restaurant_name}:
                </p>
                <div className="mt-2 flex items-center gap-1.5">
                  <code className="flex-1 truncate rounded-md border border-[#F0D4E0] bg-white px-2 py-1 font-mono text-[11px] text-[#24141B]">
                    {`${window.location.origin}/?group=${groupOrder.code}`}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#F0D4E0] bg-white px-2.5 py-1 font-medium text-[#24141B] hover:bg-[#FCEBF2]"
                  >
                    {copied ? (
                      <Check className="h-3 w-3 text-[#1F6F4A]" />
                    ) : (
                      <Share2 className="h-3 w-3" />
                    )}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>

                {onOpenGroupJoin && (
                  <button
                    type="button"
                    onClick={() => onOpenGroupJoin(groupOrder.code)}
                    className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#C83E6B]/30 bg-white px-2.5 py-1.5 font-medium text-[#C83E6B] transition hover:bg-[#FDEBF1]"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Open friend view to add items
                  </button>
                )}

                <div className="mt-2.5 flex gap-1.5">
                  <input
                    value={friendName}
                    onChange={(e) => setFriendName(e.target.value)}
                    placeholder="Quick add friend name..."
                    className="flex-1 rounded-md border border-[#F0D4E0] bg-white px-2 py-1 text-xs outline-none focus:border-[#C83E6B]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddFriendItem()}
                    disabled={busy || !friendName.trim()}
                    className="rounded-md bg-[#24141B] px-2.5 py-1 font-medium text-white disabled:opacity-40"
                  >
                    +1 item
                  </button>
                </div>

                {groupOrder.items.length > 0 && (
                  <div className="mt-2.5 space-y-2 border-t border-[#F0D4E0] pt-2">
                    <ul className="space-y-1 text-[11px] text-[#664B57]">
                      {groupOrder.items.map((gi) => (
                        <li
                          key={`${gi.dish_id}-${gi.added_by}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="truncate">
                            <span className="font-medium text-[#24141B]">{gi.added_by}</span> added{' '}
                            {gi.quantity}× {gi.dish_name}
                          </span>
                          <span className="shrink-0 font-mono tabular-nums">
                            ₹{gi.unit_price * gi.quantity}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      onClick={() => void handleMergeGroupOrder()}
                      disabled={busy}
                      className="w-full rounded-md bg-[#C83E6B] py-1.5 text-xs font-semibold text-white transition hover:bg-[#AE2F59] disabled:opacity-50"
                    >
                      Merge {groupOrder.items.reduce((s, i) => s + i.quantity, 0)} item(s) with safety checks
                    </button>
                  </div>
                )}

                {groupFeedback && (
                  <p className="mt-2 rounded-md bg-[#EBF5F0] px-2.5 py-1.5 text-[11px] text-[#1F6F4A]">
                    {groupFeedback}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer Totals + Actions */}
      {hasItems && (
        <div className="border-t border-[#F4DCE6] bg-[#FFF5F9]/60 px-5 py-4">
          <div className="space-y-1.5 text-xs text-[#664B57]">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums text-[#24141B]">₹{cart.subtotal}</span>
            </div>
            <div className="flex justify-between">
              <span>Delivery ({cart.distance_km} km)</span>
              <span className="font-mono tabular-nums text-[#24141B]">₹{cart.delivery_fee}</span>
            </div>
            <div className="flex justify-between">
              <span>Taxes (5%)</span>
              <span className="font-mono tabular-nums text-[#24141B]">₹{cart.taxes}</span>
            </div>
            <div className="flex justify-between border-t border-[#F0D4E0] pt-2 text-sm font-semibold text-[#24141B]">
              <span>Total</span>
              <span className="font-mono tabular-nums">₹{cart.total}</span>
            </div>
          </div>

          {error && (
            <p className="mt-3 rounded-lg bg-[#FEF0EE] px-3 py-2 text-xs text-[#B42318]">{error}</p>
          )}

          <div className="mt-3.5 space-y-2">
            {!pendingPreview ? (
              <button
                type="button"
                onClick={handlePreview}
                disabled={busy}
                className="w-full rounded-xl bg-[#24141B] py-2.5 text-sm font-medium text-white transition hover:bg-[#3B222D] disabled:opacity-50"
              >
                {busy ? 'Validating guardrails...' : 'Preview order & get confirmation ID'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handlePlaceOrder}
                  disabled={
                    busy || (pendingPreview.requires_high_value_approval && !highValChecked)
                  }
                  className="w-full rounded-xl bg-[#C83E6B] py-2.5 text-sm font-semibold text-white transition hover:bg-[#AE2F59] disabled:opacity-50"
                >
                  {busy ? 'Placing order...' : `Place order · ₹${pendingPreview.total}`}
                </button>
                <button
                  type="button"
                  onClick={() => onPreviewCreated(null)}
                  className="w-full rounded-lg py-1.5 text-xs font-medium text-[#664B57] hover:text-[#24141B]"
                >
                  Modify cart / cancel preview
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
