export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night' | 'late_night';
export type WeatherMood = 'rainy' | 'hot' | 'cool' | 'pleasant' | 'neutral';

export interface WeatherSuggestion {
  label: string;
  prompt: string;
  lang: 'en' | 'hinglish';
}

export interface CityWeatherSuggestions {
  city: string;
  available: boolean;
  temperature_c: number | null;
  humidity_pct: number | null;
  weather_code: number | null;
  condition: string | null;
  is_day: boolean | null;
  mood: WeatherMood;
  time_of_day: TimeOfDay;
  meal_window: string;
  headline: string;
  suggestions: WeatherSuggestion[];
  fetched_at: string;
}

const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  delhi: { lat: 28.6139, lng: 77.209 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  pune: { lat: 18.5204, lng: 73.8567 },
};

const CACHE_TTL_MS = 15 * 60 * 1000;
const weatherCache = new Map<
  string,
  {
    expiresAt: number;
    temperature_c: number;
    humidity_pct: number | null;
    weather_code: number;
    condition: string;
    is_day: boolean;
    fetched_at: string;
  }
>();

function getIndiaHour(): number {
  try {
    const formatted = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hour12: false,
    }).format(new Date());
    const parsed = Number(formatted);
    if (Number.isFinite(parsed)) return parsed % 24;
  } catch {
    // fallback below
  }
  return new Date().getHours();
}

export function getTimeContext(): { time_of_day: TimeOfDay; meal_window: string } {
  const hour = getIndiaHour();
  if (hour >= 6 && hour < 11) {
    return { time_of_day: 'morning', meal_window: 'breakfast window' };
  }
  if (hour >= 11 && hour < 16) {
    return { time_of_day: 'afternoon', meal_window: 'lunch window' };
  }
  if (hour >= 16 && hour < 19) {
    return { time_of_day: 'evening', meal_window: 'chai & snacks window' };
  }
  if (hour >= 19 && hour < 23) {
    return { time_of_day: 'night', meal_window: 'dinner window' };
  }
  return { time_of_day: 'late_night', meal_window: 'late-night cravings window' };
}

function describeWmoCode(code: number): { label: string; isRainy: boolean } {
  if (code === 0) return { label: 'Clear sky', isRainy: false };
  if (code === 1 || code === 2) return { label: 'Partly cloudy', isRainy: false };
  if (code === 3) return { label: 'Cloudy', isRainy: false };
  if (code === 45 || code === 48) return { label: 'Foggy', isRainy: false };
  if (code >= 51 && code <= 57) return { label: 'Light drizzle', isRainy: true };
  if (code >= 61 && code <= 67) return { label: 'Rain', isRainy: true };
  if (code >= 71 && code <= 77) return { label: 'Snow', isRainy: false };
  if (code >= 80 && code <= 82) return { label: 'Rain showers', isRainy: true };
  if (code >= 95) return { label: 'Thunderstorm', isRainy: true };
  return { label: 'Partly cloudy', isRainy: false };
}

function deriveMood(tempC: number | null, isRainy: boolean): WeatherMood {
  if (isRainy) return 'rainy';
  if (tempC === null) return 'neutral';
  if (tempC >= 31) return 'hot';
  if (tempC <= 22) return 'cool';
  return 'pleasant';
}

