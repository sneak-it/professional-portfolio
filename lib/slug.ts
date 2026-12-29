/**
 * Sanitizes a content slug before it reaches a filesystem path: strips one
 * trailing `.mdx`, accepts only letters, digits, hyphens, and underscores.
 * Returns the normalized slug, or `null` if it is unsafe.
 */
export function safeSlug(slug: string): string | null {
  const realSlug = slug.replace(/\.mdx$/, '');
  return /^[a-zA-Z0-9_-]+$/.test(realSlug) ? realSlug : null;
}

/** What `safeSlug` asks of a content file's name, for the log and the checker. */
export const NAME_RULE =
  'the name before .mdx may only use the letters A to Z, digits, hyphens, and underscores';

/**
 * A display string as a URL slug: lowercase, non-alphanumerics collapsed to a
 * single hyphen, ends trimmed. Shared by tag URLs and heading anchors. May
 * return `''`.
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Ids a post's page already has: layout, navbar, background, and footnotes. */
const PAGE_IDS = ['main-content', 'mobile-menu', 'bg-grain', 'footnote-label'];

/**
 * `slugify` for one document's headings: a repeat takes the first free `-1`,
 * `-2` suffix, as on GitHub. Another script or an emoji is `section`, and
 * punctuation alone is `''`.
 */
export function slugger(): (text: string) => string {
  const taken = new Set(PAGE_IDS);
  return (text) => {
    const base = slugify(text) || (/[^\s\p{P}]/u.test(text) ? 'section' : '');
    if (base === '') return '';
    let id = base;
    for (let n = 1; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    return id;
  };
}

/** A folder slug as a display name: `open-source` becomes `Open Source`. */
export function titleFromSlug(slug: string): string {
  return slug
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
