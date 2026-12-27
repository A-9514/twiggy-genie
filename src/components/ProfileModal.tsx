import React, { useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import type { Diet, User } from '../types.ts';
import { api } from '../lib/api.ts';

interface ProfileModalProps {
  user: User;
  cities: string[];
  allAllergens: string[];
  initialTab?: 'profile' | 'login' | 'signup';
  isDemoUser?: boolean;
  onClose: () => void;
  onUserChanged: (user: User, token?: string, isDemo?: boolean) => void;
  onLogout: () => void;
}

const DIET_OPTIONS: Array<{ value: Diet; label: string; hint: string }> = [
  { value: 'veg', label: 'Vegetarian', hint: 'Plant + dairy only' },
  { value: 'jain', label: 'Jain', hint: 'Veg + jain_friendly only' },
  { value: 'eggetarian', label: 'Eggetarian', hint: 'Veg or egg dishes' },
  { value: 'nonveg', label: 'Non-Veg', hint: 'All dishes allowed' },
];

export function ProfileModal({
  user,
  cities,
  allAllergens,
  initialTab = 'profile',
  isDemoUser = false,
  onClose,
  onUserChanged,
  onLogout,
}: ProfileModalProps) {
  const [tab, setTab] = useState<'profile' | 'login' | 'signup'>(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // Profile fields
  const [name, setName] = useState(initialTab === 'signup' ? '' : user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(initialTab === 'signup' ? '' : user.address);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);

  // Auth fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSavedMsg(null);
    try {
      const res = await api.updateProfile({
        name: name.trim() || 'Aishwarya',
        city,
        address,
        diet,
        allergens,
        budget: Number(budget) || 500,
      });
      onUserChanged(res.user);
      setSavedMsg('Profile guardrails updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address (e.g. name@gmail.com).');
      return;
    }
    setBusy(true);
    try {
      const res = await api.login(trimmedEmail, password);
      onUserChanged(res.user, res.token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address (e.g. aishwarya@gmail.com).');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.signup({
        email: trimmedEmail,
        password,
        name: name.trim() || 'Aishwarya',
        city,
        address: address.trim() || undefined,
        diet,
        allergens,
        budget: Number(budget) || 500,
      });
      onUserChanged(res.user, res.token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign up failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#24141B]/45 p-3 backdrop-blur-[2px] sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#F0D4E0] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#F4DCE6] px-5 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#C83E6B]" />
            <h2 className="font-display text-base font-semibold text-[#24141B]">
              Account &amp; Safety Profile
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8C6F7C] hover:bg-[#FFF5F9] hover:text-[#24141B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode switch */}
        <div className="flex gap-1 border-b border-[#F4DCE6] bg-[#FFF5F9] px-5 py-1.5">
          {(
            [
              { id: 'profile', label: 'Current profile' },
              { id: 'signup', label: 'Create account' },
              { id: 'login', label: 'Sign in' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setError(null);
                setSavedMsg(null);
                if (t.id === 'signup') {
                  setName('');
                  setAddress('');
                } else if (t.id === 'profile') {
                  setName(user.name);
                  setAddress(user.address);
                }
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === t.id
                  ? 'border border-[#F0D4E0] bg-white text-[#24141B] shadow-xs'
                  : 'text-[#664B57] hover:text-[#24141B]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="twiggy-scroll flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <p className="mb-3 rounded-lg bg-[#FEF0EE] px-3 py-2 text-xs text-[#B42318]">
              {error}
            </p>
          )}
          {savedMsg && (
            <p className="mb-3 rounded-lg bg-[#EBF5F0] px-3 py-2 text-xs text-[#1F6F4A]">
              {savedMsg}
            </p>
          )}

          {tab === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#664B57]">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="aishwarya@gmail.com"
                  className="mt-1 w-full rounded-xl border border-[#F0D4E0] px-3.5 py-2 text-sm outline-none focus:border-[#C83E6B]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#664B57]">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="mt-1 w-full rounded-xl border border-[#F0D4E0] px-3.5 py-2 text-sm outline-none focus:border-[#C83E6B]"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#24141B] py-2.5 text-sm font-medium text-white hover:bg-[#3B222D] disabled:opacity-50"
              >
                {busy ? 'Signing in...' : 'Sign in'}
              </button>
            </form>
          ) : (
            <form
              onSubmit={tab === 'signup' ? handleSignup : handleSaveProfile}
              className="space-y-3"
            >
              {tab === 'signup' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#664B57]">Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="aishwarya@gmail.com"
                      className="mt-1 w-full rounded-xl border border-[#F0D4E0] px-3 py-1.5 text-sm outline-none focus:border-[#C83E6B]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#664B57]">
                      Password (min 6)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="mt-1 w-full rounded-xl border border-[#F0D4E0] px-3 py-1.5 text-sm outline-none focus:border-[#C83E6B]"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#664B57]">Full name</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Aishwarya"
                    className="mt-1 w-full rounded-xl border border-[#F0D4E0] px-3 py-1.5 text-sm outline-none focus:border-[#C83E6B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#664B57]">City</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-sm outline-none focus:border-[#C83E6B]"
                  >
                    {cities.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#664B57]">
                    Delivery address
                  </label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#F0D4E0] px-3 py-2 text-sm outline-none focus:border-[#C83E6B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#664B57]">
                    Default budget (₹)
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={50000}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-[#F0D4E0] px-3 py-2 font-mono text-sm tabular-nums outline-none focus:border-[#C83E6B]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#664B57]">
                  Diet guardrail (enforced in code)
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {DIET_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDiet(opt.value)}
                      className={`rounded-xl border px-3 py-2 text-left transition ${
                        diet === opt.value
                          ? 'border-[#C83E6B] bg-[#FDEBF1]'
                          : 'border-[#F0D4E0] hover:bg-[#FFF5F9]'
                      }`}
                    >
                      <span className="block text-xs font-semibold text-[#24141B]">{opt.label}</span>
                      <span className="block text-[11px] text-[#664B57]">{opt.hint}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#664B57]">
                  Allergens to strictly block
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {allAllergens.map((item) => {
                    const active = allergens.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => toggleAllergen(item)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium capitalize transition ${
                          active
                            ? 'border-[#B42318] bg-[#FEF0EE] text-[#B42318]'
                            : 'border-[#F0D4E0] bg-white text-[#664B57] hover:bg-[#FFF5F9]'
                        }`}
                      >
                        {item.replace('_', ' ')}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#24141B] py-2.5 text-sm font-medium text-white transition hover:bg-[#3B222D] disabled:opacity-50"
              >
                {busy
                  ? 'Saving...'
                  : tab === 'signup'
                    ? 'Create isolated account'
                    : 'Save safety profile'}
              </button>

              {tab === 'profile' && (
                <div className="flex items-center justify-between border-t border-[#F4DCE6] pt-3 text-xs">
                  <span className="text-[#8C6F7C]">
                    {isDemoUser ? 'Guest demo session' : user.email}
                  </span>
                  <button
                    type="button"
                    onClick={onLogout}
                    className="font-semibold text-[#B42318] hover:underline"
                  >
                    {isDemoUser ? 'Exit to Sign in' : 'Sign out'}
                  </button>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
