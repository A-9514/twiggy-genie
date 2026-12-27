import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  ShieldCheck,
  UtensilsCrossed,
} from 'lucide-react';
import type { Diet, User } from '../types.ts';
import { api } from '../lib/api.ts';
import { AnimatedFoodBackdrop } from './AnimatedFoodBackdrop.tsx';

interface AuthScreenProps {
  cities: string[];
  allAllergens: string[];
  datasetStats: {
    restaurants: number;
    dishes: number;
    intents: number;
  };
  initialMode?: 'login' | 'signup';
  onAuthenticated: (user: User, token: string, isDemo: boolean) => void;
}

const DIET_OPTIONS: Array<{ value: Diet; label: string }> = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'jain', label: 'Jain' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'nonveg', label: 'Non-Veg' },
];

interface DishShowcase {
  src: string;
  alt: string;
  title: string;
  cuisine: string;
  eta: string;
}

const SHOWCASE_DISHES: DishShowcase[] = [
  {
    src: '/src/assets/images/food_biryani_1798302319797.jpg',
    alt: 'Freshly prepared Hyderabadi dum biryani in clay pot',
    title: 'Hyderabadi Dum Biryani',
    cuisine: 'Biryani · Royal Spice',
    eta: '28 mins',
  },
  {
    src: '/src/assets/images/food_south_indian_1798302321278.jpg',
    alt: 'Crisp masala dosa with coconut chutney and sambar',
    title: 'Ghee Roast Masala Dosa',
    cuisine: 'South Indian · Vegetarian',
    eta: '22 mins',
  },
  {
    src: '/src/assets/images/food_north_indian_1798302322442.jpg',
    alt: 'Rich North Indian paneer curry with butter naan',
    title: 'Paneer Lababdar & Naan',
    cuisine: 'North Indian · Classic',
    eta: '30 mins',
  },
  {
    src: '/src/assets/images/food_street_chaat_1798302324154.jpg',
    alt: 'Fresh street-style pani puri and crispy chaat',
    title: 'Signature Street Chaat',
    cuisine: 'Chaat · Tangy & Fresh',
    eta: '19 mins',
  },
  {
    src: '/src/assets/images/food_pan_asian_1798302323181.jpg',
    alt: 'Steaming pan-Asian wok noodles and dumplings',
    title: 'Wok Noodles & Dim Sum',
    cuisine: 'Pan-Asian · Savory',
    eta: '26 mins',
  },
  {
    src: '/src/assets/images/food_healthy_bowl_1798302324708.jpg',
    alt: 'Vibrant healthy grain and roasted vegetable bowl',
    title: 'Harvest Grain Bowl',
    cuisine: 'Healthy · Allergen-Aware',
    eta: '24 mins',
  },
];

