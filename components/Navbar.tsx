'use client';

import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
} from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { ThemeToggle } from './ThemeToggle';
import { navLinks as links } from '@/lib/nav';

// useLayoutEffect warns during SSR; fall back to useEffect on the server.
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

// Horizontal inset of the active underline, matching the links' px-4.
const UNDERLINE_INSET = 16;

/** A nav link is current on its own page and every page under it. */
function isCurrent(href: string, pathname: string): boolean {
  return href === '/'
    ? pathname === '/'
    : pathname === href || pathname.startsWith(`${href}/`);
}

interface Indicator {
  left: number;
  top: number;
  width: number;
  height: number;
}

export default function Navbar({ monogram }: { monogram: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const pathname = usePathname();

  // Render-phase update: the menu closes in the same paint as the new page.
  const url = `${pathname}?${useSearchParams().toString()}`;
  const [menuUrl, setMenuUrl] = useState(url);
  if (menuUrl !== url) {
    setMenuUrl(url);
    setIsOpen(false);
  }

  // Sliding-indicator geometry, measured from the live link elements. The pill
  // and underline translate with a CSS transform.
  const navRef = useRef<HTMLDivElement>(null);
  const linkRefs = useRef(new Map<string, HTMLAnchorElement>());
  const [pill, setPill] = useState<Indicator | null>(null);
  const [underline, setUnderline] = useState<Indicator | null>(null);
  const activeHref =
    links.find((link) => isCurrent(link.href, pathname))?.href ?? null;

  const measure = useCallback((href: string | null): Indicator | null => {
    const el = href ? linkRefs.current.get(href) : null;
    if (!el) return null;
    return {
      left: el.offsetLeft,
      top: el.offsetTop,
      width: el.offsetWidth,
      height: el.offsetHeight,
    };
  }, []);

  // Keep last geometry when the target is gone (pointer left / no active link)
  // so the indicator fades in place.
  const applyMeasurements = useCallback(() => {
    const hovered = measure(hoveredPath);
    if (hovered) setPill(hovered);
    const active = measure(activeHref);
    if (active) setUnderline(active);
  }, [measure, hoveredPath, activeHref]);

  // Latest measurement, so the mount-only resize listener always calls current
  // hover/route state without re-subscribing.
  const applyRef = useRef(applyMeasurements);
  useEffect(() => {
    applyRef.current = applyMeasurements;
  });

  // Layout effect: positions land before paint. Re-runs on hover/route change
  // to drive the slides.
  useIsomorphicLayoutEffect(() => {
    applyMeasurements();
  }, [applyMeasurements]);

  // Re-measure when the nav resizes or web fonts settle (link widths shift).
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const recalc = () => {
      applyRef.current();
    };
    const observer = new ResizeObserver(recalc);
    observer.observe(nav);
    void document.fonts.ready.then(recalc);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    let ticking = false;
    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        setScrolled(window.scrollY > 20);
        ticking = false;
      });
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);

  // A show/hide panel, not a modal: Tab flows from the button through the
  // links. Escape closes it and puts focus back on the button; a jump to a
  // section closes it too, since it would cover the heading.
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setIsOpen(false);
      menuButtonRef.current?.focus();
    };
    const onHashChange = () => {
      setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [isOpen]);

  return (
    <header
      className={`fixed top-0 w-full z-50 transition-all duration-300 ${
        scrolled
          ? 'bg-background/80 backdrop-blur-md shadow-sm dark:border-b dark:border-white/10'
          : 'bg-transparent'
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-20">
          <Link
            prefetch={false}
            href="/"
            onClick={() => {
              setIsOpen(false);
            }}
            className="text-xl font-mono font-bold tracking-tight uppercase"
          >
            {monogram}
            <span className="text-accent">.</span>
          </Link>

          {/* Desktop Navigation */}
          <nav
            aria-label="Main"
            className="hidden md:flex items-center"
            onMouseLeave={() => {
              setHoveredPath(null);
            }}
          >
            <div ref={navRef} className="relative flex items-center">
              {/* Sliding hover pill: translates between links, fades out when
                  the pointer leaves the nav. */}
              <span
                aria-hidden
                className="pointer-events-none absolute left-0 rounded-full bg-gray-900/17 dark:bg-white/15 transition-[transform,width,opacity] duration-300 ease-out"
                style={{
                  transform: `translateX(${pill?.left ?? 0}px)`,
                  top: pill?.top ?? 0,
                  width: pill?.width ?? 0,
                  height: pill?.height ?? 0,
                  opacity: hoveredPath ? 1 : 0,
                }}
              />
              {/* Sliding active underline: tracks the current route's link. */}
              <span
                aria-hidden
                className="pointer-events-none absolute left-0 bottom-1 h-[2px] bg-accent transition-[transform,width,opacity] duration-300 ease-out"
                style={{
                  transform: `translateX(${(underline?.left ?? 0) + UNDERLINE_INSET}px)`,
                  width: Math.max(
                    (underline?.width ?? 0) - UNDERLINE_INSET * 2,
                    0,
                  ),
                  opacity: activeHref ? 1 : 0,
                }}
              />

              <div className="relative z-10 flex items-center space-x-2">
                {links.map((link) => {
                  const isActive = link.href === activeHref;
                  return (
                    <Link
                      prefetch={false}
                      key={link.name}
                      href={link.href}
                      aria-current={isActive ? 'page' : undefined}
                      ref={(el) => {
                        if (el) linkRefs.current.set(link.href, el);
                        else linkRefs.current.delete(link.href);
                      }}
                      onMouseEnter={() => {
                        setHoveredPath(link.href);
                      }}
                      className={`relative px-4 py-2 text-sm font-medium transition-colors rounded-full ${
                        isActive
                          ? 'text-accent-text'
                          : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
                      }`}
                    >
                      <span className="block transition-transform motion-safe:active:scale-90">
                        {link.name}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
            <div className="pl-4">
              <ThemeToggle />
            </div>
          </nav>

          {/* Mobile Menu Button */}
          <div className="md:hidden flex items-center gap-2">
            <ThemeToggle />
            <button
              ref={menuButtonRef}
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-gray-200 bg-background text-gray-600 transition-colors hover:bg-gray-200 dark:border-white/10 dark:text-gray-300 dark:hover:bg-white/10"
              onClick={() => {
                setIsOpen(!isOpen);
              }}
              aria-label={isOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={isOpen}
              aria-controls="mobile-menu"
            >
              {isOpen ? (
                <X className="h-[1.2rem] w-[1.2rem]" />
              ) : (
                <Menu className="h-[1.2rem] w-[1.2rem]" />
              )}
            </button>
          </div>
        </div>
      </div>

      <div aria-hidden className="nav-progress" />

      {/* Mobile Navigation. Stays mounted so it can animate shut: the grid
          row goes from 1fr to 0fr, then visibility takes the links out of reach. */}
      <div
        id="mobile-menu"
        className={`md:hidden grid duration-300 ease-[cubic-bezier(0.25,0.1,0.35,1)] ${
          isOpen
            ? 'grid-rows-[1fr] transition-[grid-template-rows,opacity]'
            : 'invisible grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity,visibility]'
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <nav
            aria-label="Main"
            className="max-h-[calc(100dvh-5rem)] scroll-py-2 overflow-y-auto contained-scroll bg-background border-y border-gray-200 dark:border-white/10 px-4 pt-2 pb-6 space-y-1 shadow-lg"
          >
            {links.map((link) => (
              <Link
                prefetch={false}
                key={link.name}
                href={link.href}
                aria-current={link.href === activeHref ? 'page' : undefined}
                onClick={() => {
                  setIsOpen(false);
                }}
                className={`block px-3 py-3 text-base font-medium rounded-md ${
                  link.href === activeHref
                    ? 'text-accent-text bg-accent/10 dark:bg-accent/10'
                    : 'text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5'
                }`}
              >
                {link.name}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </header>
  );
}