function buildSuggestions(
  city: string,
  timeOfDay: TimeOfDay,
  mood: WeatherMood,
  condition: string | null,
  tempC: number | null
): { headline: string; suggestions: WeatherSuggestion[] } {
  if (mood === 'rainy') {
    const tempPart = tempC !== null ? ` · ${Math.round(tempC)}°C` : '';
    return {
      headline: `${condition || 'Rainy weather'} in ${city}${tempPart} — great for something hot & spicy`,
      suggestions: [
        {
          label: 'Rainy snack',
          prompt: 'Baarish mein garam samosa ya spicy chaat under ₹200',
          lang: 'hinglish',
        },
        {
          label: 'Hot comfort',
          prompt: 'Spicy veg paneer tikka or hot momos under ₹350',
          lang: 'en',
        },
        {
          label: 'Warm meal',
          prompt: 'Garam garam masala biryani ya dal khichdi under ₹350',
          lang: 'hinglish',
        },
        {
          label: 'Ask Genie',
          prompt: 'Order something nice and cozy for this rainy weather',
          lang: 'en',
        },
      ],
    };
  }

  if (mood === 'hot') {
    const tempPart = tempC !== null ? ` · ${Math.round(tempC)}°C` : '';
    return {
      headline: `Warm ${condition ? condition.toLowerCase() : 'day'} in ${city}${tempPart} — light & chilled picks`,
      suggestions: [
        {
          label: 'Stay cool',
          prompt: 'Fresh healthy salad bowl or chilled dessert under ₹300',
          lang: 'en',
        },
        {
          label: 'Light Hinglish',
          prompt: 'Garmi hai, kuch halka aur healthy veg bowl dikhao under ₹300',
          lang: 'hinglish',
        },
        {
          label: 'Quick meal',
          prompt: 'Mild South Indian curd rice or dosa under ₹250',
          lang: 'en',
        },
        {
          label: 'Sweet treat',
          prompt: 'Kuch thanda dessert ya kulfi under ₹250',
          lang: 'hinglish',
        },
      ],
    };
  }

  if (mood === 'cool') {
    const tempPart = tempC !== null ? ` · ${Math.round(tempC)}°C` : '';
    return {
      headline: `Cool weather in ${city}${tempPart} — ideal for warm bowls & curry`,
      suggestions: [
        {
          label: 'Warm biryani',
          prompt: 'Garama-garam paneer biryani under ₹350, jaldi chahiye',
          lang: 'hinglish',
        },
        {
          label: 'Comfort curry',
          prompt: 'Rich North Indian curry with naan under ₹400',
          lang: 'en',
        },
        {
          label: 'Spicy pick',
          prompt: 'Kuch teekha Chinese noodles ya dim sum under ₹320',
          lang: 'hinglish',
        },
        {
          label: 'Ask Genie',
          prompt: 'Surprise me with a warm dinner safe for my diet',
          lang: 'en',
        },
      ],
    };
  }

  // Time-of-day driven (pleasant weather or Open-Meteo unreachable)
  if (timeOfDay === 'morning') {
    return {
      headline:
        tempC !== null && condition
          ? `Morning in ${city} · ${Math.round(tempC)}°C ${condition}`
          : `Good morning in ${city} — crisp breakfast picks`,
      suggestions: [
        {
          label: 'Breakfast dosa',
          prompt: 'Crispy masala dosa or idli under ₹250',
          lang: 'en',
        },
        {
          label: 'Subah ka nashta',
          prompt: 'Subah ka halka nashta veg under ₹220, fast delivery',
          lang: 'hinglish',
        },
        {
          label: 'Healthy start',
          prompt: 'Light healthy breakfast bowl under ₹300',
          lang: 'en',
        },
        {
          label: 'Quick pick',
          prompt: 'Kuch jaldi milne wala breakfast recommend karo',
          lang: 'hinglish',
        },
      ],
    };
  }

  if (timeOfDay === 'afternoon') {
    return {
      headline:
        tempC !== null && condition
          ? `Lunchtime in ${city} · ${Math.round(tempC)}°C ${condition}`
          : `Lunchtime in ${city} — fast, filling meals`,
      suggestions: [
        {
          label: 'Fast spicy lunch',
          prompt: 'Order something spicy under ₹300 that arrives in 30 minutes',
          lang: 'en',
        },
        {
          label: 'Hinglish thali',
          prompt: 'Lunch ke liye North Indian thali ya paneer curry under ₹350',
          lang: 'hinglish',
        },
        {
          label: 'Healthy bowl',
          prompt: 'Healthy veg bowl under ₹350, mild spice',
          lang: 'en',
        },
        {
          label: 'Office group',
          prompt: 'Order 4 paneer biryanis for the team',
          lang: 'en',
        },
      ],
    };
  }

  if (timeOfDay === 'evening') {
    return {
      headline:
        tempC !== null && condition
          ? `Evening in ${city} · ${Math.round(tempC)}°C ${condition}`
          : `Evening in ${city} — chai-time snacks & chaat`,
      suggestions: [
        {
          label: 'Street chaat',
          prompt: 'Light evening street chaat under ₹200, no peanuts',
          lang: 'en',
        },
        {
          label: 'Shaam ka snack',
          prompt: 'Shaam ke liye kuch chatpata samosa ya pav bhaji under ₹250',
          lang: 'hinglish',
        },
        {
          label: 'Chinese bites',
          prompt: 'Veg dim sum or crispy noodles under ₹300',
          lang: 'en',
        },
        {
          label: 'Sweet bite',
          prompt: 'Kuch meetha dessert under ₹250',
          lang: 'hinglish',
        },
      ],
    };
  }

  return {
    headline:
      tempC !== null && condition
        ? `${timeOfDay === 'late_night' ? 'Late night' : 'Dinner'} in ${city} · ${Math.round(tempC)}°C ${condition}`
        : `${timeOfDay === 'late_night' ? 'Late night' : 'Dinner time'} in ${city} — comforting & safe picks`,
    suggestions: [
      {
        label: 'Cozy dinner',
        prompt: 'Cozy veg dinner under ₹400 that is safe for my diet',
        lang: 'en',
      },
      {
        label: 'Teekhi biryani',
        prompt: 'Kuch teekha veg biryani under ₹300, jaldi chahiye',
        lang: 'hinglish',
      },
      {
        label: 'Mild & light',
        prompt: 'Light mild South Indian dinner under ₹280',
        lang: 'en',
      },
      {
        label: 'Group order',
        prompt: 'Order 6 veg dishes for dinner with friends',
        lang: 'en',
      },
    ],
  };
}

