import React, { useEffect, useRef, useState } from 'react';
import {
  Bike,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Clock,
  Package,
  PackageCheck,
  Radio,
  ReceiptText,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import type { Order, OrderStatus } from '../types.ts';
import { api, getAuthToken } from '../lib/api.ts';

interface OrdersViewProps {
  orders: Order[];
  recentOrderId?: string | null;
  onDismissBanner?: () => void;
  onOrdersUpdated: (orders: Order[]) => void;
  onOrderSingleUpdate: (order: Order) => void;
  onReorderDish: (dishId: string, quantity: number) => Promise<void>;
  onReorderOrder?: (order: Order) => Promise<void>;
}

const STEPS: Array<{
  key: OrderStatus;
  label: string;
  subtitle: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'PLACED', label: 'Placed', subtitle: 'Sent to kitchen', Icon: ReceiptText },
  { key: 'ACCEPTED', label: 'Accepted', subtitle: 'Kitchen confirmed', Icon: CheckCircle2 },
  { key: 'PREPARING', label: 'Preparing', subtitle: 'Cooking fresh', Icon: ChefHat },
  { key: 'OUT_FOR_DELIVERY', label: 'Out for delivery', subtitle: 'On the way', Icon: Bike },
  { key: 'DELIVERED', label: 'Delivered', subtitle: 'Arrived safely', Icon: PackageCheck },
];

