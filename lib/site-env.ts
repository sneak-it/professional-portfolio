/**
 * Env parsing for lib/site.ts, split out so `node --test` reaches it past that
 * module's `server-only` guard.
 */
import { createHash } from 'node:crypto';
import { THEME_NAMES, type ThemeName } from './themes.ts';

const DEFAULT_URL = 'http://localhost:3000';

export const GITHUB_PLACEHOLDER = 'https://github.com/your-username';
export const LINKEDIN_PLACEHOLDER = 'https://linkedin.com/in/your-profile';

function isHttpUrl(value: string): boolean {
  const protocol = URL.parse(value)?.protocol;
  return protocol === 'http:' || protocol === 'https:';
}

/**
 * The http(s) origin of `SITE_URL`, scheme required. Anything after the host is
 * dropped, since paths are appended to this. Warnings leave the value out: it
 * may hold a password.
 */
export function siteUrl(raw = process.env.SITE_URL): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    console.warn(
      `SITE_URL unset; canonical, share, sitemap, and feed URLs use ${DEFAULT_URL}.`,
    );
    return DEFAULT_URL;
  }

  const url = URL.parse(trimmed);
  if (url && isHttpUrl(trimmed)) {
    if (url.href !== `${url.origin}/`) {
      console.warn(
        `[site] SITE_URL should be a scheme and host only; using ${url.origin}.`,
      );
    }
    return url.origin;
  }

  console.warn(
    `[site] SITE_URL is not an absolute http(s) URL; using ${DEFAULT_URL}.`,
  );
  return DEFAULT_URL;
}

/** A profile link: unset shows `placeholder`, empty or unusable hides the link. */
export function socialUrl(
  name: string,
  raw: string | undefined,
  placeholder: string,
): string {
  const value = raw?.trim() ?? placeholder;
  if (value === '' || isHttpUrl(value)) return value;
  console.warn(
    `[site] ${name} "${value}" is not an absolute http(s) URL; left out.`,
  );
  return '';
}

/**
 * Profiles that are also the owner (schema.org `sameAs`): `links` plus `extra`
 * split on commas and whitespace, http(s) only, placeholders dropped, deduped.
 */
export function profileUrls(
  links: readonly string[],
  extra = process.env.SITE_PROFILE_URLS,
): string[] {
  const added = extra?.split(/[\s,]+/).filter(Boolean) ?? [];
  for (const entry of added) {
    if (!isHttpUrl(entry)) {
      console.warn(
        `[site] SITE_PROFILE_URLS entry "${entry}" is not an absolute http(s) URL; skipped.`,
      );
    }
  }
  return [...new Set([...links, ...added])].filter(
    (url) =>
      isHttpUrl(url) &&
      url !== GITHUB_PLACEHOLDER &&
      url !== LINKEDIN_PLACEHOLDER,
  );
}

/**
 * A site path or an absolute http(s) URL, else ''. `//` and `/\` are refused:
 * browsers resolve both to another host.
 */
export function licenseUrl(raw = process.env.SITE_PHOTO_LICENSE_URL): string {
  const value = raw?.trim();
  if (!value) return '';
  if (/^\/(?![/\\])/.test(value) || isHttpUrl(value)) return value;
  console.warn(
    `[site] SITE_PHOTO_LICENSE_URL "${value}" is not a site path or http(s) URL; left out.`,
  );
  return '';
}

const BACKGROUNDS = [
  'gradient',
  'topographic',
  'solid',
  'dots',
  'grain',
] as const;
export type Background = (typeof BACKGROUNDS)[number];

/** Unset or unknown values give the still gradient. */
export function background(raw = process.env.SITE_BACKGROUND): Background {
  const value = raw?.trim().toLowerCase() || 'gradient';
  const match = BACKGROUNDS.find((b) => b === value);
  if (match) return match;
  console.warn(
    `[site] SITE_BACKGROUND "${value}" is not one of ${BACKGROUNDS.join(', ')}; using gradient.`,
  );
  return 'gradient';
}

/** Unset or unknown values give the sunset theme. */
export function theme(raw = process.env.SITE_THEME): ThemeName {
  const value = raw?.trim().toLowerCase() || 'sunset';
  const match = THEME_NAMES.find((t) => t === value);
  if (match) return match;
  console.warn(
    `[site] SITE_THEME "${value}" is not one of ${THEME_NAMES.join(', ')}; using sunset.`,
  );
  return 'sunset';
}

/** Bounded once, so the chrome and the icons agree. */
export function monogram(raw = process.env.SITE_MONOGRAM): string {
  return (raw?.trim() || 'YN').slice(0, 3);
}

/**
 * Cache-buster for the app/brand/* image URLs. They render from `parts` alone,
 * so a moved token means moved bytes and a long Cache-Control is safe.
 */
export function brandVersion(parts: readonly string[]): string {
  return createHash('sha256')
    .update(parts.join('\0'))
    .digest('base64url')
    .slice(0, 12);
}