export async function getCityWeatherAndSuggestions(rawCity: string): Promise<CityWeatherSuggestions> {
  const city = (rawCity || 'Bengaluru').trim() || 'Bengaluru';
  const key = city.toLowerCase();
  const coords = CITY_COORDS[key] ?? CITY_COORDS.bengaluru;
  const { time_of_day, meal_window } = getTimeContext();

  const cached = weatherCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    const { isRainy } = describeWmoCode(cached.weather_code);
    const mood = deriveMood(cached.temperature_c, isRainy);
    const { headline, suggestions } = buildSuggestions(
      city,
      time_of_day,
      mood,
      cached.condition,
      cached.temperature_c
    );
    return {
      city,
      available: true,
      temperature_c: cached.temperature_c,
      humidity_pct: cached.humidity_pct,
      weather_code: cached.weather_code,
      condition: cached.condition,
      is_day: cached.is_day,
      mood,
      time_of_day,
      meal_window,
      headline,
      suggestions,
      fetched_at: cached.fetched_at,
    };
  }

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,relative_humidity_2m,weather_code,is_day&timezone=Asia%2FKolkata`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        weather_code?: number;
        is_day?: number;
      };
    };

    const current = json.current;
    if (typeof current?.temperature_2m !== 'number' || typeof current?.weather_code !== 'number') {
      throw new Error('Incomplete Open-Meteo response');
    }

    const { label: condition, isRainy } = describeWmoCode(current.weather_code);
    const fetched_at = new Date().toISOString();
    const temperature_c = current.temperature_2m;
    const humidity_pct =
      typeof current.relative_humidity_2m === 'number' ? current.relative_humidity_2m : null;
    const is_day = current.is_day !== 0;

    weatherCache.set(key, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      temperature_c,
      humidity_pct,
      weather_code: current.weather_code,
      condition,
      is_day,
      fetched_at,
    });

    const mood = deriveMood(temperature_c, isRainy);
    const { headline, suggestions } = buildSuggestions(
      city,
      time_of_day,
      mood,
      condition,
      temperature_c
    );

    return {
      city,
      available: true,
      temperature_c,
      humidity_pct,
      weather_code: current.weather_code,
      condition,
      is_day,
      mood,
      time_of_day,
      meal_window,
      headline,
      suggestions,
      fetched_at,
    };
  } catch {
    // Honest fallback: never fabricate temperature or weather condition if live lookup fails
    const { headline, suggestions } = buildSuggestions(city, time_of_day, 'neutral', null, null);
    return {
      city,
      available: false,
      temperature_c: null,
      humidity_pct: null,
      weather_code: null,
      condition: null,
      is_day: null,
      mood: 'neutral',
      time_of_day,
      meal_window,
      headline,
      suggestions,
      fetched_at: new Date().toISOString(),
    };
  }
}
