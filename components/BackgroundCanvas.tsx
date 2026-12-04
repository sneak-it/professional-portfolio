'use client';

import { useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { catchError } from 'next/error';
import { usePathname } from 'next/navigation';
import { Pause, Play } from 'lucide-react';
import { useMotionEnabled } from '@/hooks/use-motion-enabled';
import type { Background } from '@/lib/site-env';
import type { StaticImageData } from 'next/image';
import contours from './contours.svg';

/* Site-wide background, mounted once in app/layout.tsx, and the bundle-size
   gate for the WebGL gradient:

     - full + SITE_BACKGROUND=topographic → lazy OGL shader, after mount, so
       the chunk loads on desktop only, after first paint.
     - otherwise → static CSS background, zero JS, same --accent-* tokens. */

const ShaderGradient = dynamic(() => import('./ShaderGradient'), {
  ssr: false,
});

const PAUSED_KEY = 'bg-animation-paused';

/* The pause preference outlives a reload. localStorage access throws outright in
   some privacy modes, so both sides fall back to "playing". */
function readPaused(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(PAUSED_KEY) === '1';
  } catch {
    return false;
  }
}

function savePaused(paused: boolean) {
  try {
    localStorage.setItem(PAUSED_KEY, paused ? '1' : '0');
  } catch {
    // Preference is cosmetic; dropping it is fine.
  }
}

/** False on the server and through hydration, true once mounted on the client. */
function useHydrated() {
  return useSyncExternalStore(
    () => {
      // The hydration flag never changes after mount — nothing to subscribe to.
      return () => {
        // No teardown needed.
      };
    },
    () => true,
    () => false,
  );
}

// Accent glow on the right, in the shader's line colors.
const GLOW =
  'radial-gradient(70% 90% at 100% 18%, var(--accent-to-text), transparent 60%), radial-gradient(60% 80% at 92% 85%, var(--accent-via-text), transparent 60%), radial-gradient(55% 70% at 80% 50%, var(--accent-from-text), transparent 65%)';

// The shader's iso-lines, frozen, tinted like its lines and faded to the left.
const CONTOUR_MASK = `url(${(contours as StaticImageData).src}) center / cover, linear-gradient(to right, rgb(0 0 0 / 0.14) 30%, #000 85%)`;

/** Zero-JS backgrounds; `topographic` here is the shader's still stand-in. */
function StaticBackground({
  background,
  calm = false,
}: {
  background: Background;
  calm?: boolean;
}) {
  if (background === 'solid') {
    return (
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[-1] pointer-events-none bg-background-deep"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[-1] overflow-hidden pointer-events-none bg-background-deep"
    >
      {background === 'dots' ? (
        // The glow shows through a dot grid.
        <div
          className="absolute inset-0 opacity-70 dark:opacity-90"
          style={{
            background: GLOW,
            mask: 'radial-gradient(circle, #000 0.06rem, transparent 0.09rem) 0 0 / 1.5rem 1.5rem',
          }}
        />
      ) : (
        <>
          {/* Soft accent tint on the calm side, matching the shader's ambient
              wash: dark mode only. */}
          <div
            className="absolute inset-0 hidden opacity-[0.18] dark:block"
            style={{
              background:
                'linear-gradient(110deg, var(--accent-from) 0%, var(--accent-via) 22%, transparent 50%)',
            }}
          />
          {background === 'topographic' && (
            // Tiers without the shader only (phones, reduced motion); desktop
            // keeps the glow, so the shader never replaces different lines.
            <div
              className={`absolute inset-0 hidden max-md:block motion-reduce:block ${calm ? 'opacity-[0.62] dark:opacity-[0.38]' : ''}`}
              style={{
                background:
                  'linear-gradient(120deg, var(--accent-from-text), var(--accent-via-text) 50%, var(--accent-to-text))',
                mask: CONTOUR_MASK,
                maskComposite: 'intersect',
              }}
            />
          )}
          <div
            className={`absolute inset-0 opacity-30 dark:opacity-50 ${background === 'topographic' ? 'max-md:hidden motion-reduce:hidden' : ''}`}
            style={{ background: GLOW }}
          />
        </>
      )}
      {/* Vignette keeps text legible, matching the shader wrapper. */}
      <div className="absolute inset-0 bg-gradient-to-t from-background-deep via-transparent to-background-deep opacity-80" />
      {background === 'grain' && (
        <svg className="absolute inset-0 h-full w-full opacity-[0.12] dark:opacity-[0.1]">
          <filter id="bg-grain">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.8"
              numOctaves="3"
              stitchTiles="stitch"
            />
            {/* Gray from red, contrast stretched; turbulence alpha is noise
                too, so force it opaque. */}
            <feColorMatrix
              type="matrix"
              values="2.5 0 0 0 -0.75 2.5 0 0 0 -0.75 2.5 0 0 0 -0.75 0 0 0 0 1"
            />
          </filter>
          <rect width="100%" height="100%" filter="url(#bg-grain)" />
        </svg>
      )}
    </div>
  );
}

// Decoration must never take the page down; the still layer stays underneath.
const NothingOnError = catchError(() => null);

export default function BackgroundCanvas({
  background,
}: {
  background: Background;
}) {
  const { tier } = useMotionEnabled();

  const hydrated = useHydrated();
  // Read once on first render, so a returning visitor never sees a frame of
  // animation they paused. BackgroundCanvas is mounted in the root layout, so
  // in-session navigation keeps this state without touching storage.
  const [paused, setPaused] = useState(readPaused);
  const calm = usePathname() !== '/';
  const [unavailable, setUnavailable] = useState(false);

  // The still layer always renders first, so the page is never bare while the
  // shader loads, and it stays put if WebGL is missing.
  const still = <StaticBackground background={background} calm={calm} />;
  if (
    background !== 'topographic' ||
    !hydrated ||
    tier !== 'full' ||
    unavailable
  ) {
    return still;
  }

  return (
    <>
      {still}
      <NothingOnError>
        <ShaderGradient
          paused={paused}
          calm={calm}
          onUnavailable={() => {
            setUnavailable(true);
          }}
        />
      </NothingOnError>
      <button
        type="button"
        onClick={() => {
          setPaused(!paused);
          savePaused(!paused);
        }}
        aria-pressed={paused}
        aria-label={
          paused ? 'Resume background animation' : 'Pause background animation'
        }
        title={
          paused ? 'Resume background animation' : 'Pause background animation'
        }
        className="fixed bottom-4 right-4 z-40 inline-flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 bg-background/80 text-gray-600 backdrop-blur transition-colors hover:bg-gray-200 dark:border-white/10 dark:text-gray-300 dark:hover:bg-white/10"
      >
        {paused ? (
          <Play className="h-[1.1rem] w-[1.1rem]" />
        ) : (
          <Pause className="h-[1.1rem] w-[1.1rem]" />
        )}
      </button>
    </>
  );
}
