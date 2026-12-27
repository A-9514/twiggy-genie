import React from 'react';

interface AnimatedFoodBackdropProps {
  variant?: 'hero' | 'ambient';
}

const FOOD_PHOTOS = [
  '/src/assets/images/food_biryani_1798302319797.jpg',
  '/src/assets/images/food_south_indian_1798302321278.jpg',
  '/src/assets/images/food_north_indian_1798302322442.jpg',
  '/src/assets/images/food_street_chaat_1798302324154.jpg',
  '/src/assets/images/food_pan_asian_1798302323181.jpg',
  '/src/assets/images/food_healthy_bowl_1798302324708.jpg',
  '/src/assets/images/food_desserts_indian_1798366056981.jpg',
  '/src/assets/images/food_seafood_coastal_1798366058735.jpg',
  '/src/assets/images/food_south_indian_idli_1798366059651.jpg',
  '/src/assets/images/food_north_indian_thali_1798366058688.jpg',
  '/src/assets/images/food_chinese_dimsum_1798366058684.jpg',
  '/src/assets/images/food_biryani_lucknowi_1798366058780.jpg',
];

const COL_A = [FOOD_PHOTOS[0], FOOD_PHOTOS[6], FOOD_PHOTOS[2], FOOD_PHOTOS[8]];
const COL_B = [FOOD_PHOTOS[7], FOOD_PHOTOS[4], FOOD_PHOTOS[9], FOOD_PHOTOS[5]];
const COL_C = [FOOD_PHOTOS[10], FOOD_PHOTOS[1], FOOD_PHOTOS[11], FOOD_PHOTOS[3]];

function BackdropColumn({
  items,
  animationClass,
  offsetClass = '',
  subtle = false,
}: {
  items: string[];
  animationClass: string;
  offsetClass?: string;
  subtle?: boolean;
}) {
  const doubled = [...items, ...items];
  return (
    <div className={`relative overflow-hidden ${offsetClass}`}>
      <div className={`flex flex-col gap-5 ${animationClass}`}>
        {doubled.map((src, idx) => (
          <div
            key={`${src}-${idx}`}
            className={`aspect-[4/3] w-full overflow-hidden rounded-2xl border bg-white/80 ${
              subtle
                ? 'border-[#F0D4E0]/50 shadow-[0_8px_24px_rgba(200,62,107,0.08)]'
                : 'border-[#F0D4E0]/80 shadow-[0_12px_32px_rgba(200,62,107,0.12)]'
            }`}
          >
            <img
              src={src}
              alt=""
              referrerPolicy="no-referrer"
              loading="lazy"
              className="h-full w-full object-cover"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export function AnimatedFoodBackdrop({ variant = 'ambient' }: AnimatedFoodBackdropProps) {
  const isHero = variant === 'hero';

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
      {/* Soft warm blush gradient glow orbs */}
      <div
        className={`absolute -top-28 -left-24 h-[460px] w-[460px] rounded-full blur-3xl ${
          isHero ? 'auth-orb-a bg-[#F8BDD3]/45' : 'app-orb-a bg-[#F8BDD3]/40'
        }`}
      />
      <div
        className={`absolute -right-24 -bottom-28 h-[520px] w-[520px] rounded-full blur-3xl ${
          isHero ? 'auth-orb-b bg-[#F3A9C6]/40' : 'app-orb-b bg-[#F3A9C6]/35'
        }`}
      />

      {/* Tilted slow-scrolling food photography mosaic */}
      <div
        className={`absolute -inset-x-16 -inset-y-24 grid origin-center -rotate-6 grid-cols-3 gap-5 md:gap-6 ${
          isHero ? 'opacity-60 lg:opacity-70' : 'opacity-45 lg:opacity-50'
        }`}
      >
        <BackdropColumn
          items={COL_A}
          animationClass={isHero ? 'auth-marquee-up' : 'app-marquee-up'}
          subtle={!isHero}
        />
        <BackdropColumn
          items={COL_B}
          animationClass={isHero ? 'auth-marquee-down' : 'app-marquee-down'}
          offsetClass="mt-16"
          subtle={!isHero}
        />
        <BackdropColumn
          items={COL_C}
          animationClass={isHero ? 'auth-marquee-up-slow' : 'app-marquee-up-slow'}
          subtle={!isHero}
        />
      </div>

      {/* Luminous veil ensuring crisp contrast on every card, chat message, and table */}
      <div
        className={
          isHero
            ? 'absolute inset-0 bg-gradient-to-br from-[#FFF4F8]/74 via-[#FFF8FB]/60 to-[#FBE3ED]/72 backdrop-blur-[1.5px]'
            : 'absolute inset-0 bg-gradient-to-br from-[#FFF4F8]/84 via-[#FFF9FB]/78 to-[#FCE6F0]/84 backdrop-blur-[2px]'
        }
      />
    </div>
  );
}