export function OrdersView({
  orders,
  recentOrderId,
  onDismissBanner,
  onOrdersUpdated,
  onOrderSingleUpdate,
  onReorderDish,
  onReorderOrder,
}: OrdersViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedTimeline, setExpandedTimeline] = useState<Record<string, boolean>>({});
  const [streamMode, setStreamMode] = useState<'live' | 'polling'>('live');
  const lastStatusRef = useRef<Map<string, OrderStatus>>(new Map());

  const activeOrderKey = orders
    .filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED')
    .map((o) => `${o.order_id}:${o.status}`)
    .join(',');

  function recordBackendUpdate(updated: Order) {
    const prevStatus = lastStatusRef.current.get(updated.order_id);
    if (prevStatus && prevStatus !== updated.status) {
      setNotice(
        `Order ${updated.order_id} is now ${updated.status.replace(/_/g, ' ')}.`
      );
    }
    lastStatusRef.current.set(updated.order_id, updated.status);
    onOrderSingleUpdate(updated);
  }

  // Initialize status snapshot map so initial load doesn't fire false notices
  useEffect(() => {
    for (const o of orders) {
      if (!lastStatusRef.current.has(o.order_id)) {
        lastStatusRef.current.set(o.order_id, o.status);
      }
    }
  }, [orders]);

  // Real-time SSE subscriptions with automatic polling fallback for active orders
  useEffect(() => {
    const token = getAuthToken();
    const active = orders.filter(
      (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
    );
    if (!token || active.length === 0) {
      setStreamMode('live');
      return;
    }

    let cancelled = false;
    let pollTimer: number | null = null;
    const sources: EventSource[] = [];
    let erroredStreams = 0;

    const startPollingFallback = () => {
      if (cancelled || pollTimer !== null) return;
      setStreamMode('polling');
      pollTimer = window.setInterval(() => {
        void api
          .orders()
          .then((res) => {
            if (cancelled) return;
            for (const o of res.orders) {
              const prev = lastStatusRef.current.get(o.order_id);
              if (prev && prev !== o.status) {
                setNotice(`Order ${o.order_id} is now ${o.status.replace(/_/g, ' ')}.`);
              }
              lastStatusRef.current.set(o.order_id, o.status);
            }
            onOrdersUpdated(res.orders);
          })
          .catch(() => {
            // Keep existing backend-confirmed data on transient error
          });
      }, 4000);
    };

    if (typeof EventSource === 'undefined') {
      startPollingFallback();
    } else {
      setStreamMode('live');
      for (const ord of active) {
        const es = new EventSource(
          `/api/orders/${encodeURIComponent(ord.order_id)}/stream?token=${encodeURIComponent(token)}`
        );
        es.onmessage = (ev) => {
          try {
            const updated = JSON.parse(ev.data) as Order;
            if (updated?.order_id) {
              recordBackendUpdate(updated);
            }
          } catch {
            // Ignore SSE keepalive comments
          }
        };
        es.onerror = () => {
          erroredStreams += 1;
          es.close();
          if (erroredStreams >= 1) {
            startPollingFallback();
          }
        };
        sources.push(es);
      }
    }

    return () => {
      cancelled = true;
      for (const es of sources) es.close();
      if (pollTimer !== null) window.clearInterval(pollTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrderKey]);

  async function handleCancel(orderId: string) {
    setBusyId(orderId);
    setError(null);
    setNotice(null);
    try {
      const res = await api.cancelOrder(orderId, 'Cancelled by user');
      recordBackendUpdate(res.order);
      setNotice(`Order ${res.order.order_id} was cancelled.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel order.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRefresh() {
    setError(null);
    try {
      const res = await api.orders();
      onOrdersUpdated(res.orders);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh orders.');
    }
  }

  async function handleReorder(order: Order) {
    setBusyId(order.order_id);
    setError(null);
    try {
      if (onReorderOrder) {
        await onReorderOrder(order);
      } else if (order.items[0]) {
        await onReorderDish(order.items[0].dish_id, order.items[0].quantity);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reorder items.');
    } finally {
      setBusyId(null);
    }
  }

  if (orders.length === 0) {
    return (
      <div className="rounded-2xl border border-[#F0D4E0] bg-white px-6 py-20 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#FFF5F9] text-[#8C6F7C]">
          <Package className="h-5 w-5" />
        </div>
        <h2 className="font-display text-lg font-semibold text-[#24141B]">No orders yet</h2>
        <p className="mx-auto mt-1 max-w-sm text-sm text-[#664B57]">
          Add dishes from Explore or Genie, preview your order for a confirmation ID, and place it to watch live tracking progress automatically from PLACED to DELIVERED.
        </p>
      </div>
    );
  }

  const hasActiveOrders = orders.some(
    (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
  );
  const recentOrder = recentOrderId
    ? orders.find((o) => o.order_id === recentOrderId)
    : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-xl font-semibold text-[#24141B]">Live Orders</h2>
            {hasActiveOrders && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1F6F4A]/20 bg-[#EBF5F0] px-2.5 py-0.5 text-[11px] font-medium text-[#1F6F4A]">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#1F6F4A] opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[#1F6F4A]" />
                </span>
                <Radio className="h-3 w-3" />
                {streamMode === 'live' ? 'Live SSE updates' : 'Auto-syncing'}
              </span>
            )}
          </div>
          <p className="text-xs text-[#664B57]">
            Order stages update automatically from the kitchen through delivery with no refresh needed.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          className="rounded-lg border border-[#F0D4E0] bg-white px-3 py-1.5 text-xs font-medium text-[#24141B] hover:bg-[#FFF5F9]"
        >
          Refresh
        </button>
      </div>

      {recentOrder && (
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-[#1F6F4A]/25 bg-[#EBF5F0] px-4 py-3.5 text-xs text-[#1F6F4A]">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="text-sm font-semibold">
                Order placed! · {recentOrder.order_id}
              </p>
              <p className="mt-0.5 text-[#1F6F4A]/90 tabular-nums">
                {recentOrder.restaurant_name} · ₹{recentOrder.total} · Confirmation{' '}
                <span className="font-mono font-semibold">{recentOrder.confirmation_id}</span> · ETA{' '}
                {recentOrder.eta_minutes} min. Tracking updates automatically as your order moves from Placed to Delivered.
              </p>
            </div>
          </div>
          {onDismissBanner && (
            <button
              type="button"
              onClick={onDismissBanner}
              aria-label="Dismiss order placed banner"
              className="rounded-md p-1 text-[#1F6F4A]/70 hover:bg-white/60 hover:text-[#1F6F4A]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#1F6F4A]/20 bg-[#EBF5F0] px-4 py-2 text-xs font-medium text-[#1F6F4A]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-[#FEF0EE] px-4 py-2.5 text-xs text-[#B42318]">{error}</div>
      )}

      {orders.map((order, orderIndex) => {
        const currentStepIdx = STEPS.findIndex((s) => s.key === order.status);
        const isCancelled = order.status === 'CANCELLED';
        const isDelivered = order.status === 'DELIVERED';
        const canCancel =
          order.status === 'PLACED' ||
          order.status === 'ACCEPTED' ||
          order.status === 'PREPARING';
        const isTimelineOpen =
          expandedTimeline[order.order_id] ??
          (order.order_id === recentOrderId || orderIndex === 0);
        const progressPct =
          currentStepIdx <= 0
            ? 0
            : Math.min(100, (currentStepIdx / (STEPS.length - 1)) * 100);
        const currentStepMeta = currentStepIdx >= 0 ? STEPS[currentStepIdx] : null;

        return (
          <div
            key={order.order_id}
            className={`rounded-2xl border bg-white p-5 transition-colors ${
              order.order_id === recentOrderId
                ? 'border-[#C83E6B]/45 ring-1 ring-[#C83E6B]/15'
                : 'border-[#F0D4E0]'
            }`}
          >
            {/* Top summary */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-[#24141B]">
                    {order.order_id}
                  </span>
                  <span className="text-xs text-[#8C6F7C]">·</span>
                  <span className="text-sm font-semibold text-[#24141B]">
                    {order.restaurant_name}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#664B57] tabular-nums">
                  {order.delivery_address} · Confirmation{' '}
                  <span className="font-mono text-[#24141B]">{order.confirmation_id}</span> · ETA{' '}
                  {order.eta_minutes}m
                </p>
              </div>

              <div className="text-right">
                <p className="font-mono text-lg font-semibold tabular-nums text-[#24141B]">
                  ₹{order.total}
                </p>
                <p
                  className={`mt-0.5 inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                    isCancelled
                      ? 'bg-[#FEF0EE] text-[#B42318]'
                      : isDelivered
                        ? 'bg-[#EBF5F0] text-[#1F6F4A]'
                        : 'bg-[#FDEBF1] text-[#C83E6B]'
                  }`}
                >
                  {!isCancelled && !isDelivered && (
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#C83E6B]" />
                  )}
                  {order.status.replace(/_/g, ' ')}
                </p>
              </div>
            </div>

            {/* Animated Automatic Progress Tracker */}
            {!isCancelled ? (
              <div className="mt-5 rounded-xl border border-[#F4DCE6] bg-[#FFF9FB] px-4 py-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#24141B]">
                    {isDelivered
                      ? 'Your order has been delivered'
                      : currentStepMeta
                        ? `Now: ${currentStepMeta.label} — ${currentStepMeta.subtitle}`
                        : 'Tracking order'}
                  </span>
                  <span className="font-mono text-[11px] text-[#8C6F7C] tabular-nums">
                    Stage {Math.max(1, currentStepIdx + 1)} of {STEPS.length}
                  </span>
                </div>

                <div className="relative">
                  {/* Connecting background track */}
                  <div className="absolute top-4 right-5 left-5 h-1 rounded-full bg-[#F2D5E2]" />
                  {/* Smooth animated fill */}
                  <div className="pointer-events-none absolute top-4 right-5 left-5 overflow-hidden rounded-full">
                    <div
                      className={`h-1 rounded-full transition-all duration-700 ease-out ${
                        isDelivered
                          ? 'bg-[#1F6F4A]'
                          : 'bg-gradient-to-r from-[#1F6F4A] via-[#C83E6B] to-[#D94B7A]'
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>

                  {/* Stage nodes */}
                  <div className="relative z-10 grid grid-cols-5 gap-1">
                    {STEPS.map((step, idx) => {
                      const completed = isDelivered || idx < currentStepIdx;
                      const isCurrent = idx === currentStepIdx && !isDelivered;
                      const eventForStep = order.history.find((h) => h.status === step.key);
                      const Icon = step.Icon;

                      return (
                        <div key={step.key} className="flex flex-col items-center text-center">
                          <div className="relative">
                            {isCurrent && (
                              <span className="absolute -inset-1 animate-ping rounded-full bg-[#C83E6B]/25" />
                            )}
                            <span
                              className={`relative flex h-8 w-8 items-center justify-center rounded-full border-2 transition-all duration-500 ${
                                completed
                                  ? 'border-[#1F6F4A] bg-[#1F6F4A] text-white'
                                  : isCurrent
                                    ? 'border-[#C83E6B] bg-[#FDEBF1] text-[#C83E6B] shadow-sm'
                                    : 'border-[#EBC8D7] bg-white text-[#B297A3]'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5" />
                            </span>
                          </div>
                          <p
                            className={`mt-2 text-[11px] leading-tight ${
                              completed || isCurrent
                                ? 'font-semibold text-[#24141B]'
                                : 'text-[#8C6F7C]'
                            }`}
                          >
                            {step.label}
                          </p>
                          {eventForStep ? (
                            <p className="mt-0.5 font-mono text-[10px] text-[#664B57] tabular-nums">
                              {new Date(eventForStep.at).toLocaleTimeString()}
                            </p>
                          ) : (
                            <p className="mt-0.5 text-[10px] text-[#B297A3]">Pending</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#FEF0EE] px-3.5 py-2.5 text-xs text-[#B42318]">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>{order.history[order.history.length - 1]?.note || 'Order cancelled.'}</span>
              </div>
            )}

            {/* Itemized Bill Receipt */}
            <div className="mt-4 rounded-xl border border-[#F4DCE6] bg-[#FFF5F9]/60 p-3.5 text-xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#24141B]">
                  <ReceiptText className="h-3.5 w-3.5 text-[#C83E6B]" />
                  Order Receipt
                </span>
                <span className="text-[11px] font-medium text-[#1F6F4A]">
                  Payment confirmed
                </span>
              </div>

              <ul className="divide-y divide-[#F0D4E0]/60">
                {order.items.map((item) => (
                  <li
                    key={item.dish_id}
                    className="flex items-center justify-between gap-2 py-1.5 text-[#24141B]"
                  >
                    <span className="min-w-0 truncate">
                      <span className="font-mono font-semibold">{item.quantity}×</span>{' '}
                      {item.dish_name}{' '}
                      <span className="text-[#8C6F7C] tabular-nums">(₹{item.unit_price} ea)</span>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">₹{item.line_total}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 border-t border-[#F0D4E0] pt-2 text-[11px] text-[#664B57] sm:grid-cols-4">
                <div className="flex justify-between gap-2">
                  <span>Subtotal</span>
                  <span className="font-mono text-[#24141B] tabular-nums">₹{order.subtotal}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Delivery</span>
                  <span className="font-mono text-[#24141B] tabular-nums">
                    ₹{order.delivery_fee}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Taxes (5%)</span>
                  <span className="font-mono text-[#24141B] tabular-nums">₹{order.taxes}</span>
                </div>
                <div className="flex justify-between gap-2 font-semibold text-[#24141B]">
                  <span>Total</span>
                  <span className="font-mono tabular-nums">₹{order.total}</span>
                </div>
              </div>
            </div>

            {/* Actions & Timeline Toggle (no manual advance controls) */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#F4DCE6] pt-3.5 text-xs">
              <button
                type="button"
                onClick={() =>
                  setExpandedTimeline((prev) => ({
                    ...prev,
                    [order.order_id]: !isTimelineOpen,
                  }))
                }
                className="inline-flex items-center gap-1.5 font-medium text-[#664B57] hover:text-[#24141B]"
              >
                {isTimelineOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                Lifecycle timeline ({order.history.length})
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {canCancel && (
                  <button
                    type="button"
                    disabled={busyId === order.order_id}
                    onClick={() => void handleCancel(order.order_id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#F2C9C5] bg-white px-2.5 py-1.5 font-medium text-[#B42318] hover:bg-[#FEF0EE] disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel order
                  </button>
                )}
                {!isCancelled && !isDelivered && !canCancel && (
                  <span className="text-[11px] text-[#8C6F7C]">
                    Cannot cancel while out for delivery
                  </span>
                )}
                {(isDelivered || isCancelled) && order.items.length > 0 && (
                  <button
                    type="button"
                    disabled={busyId === order.order_id}
                    onClick={() => void handleReorder(order)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#F0D4E0] bg-white px-3 py-1.5 font-medium text-[#24141B] hover:bg-[#FFF5F9] disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reorder all items
                  </button>
                )}
              </div>
            </div>

            {/* Expandable Lifecycle Event Timeline */}
            {isTimelineOpen && (
              <ol className="mt-3 space-y-2 border-t border-[#FCEBF2] pt-3">
                {order.history.map((ev, idx) => (
                  <li key={`${ev.status}-${ev.at}-${idx}`} className="flex items-start gap-2.5 text-xs">
                    <span
                      className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                        ev.status === 'CANCELLED'
                          ? 'bg-[#B42318]'
                          : ev.status === 'DELIVERED'
                            ? 'bg-[#1F6F4A]'
                            : 'bg-[#C83E6B]'
                      }`}
                    />
                    <div className="flex flex-1 flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[#24141B]">
                          {ev.status.replace(/_/g, ' ')}
                        </span>
                        <span className="ml-2 text-[#664B57]">{ev.note}</span>
                      </div>
                      <span className="font-mono text-[11px] text-[#8C6F7C] tabular-nums">
                        {new Date(ev.at).toLocaleTimeString()}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            )}

            {isDelivered && !isTimelineOpen && (
              <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[#1F6F4A]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Delivered · {new Date(order.updated_at).toLocaleTimeString()}
              </div>
            )}
            {!isDelivered && !isCancelled && !isTimelineOpen && (
              <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[#8C6F7C]">
                <Clock className="h-3.5 w-3.5" />
                Last update: {order.history[order.history.length - 1]?.note}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
