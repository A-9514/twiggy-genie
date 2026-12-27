import React, { useEffect, useState } from 'react';
import { Plus, Users, X } from 'lucide-react';
import type { Cart, DishItem, GroupOrder } from '../types.ts';
import { api } from '../lib/api.ts';

interface GroupOrderJoinModalProps {
  code: string;
  defaultName: string;
  onClose: () => void;
  onMergedToCart: (cart: Cart, summary: string) => void;
}

export function GroupOrderJoinModal({
  code,
  defaultName,
  onClose,
  onMergedToCart,
}: GroupOrderJoinModalProps) {
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [dishes, setDishes] = useState<DishItem[]>([]);
  const [guestName, setGuestName] = useState(defaultName);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await api.getGroupOrder(code);
        if (!active) return;
        setGroup(res.group);
        const menuRes = await api.menu(res.group.restaurant_id, false);
        if (!active) return;
        setDishes(menuRes.dishes);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Group order link not found.');
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [code]);

  async function handleAdd(dish: DishItem) {
    if (!group || !guestName.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.addGroupOrderItem(group.code, dish.id, guestName.trim(), 1);
      setGroup(res.group);
      setNotice(`${guestName.trim()} added ${dish.name} (₹${dish.price}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add item.');
    } finally {
      setBusy(false);
    }
  }

  async function handleMerge() {
    if (!group) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.mergeGroupOrder(group.code);
      const summary =
        res.skipped.length > 0
          ? `Merged ${res.added_count} item(s). Skipped ${res.skipped.length} item(s) blocked by your safety profile.`
          : `Merged all ${res.added_count} group order item(s) into your cart.`;
      onMergedToCart(res.cart, summary);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not merge group items.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#24141B]/45 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#F0D4E0] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#F4DCE6] px-6 py-4">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[#C83E6B]" />
            <div>
              <h2 className="font-display text-lg font-semibold text-[#24141B]">
                Shared Group Order · {code}
              </h2>
              {group && (
                <p className="text-xs text-[#664B57]">
                  Hosted by {group.host_name} · {group.restaurant_name} ({group.city})
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8C6F7C] hover:bg-[#FFF5F9] hover:text-[#24141B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="twiggy-scroll flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {error && (
            <p className="rounded-xl bg-[#FEF0EE] px-3.5 py-2.5 text-xs text-[#B42318]">{error}</p>
          )}
          {notice && (
            <p className="rounded-xl bg-[#EBF5F0] px-3.5 py-2.5 text-xs text-[#1F6F4A]">{notice}</p>
          )}

          {group && (
            <>
              <div>
                <label className="block text-xs font-medium text-[#664B57]">Your name</label>
                <input
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Enter your name"
                  className="mt-1 w-full rounded-xl border border-[#F0D4E0] px-3 py-2 text-sm outline-none focus:border-[#C83E6B]"
                />
              </div>

              {group.items.length > 0 && (
                <div className="rounded-xl border border-[#F0D4E0] bg-[#FFF5F9] p-3.5">
                  <p className="text-xs font-semibold text-[#24141B]">
                    Added so far ({group.items.reduce((s, i) => s + i.quantity, 0)} items)
                  </p>
                  <ul className="mt-2 space-y-1 text-xs text-[#664B57]">
                    {group.items.map((item) => (
                      <li key={`${item.dish_id}-${item.added_by}`} className="flex justify-between">
                        <span>
                          <strong className="text-[#24141B]">{item.added_by}</strong>: {item.quantity}× {item.dish_name}
                        </span>
                        <span className="font-mono tabular-nums">
                          ₹{item.unit_price * item.quantity}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <p className="mb-2 text-xs font-semibold text-[#24141B]">
                  Menu from {group.restaurant_name}
                </p>
                <ul className="divide-y divide-[#F4DCE6]">
                  {dishes.slice(0, 12).map((dish) => (
                    <li key={dish.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div>
                        <p className="text-sm font-medium text-[#24141B]">{dish.name}</p>
                        <p className="text-[11px] text-[#8C6F7C] tabular-nums">
                          {dish.veg_type} · Spice {dish.spice_level}/5 · ₹{dish.price}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy || !guestName.trim()}
                        onClick={() => void handleAdd(dish)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#C83E6B] bg-[#FDEBF1] px-2.5 py-1 text-xs font-medium text-[#C83E6B] hover:bg-[#C83E6B] hover:text-white disabled:opacity-40"
                      >
                        <Plus className="h-3 w-3" />
                        Add
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>

        {group && group.items.length > 0 && (
          <div className="border-t border-[#F4DCE6] bg-[#FFF5F9] px-6 py-3.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleMerge()}
              className="w-full rounded-xl bg-[#24141B] py-2.5 text-sm font-semibold text-white hover:bg-[#3B222D] disabled:opacity-50"
            >
              Merge group items into my cart (with safety checks)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