export function AuthScreen({
  cities,
  allAllergens,
  datasetStats,
  initialMode = 'login',
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [failedSlides, setFailedSlides] = useState<Record<number, boolean>>({});

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState(cities[0] || 'Bengaluru');
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SHOWCASE_DISHES.length);
    }, 4500);
    return () => window.clearInterval(timer);
  }, []);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') {
        const res = await api.login(email, password);
        onAuthenticated(res.user, res.token, false);
      } else {
        const res = await api.signup({
          email,
          password,
          name: name.trim() || 'Twiggy Diner',
          city,
          address: address.trim() || undefined,
          diet,
          allergens,
          budget: Number(budget) || 500,
        });
        onAuthenticated(res.user, res.token, false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDemo() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.bootstrapDemo();
      onAuthenticated(res.user, res.token, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start demo session.');
    } finally {
      setBusy(false);
    }
  }

  const currentDish = SHOWCASE_DISHES[activeSlide];

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-gradient-to-br from-[#FFF3F7] via-[#FFF9FB] to-[#FCE4EE]">
      {/* Animated ambient food photography wall behind the entire landing screen */}
      <AnimatedFoodBackdrop variant="hero" />

      {/* Main centered split-screen content */}
      <main className="relative z-10 mx-auto grid w-full max-w-[1160px] grid-cols-1 items-center gap-8 px-5 py-8 sm:px-8 sm:py-10 lg:grid-cols-12 lg:gap-12">
        {/* Left editorial showcase */}
        <section className="flex flex-col justify-center space-y-6 lg:col-span-7">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-[#D94B7A] to-[#B5305C] text-white shadow-[0_8px_20px_rgba(200,62,107,0.28)]">
              <UtensilsCrossed className="h-5 w-5" />
            </span>
            <span className="font-display text-2xl font-bold tracking-tight text-[#24141B]">
              Twiggy Genie
            </span>
          </div>

          <div className="space-y-3">
            <h1 className="max-w-xl font-display text-4xl font-semibold leading-[1.06] tracking-tight text-[#24141B] [text-wrap:balance] sm:text-5xl">
              Safe food ordering from Genie Assistant.
            </h1>
            <p className="max-w-lg text-[15px] leading-relaxed text-[#5C414E]">
              Sign in or create your dining profile with dietary rules, blocked allergens, delivery address, and budget. Every cart, preview, and live order stays private to your account.
            </p>
          </div>

          {/* Unboxed clean dataset summary */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#EAC5D5] pt-4 text-xs text-[#664B57] tabular-nums">
            <span>
              <strong className="font-mono text-sm font-semibold text-[#24141B]">
                {datasetStats.restaurants}
              </strong>{' '}
              restaurants
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="font-mono text-sm font-semibold text-[#24141B]">
                {datasetStats.dishes.toLocaleString()}
              </strong>{' '}
              dishes
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="font-mono text-sm font-semibold text-[#24141B]">
                {cities.length}
              </strong>{' '}
              cities
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="font-mono text-sm font-semibold text-[#24141B]">
                {datasetStats.intents}
              </strong>{' '}
              eval intents
            </span>
          </div>

          {/* Animated auto-cycling featured dish gallery with clean zero-gap frame */}
          <div className="relative overflow-hidden rounded-2xl border border-[#F0D4E0] bg-[#24141B] shadow-[0_22px_50px_-18px_rgba(36,20,27,0.34)]">
            <div className="relative aspect-[16/9] w-full overflow-hidden sm:aspect-[16/8.6]">
              {SHOWCASE_DISHES.map((dish, idx) => {
                const isActive = idx === activeSlide;
                const hasFailed = Boolean(failedSlides[idx]);
                return (
                  <div
                    key={dish.src}
                    className={`absolute inset-0 transition-opacity duration-700 ease-out ${
                      isActive ? 'opacity-100' : 'pointer-events-none opacity-0'
                    }`}
                  >
                    {hasFailed ? (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#FDEBF2] to-[#F7CFE0] text-[#8C6F7C]">
                        <UtensilsCrossed className="h-10 w-10" />
                      </div>
                    ) : (
                      <img
                        src={dish.src}
                        alt={dish.alt}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedSlides((prev) => ({ ...prev, [idx]: true }))
                        }
                        className={`h-full w-full object-cover ${
                          isActive ? 'auth-kenburns' : ''
                        }`}
                      />
                    )}
                  </div>
                );
              })}

              {/* Contrast scrim for legible caption */}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1A0D13]/85 via-[#1A0D13]/25 to-transparent" />

              {/* Bottom caption & slide controls */}
              <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-5 text-white">
                <div className="min-w-0">
                  <p className="font-display text-lg font-semibold leading-tight tracking-tight sm:text-xl">
                    {currentDish.title}
                  </p>
                  <p className="mt-1 flex items-center gap-2 text-xs text-white/85">
                    <span>{currentDish.cuisine}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock className="h-3 w-3" />
                      {currentDish.eta}
                    </span>
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Previous dish"
                    onClick={() =>
                      setActiveSlide(
                        (prev) => (prev - 1 + SHOWCASE_DISHES.length) % SHOWCASE_DISHES.length
                      )
                    }
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/30 bg-black/30 text-white backdrop-blur-sm transition hover:bg-black/55 focus-visible:outline-2 focus-visible:outline-white"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next dish"
                    onClick={() =>
                      setActiveSlide((prev) => (prev + 1) % SHOWCASE_DISHES.length)
                    }
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/30 bg-black/30 text-white backdrop-blur-sm transition hover:bg-black/55 focus-visible:outline-2 focus-visible:outline-white"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Subtle progress segment bar along bottom edge */}
            <div className="flex gap-1 bg-[#1A0D13] px-3 py-2">
              {SHOWCASE_DISHES.map((dish, idx) => (
                <button
                  key={dish.title}
                  type="button"
                  aria-label={`Show ${dish.title}`}
                  onClick={() => setActiveSlide(idx)}
                  className={`h-1 flex-1 rounded-full transition-colors ${
                    idx === activeSlide
                      ? 'bg-[#F07BA4]'
                      : 'bg-white/25 hover:bg-white/45'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Floating subtle secondary dish previews (desktop wide polish) */}
          <div className="hidden items-center justify-between text-xs text-[#664B57] sm:flex">
            <span>Allergen-aware ordering</span>
            <span aria-hidden="true">·</span>
            <span>Confirmation-gated checkout</span>
            <span aria-hidden="true">·</span>
            <span>Live automatic order tracking</span>
          </div>
        </section>

        {/* Right frosted auth card */}
        <section className="flex w-full justify-center lg:col-span-5 lg:justify-end">
          <div className="w-full max-w-md rounded-2xl border border-[#F0D4E0] bg-white/95 p-6 shadow-[0_24px_60px_-20px_rgba(200,62,107,0.26)] backdrop-blur-xl sm:p-7">
            <div className="flex gap-1 rounded-xl bg-[#FFF2F7] p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 whitespace-nowrap rounded-lg py-2 text-xs font-semibold transition ${
                  mode === 'login'
                    ? 'border border-[#F0D4E0] bg-white text-[#24141B] shadow-xs'
                    : 'text-[#664B57] hover:text-[#24141B]'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                }}
                className={`flex-1 whitespace-nowrap rounded-lg py-2 text-xs font-semibold transition ${
                  mode === 'signup'
                    ? 'border border-[#F0D4E0] bg-white text-[#24141B] shadow-xs'
                    : 'text-[#664B57] hover:text-[#24141B]'
                }`}
              >
                Create account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
              {error && (
                <p className="rounded-xl bg-[#FEF0EE] px-3.5 py-2.5 text-xs text-[#B42318]">
                  {error}
                </p>
              )}

              {mode === 'signup' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#664B57]">Full name</label>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Aishwarya Hiremath"
                      className="mt-1 w-full rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-sm outline-none transition focus:border-[#C83E6B] focus:ring-2 focus:ring-[#C83E6B]/15"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#664B57]">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-sm outline-none transition focus:border-[#C83E6B] focus:ring-2 focus:ring-[#C83E6B]/15"
                    >
                      {cities.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#664B57]">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1 w-full rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-sm outline-none transition focus:border-[#C83E6B] focus:ring-2 focus:ring-[#C83E6B]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#664B57]">
                  Password {mode === 'signup' ? '(min 6 characters)' : ''}
                </label>
                <input
                  type="password"
                  required
                  minLength={mode === 'signup' ? 6 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1 w-full rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-sm outline-none transition focus:border-[#C83E6B] focus:ring-2 focus:ring-[#C83E6B]/15"
                />
              </div>

              {mode === 'signup' && (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-[#664B57]">
                        Delivery address
                      </label>
                      <input
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="12th Main, Indiranagar"
                        className="mt-1 w-full rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-sm outline-none transition focus:border-[#C83E6B] focus:ring-2 focus:ring-[#C83E6B]/15"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#664B57]">
                        Budget (₹)
                      </label>
                      <input
                        type="number"
                        min={50}
                        max={50000}
                        value={budget}
                        onChange={(e) => setBudget(Number(e.target.value))}
                        className="mt-1 w-full rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 font-mono text-sm tabular-nums outline-none transition focus:border-[#C83E6B] focus:ring-2 focus:ring-[#C83E6B]/15"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#664B57]">
                      Diet guardrail
                    </label>
                    <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {DIET_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setDiet(opt.value)}
                          className={`whitespace-nowrap rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                            diet === opt.value
                              ? 'border-[#C83E6B] bg-[#FDEBF1] text-[#C83E6B]'
                              : 'border-[#F0D4E0] text-[#664B57] hover:bg-[#FFF5F9]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#664B57]">
                      Allergens to strictly block
                    </label>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {allAllergens.map((a) => {
                        const active = allergens.includes(a);
                        return (
                          <button
                            key={a}
                            type="button"
                            onClick={() => toggleAllergen(a)}
                            className={`rounded-md border px-2 py-1 text-[11px] font-medium capitalize transition ${
                              active
                                ? 'border-[#B42318] bg-[#FEF0EE] text-[#B42318]'
                                : 'border-[#F0D4E0] text-[#664B57] hover:bg-[#FFF5F9]'
                            }`}
                          >
                            {a.replace('_', ' ')}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#C83E6B] py-2.5 text-sm font-semibold text-white shadow-[0_8px_20px_-6px_rgba(200,62,107,0.55)] transition hover:bg-[#AE2F59] disabled:opacity-50"
              >
                {busy
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign in to Twiggy Genie'
                    : 'Create my account'}
              </button>
            </form>

            <div className="mt-4 border-t border-[#F4DCE6] pt-4">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDemo()}
                className="w-full rounded-xl border border-[#F0D4E0] bg-[#FFF4F8] py-2.5 text-xs font-semibold text-[#24141B] transition hover:border-[#E2B6C9] hover:bg-[#FCE8F0] disabled:opacity-50"
              >
                Try instantly with Demo Diner (Aishwarya)
              </button>
              <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[11px] text-[#8C6F7C]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#1F6F4A]" />
                Salted scrypt passwords · Isolated per-user carts &amp; orders
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
