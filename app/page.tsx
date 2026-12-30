import type { CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import Typewriter from './Typewriter';
import { CachedMDX } from '@/components/MDXComponents';
import { getHome } from '@/lib/home';
import { pageMetadata } from '@/lib/metadata';
import { siteConfig } from '@/lib/site';
import styles from './page.module.css';

// Per request so metadataBase / OG URL / Person JSON-LD resolve against the
// runtime SITE_URL.
export const dynamic = 'force-dynamic';

export const metadata = pageMetadata({
  description: siteConfig.description,
  path: '/',
});

// Server component: the hero paints immediately, with CSS-only entrances
// (page.module.css) that need no JS. The typewriter is the one client island.
export default function Home() {
  const { eyebrow, headline, words, content } = getHome();
  // Display size shrinks to fit the longest line (plus cursor) on narrow screens.
  const fit = Math.max(headline.length, ...words.map((w) => w.length)) + 1;

  return (
    <>
      {/* Backdrop comes from components/BackgroundCanvas.tsx, site-wide. */}
      <section className="relative min-h-[calc(100dvh-18rem)] flex items-center justify-center overflow-hidden py-8">
        {/* Readability vignette, wherever the animated background lands. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(ellipse_60%_55%_at_50%_45%,var(--background-deep)_0%,transparent_70%)] opacity-70 dark:opacity-80"
        />

        <div className="@container relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <div className={styles.enter}>
            <h1
              className={`${styles.eyebrow} mb-6 font-display text-2xl font-bold tracking-tight text-balance break-words text-gray-900 sm:text-3xl md:text-4xl lg:text-5xl dark:text-white`}
            >
              {eyebrow}
            </h1>
            <p
              className={`${styles.display} mb-6 font-display font-bold tracking-tighter`}
              style={{ '--fit': fit } as CSSProperties}
            >
              <span className="sr-only">
                {headline} {words.join(', ')}
              </span>
              <span aria-hidden className="inline-grid">
                <span className={styles.word}>{headline}</span>
                <span className={`${styles.word} ${styles.word2}`}>
                  <Typewriter words={words} />
                </span>
              </span>
            </p>
            {content.trim() ? (
              <div
                className={`${styles.surface} surface mt-4 max-w-2xl mx-auto p-6`}
              >
                <div className="text-xl text-balance text-gray-800 dark:text-gray-200 font-medium">
                  <CachedMDX source={content} page="/" file="home.mdx" />
                </div>
              </div>
            ) : null}

            <div
              className={`${styles.cta} mt-10 flex flex-col sm:flex-row items-center justify-center gap-4`}
            >
              {/* Stacked on phones: one width, one height (transparent border
                  matches the outline pill's). */}
              <div className="w-full max-w-xs sm:w-auto">
                <Link
                  prefetch={false}
                  href="/portfolio"
                  className="pill-solid group w-full justify-center border border-transparent px-8 py-4 text-base [background-origin:border-box] sm:w-auto"
                >
                  View Portfolio{' '}
                  <ArrowRight
                    size={18}
                    className="group-hover:translate-x-1 transition-transform"
                  />
                </Link>
              </div>
              <div className="w-full max-w-xs sm:w-auto">
                <Link
                  prefetch={false}
                  href="/contact"
                  className="pill-outline w-full justify-center px-8 py-4 text-base sm:w-auto"
                >
                  Contact Me
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
