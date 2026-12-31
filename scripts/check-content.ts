/**
 * Linter for content/: `npm run check:content`. Catches what the renderers
 * tolerate silently: typo'd keys, empty titles, tags spelled two ways, dead
 * links, bodies that do not compile. Errors exit 1; the rest is informational.
 */
import fs from 'fs';
import path from 'path';
import { serialize } from 'next-mdx-remote/serialize';
import { INTEREST_ICON_NAMES, SKILL_ICON_NAMES } from '../lib/about.ts';
import { parseChart, type BarProps, type MarkerProps } from '../lib/chart.ts';
import {
  contentDir,
  isDraft,
  listMdxSlugs,
  readMdxFile,
} from '../lib/content.ts';
import { isSafeHref } from '../lib/href.ts';
import { loadableCover, photoDimensions } from '../lib/image.ts';
import { hasFile, mediaDir, ownUrl, publicSrc } from '../lib/image-src.ts';
import { mdxPlugins, mdxProblem } from '../lib/mdx-plugins.ts';
import { navLinks } from '../lib/nav.ts';
import {
  PORTFOLIO_SECTIONS,
  getSection,
  listGalleryImageFiles,
} from '../lib/portfolio.ts';
import {
  IMAGE_IN,
  LINK_IN,
  publicValue,
  rehypePublicMedia,
  tagOf,
  type BodyNode,
} from '../lib/public-media.ts';
import { NAME_RULE, safeSlug, slugify } from '../lib/slug.ts';

interface Schema {
  /** Keys whose absence leaves something visibly blank or unsorted. */
  required: string[];
  known: string[];
  /** Frontmatter key holding a site-relative image path. */
  image: string;
  /** Only blog posts carry tags. */
  tags: boolean;
  /** Keys that must be lists of strings. */
  lists: string[];
  /** Keys that must be text; an empty key reads as absent. */
  texts: string[];
  /** Keys that hold a link. */
  links: string[];
  /** Whether loose content in the body gets a card; null if no page shows it. */
  bodyCards: boolean | null;
}

const BLOG: Schema = {
  required: ['title', 'date'],
  known: [
    'title',
    'date',
    'updated',
    'image',
    'tags',
    'excerpt',
    'readTime',
    'draft',
    'toc',
  ],
  image: 'image',
  tags: true,
  lists: [],
  texts: ['image', 'excerpt', 'readTime'],
  links: [],
  bodyCards: false,
};

const PROJECT: Schema = {
  required: ['title', 'description'],
  known: [
    'title',
    'description',
    'date',
    'updated',
    'coverImage',
    'tech',
    'link',
    'linkLabel',
    'github',
    'draft',
  ],
  image: 'coverImage',
  tags: false,
  lists: ['tech'],
  texts: ['coverImage', 'link', 'linkLabel', 'github'],
  links: ['link', 'github'],
  bodyCards: true,
};

const GALLERY: Schema = {
  required: ['title', 'description'],
  known: [
    'title',
    'description',
    'cardDescription',
    'date',
    'updated',
    'coverImage',
    'alt',
    'draft',
  ],
  image: 'coverImage',
  tags: false,
  lists: [],
  texts: ['coverImage', 'cardDescription'],
  links: [],
  bodyCards: null,
};

/** More than this on one post and the tags stop narrowing anything. */
const MAX_TAGS = 6;

const errors: string[] = [];
const notes: string[] = [];

const error = (file: string, message: string) =>
  errors.push(`${file}: ${message}`);

const isStringList = (value: unknown) =>
  Array.isArray(value) && value.every((v) => typeof v === 'string');

const isMap = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A value the page drops because it is not text. */
function checkText(file: string, key: string, value: unknown) {
  if (value == null || typeof value === 'string') return;
  const got = Array.isArray(value)
    ? 'a list'
    : typeof value === 'object'
      ? 'nested keys'
      : `a ${typeof value} (quote it)`;
  error(file, `${key} must be text, not ${got}`);
}

const HIDDEN =
  'could show the file name of an image, so the page leaves it out';

const UNUSABLE = 'is damaged, unreadable, too large, or not an image';

/** An image the page would leave out or draw broken. */
async function checkImage(
  file: string,
  label: string,
  src: string,
  page: string,
) {
  const address = publicSrc(src, page);
  // Typed as they are, these end or break the address.
  const bare = /[?#]|%(?![\da-f]{2})/i.test(src);
  if (bare || !address.startsWith('/media/')) {
    error(
      file,
      `${label} "${src}" is not a site-relative media path (in a file name, write # as %23, ? as %3F, % as %25)`,
    );
  } else if (!hasFile(address)) {
    error(file, `${label} "${src}" has no file under media/`);
  } else if ((await loadableCover(address)) === '') {
    error(file, `${label} "${src}" ${UNUSABLE}`);
  }
}

const PAGES = new Set<string>([
  ...navLinks.map(({ href }) => href),
  ...PORTFOLIO_SECTIONS.map(({ slug }) => `/portfolio/${slug}`),
  '/feed.xml',
  '/sitemap.xml',
]);

function leadsSomewhere(pathname: string): boolean {
  const at = pathname.replace(/(.)\/$/, '$1');
  if (PAGES.has(at) || hasFile(publicSrc(at))) return true;
  return (
    /^\/(blog|portfolio\/[^/]+)\/[^/]+$/.test(at) &&
    fs.existsSync(contentDir(`${at.slice(1)}.mdx`))
  );
}

/** A link on the page at `page` that is dropped or dead. Other sites are not visited. */
function checkLink(
  file: string,
  label: string,
  href: string,
  page: string,
  ids?: Set<string>,
) {
  const at = `${label} "${href}"`;
  if (!isSafeHref(href)) {
    error(
      file,
      `${at} is not http, https or mailto, so it is not shown as a link`,
    );
    return;
  }
  const url = ownUrl(href, page);
  if (url === null) {
    if (!publicSrc(href, page)) error(file, `${at} ${HIDDEN}`);
    if (href.startsWith('//media/')) {
      notes.push(
        `${file}: ${at} leads to a site named "media"; a file here starts with /media/`,
      );
    }
    return;
  }
  const { pathname, hash } = url;
  if (ids && hash && pathname === page) {
    if (!ids.has(hash.slice(1))) {
      error(file, `${at} matches no heading in this text`);
    }
  } else if (href === '' || !leadsSomewhere(pathname)) {
    const hint = /^$|^\/|^https?:/i.test(href)
      ? ''
      : ' (another site needs https://)';
    error(file, `${at} leads to no page or file here${hint}`);
  } else if (
    hash &&
    /\.svg$/i.test(pathname) &&
    !publicSrc(href, page).includes('#')
  ) {
    error(
      file,
      `${at} loses its fragment because it looks like a file name. In an SVG view ID write the last dot as %2E. In a file name write # as %23`,
    );
  } else if (!publicSrc(href, page)) {
    error(file, `${at} ${HIDDEN}`);
  }
}

const propsOf = (node: BodyNode): Record<string, unknown> =>
  node.properties ??
  Object.fromEntries<unknown>(
    (node.attributes ?? []).map(({ name = '', value }) => [
      name,
      value ?? true,
    ]),
  );

/** MDX the page would replace with its fallback line, or show in part. */
async function checkMdx(
  file: string,
  source: string,
  page: string,
  { cards = false, field = '' } = {},
) {
  // Browsers scroll up for `#top` without a matching id.
  const ids = new Set(['top']);
  const links = new Set<string>();
  const images = new Set<string>();
  const hidden = new Set<string>();
  const charts: BodyNode[] = [];
  const collect = (node: BodyNode) => {
    const tag = tagOf(node);
    const props = propsOf(node);
    if (tag === 'BarChart') charts.push(node);

    const href = props[LINK_IN.get(tag) ?? ''];
    if (typeof href === 'string') links.add(href);
    else if (tag === 'CoverCard') links.add('');

    const src = props[IMAGE_IN.get(tag) ?? ''];
    // A cover may have no image; an image without an address shows nothing.
    if (typeof src === 'string' && src) images.add(src);
    else if (IMAGE_IN.has(tag) && !tag.startsWith('Cover')) images.add('');

    for (const [name, value] of Object.entries(props)) {
      // Links and images have checks of their own.
      if (name === LINK_IN.get(tag) || name === IMAGE_IN.get(tag)) continue;
      if (publicValue(tag, name, value, page) === undefined) {
        hidden.add(`${name} "${String(value)}"`);
      }
    }

    node.children?.forEach(collect);
  };
  const collectIds = (node: BodyNode) => {
    const { id } = propsOf(node);
    if (typeof id === 'string') ids.add(id);
    node.children?.forEach(collectIds);
  };

  const plugins = mdxPlugins(cards);
  try {
    await serialize(source, {
      mdxOptions: {
        ...plugins,
        // Addresses as typed, then ids as the page makes them.
        rehypePlugins: [
          () => collect,
          () => rehypePublicMedia(page),
          ...plugins.rehypePlugins,
          () => collectIds,
        ],
      },
    });
  } catch (e) {
    const why = mdxProblem(e, source, file, field);
    error(file, `${field || 'body'} does not compile: ${why}`);
    return;
  }

  const label = field || 'body';
  for (const href of links) checkLink(file, `${label} link`, href, page, ids);
  for (const src of images) {
    await checkImage(file, `${label} image`, src, page);
  }
  for (const attribute of hidden) {
    error(file, `${label} ${attribute} ${HIDDEN}`);
  }
  for (const { children = [] } of charts) {
    const all = (tag: string) =>
      children.filter(({ name }) => name === tag).map(propsOf);
    try {
      parseChart(
        all('Bar') as unknown as BarProps[],
        all('Marker') as unknown as MarkerProps[],
      );
    } catch (e) {
      error(file, `chart not drawn: ${(e as Error).message}`);
    }
  }
}

/** Every tag spelling seen, by slug, with the files that used it. */
const spellings = new Map<string, Map<string, string[]>>();

function checkDate(file: string, key: string, value: unknown) {
  if (value === undefined) return;
  if (typeof value !== 'string') {
    error(file, `${key} must be a quoted string, got ${typeof value}`);
    return;
  }
  if (Number.isNaN(Date.parse(value))) {
    error(file, `${key} "${value}" is not a parseable date`);
  }
}

function checkTags(file: string, value: unknown) {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    error(file, `tags must be a list, got ${typeof value}`);
    return;
  }
  const names = value.filter((v) => typeof v === 'string');
  if (names.length !== value.length) {
    error(file, 'tags contains a non-string entry');
  }
  if (names.length > MAX_TAGS) {
    notes.push(`${file}: ${names.length} tags (over ${MAX_TAGS})`);
  }
  for (const name of names) {
    const slug = slugify(name);
    if (slug === '') {
      error(file, `tag "${name}" has no slug-able characters`);
      continue;
    }
    const byName = spellings.get(slug) ?? new Map<string, string[]>();
    byName.set(name, [...(byName.get(name) ?? []), file]);
    spellings.set(slug, byName);
  }
}

/** A gallery's `alt` map: text, for photos that exist. */
function checkAlt(file: string, slug: string, value: unknown) {
  if (value == null) return;
  if (!isMap(value)) {
    error(file, 'alt must be nested keys, one per photo');
    return;
  }
  const folder = `portfolio/photography/${slug}`;
  // No folder at all is a checkout without its photographs.
  const here = fs.existsSync(path.join(mediaDir(), folder));
  for (const [photo, words] of Object.entries(value)) {
    checkText(file, `alt "${photo}"`, words);
    if (here && !fs.existsSync(path.join(mediaDir(), folder, photo))) {
      error(file, `alt "${photo}" is not a file in media/${folder}`);
    }
  }
}

/** Photos the gallery would leave out. */
async function checkPhotos(file: string, slug: string) {
  const folder = path.join(mediaDir(), 'portfolio/photography', slug);
  for (const photo of listGalleryImageFiles(slug)) {
    await photoDimensions(path.join(folder, photo)).catch(() => {
      error(file, `photo "${photo}" ${UNUSABLE}`);
    });
  }
}

async function checkFile(dir: string, slug: string, schema: Schema) {
  const file = path.join(dir, `${slug}.mdx`);
  if (safeSlug(slug) !== slug) {
    error(file, NAME_RULE);
    return;
  }
  // No `required` here, so a bad field is reported and the file still reads.
  const parsed = readMdxFile(dir, slug);
  if (parsed === null) {
    error(file, 'unreadable or unparseable');
    return;
  }
  const { data } = parsed;

  for (const key of schema.required) {
    const value = data[key];
    if (typeof value !== 'string' || value.trim() === '') {
      error(file, `missing or empty required field "${key}"`);
    }
  }

  for (const key of Object.keys(data)) {
    if (!schema.known.includes(key)) {
      error(file, `unknown frontmatter key "${key}"`);
    }
  }

  checkDate(file, 'date', data.date);
  checkDate(file, 'updated', data.updated);

  for (const key of ['draft', 'toc']) {
    const value = data[key];
    if (value !== undefined && typeof value !== 'boolean') {
      error(
        file,
        `${key} must be a boolean, got ${typeof value} (${JSON.stringify(value)})`,
      );
    }
  }

  const page = `/${path.relative(contentDir(), path.join(dir, slug))}`;
  const src = data[schema.image];
  if (typeof src === 'string' && src.trim() !== '') {
    await checkImage(file, schema.image, src, page);
  }

  for (const key of schema.lists) {
    const value = data[key];
    if (value !== undefined && !isStringList(value)) {
      error(file, `${key} must be a list of strings`);
    }
  }
  for (const key of schema.texts) checkText(file, key, data[key]);

  for (const key of schema.links) {
    const href = data[key];
    if (typeof href === 'string' && href.trim() !== '') {
      checkLink(file, key, href, page);
    }
  }

  if (schema.tags) checkTags(file, data.tags);
  if (schema === GALLERY) {
    checkAlt(file, slug, data.alt);
    await checkPhotos(file, slug);
  }

  if (schema.bodyCards !== null) {
    await checkMdx(file, parsed.content, page, { cards: schema.bodyCards });
  }

  if (isDraft(data)) {
    const scheduled = !isDraft({ draft: data.draft });
    notes.push(
      `${file}: ${scheduled ? `scheduled for ${String(data.date)}` : 'draft'}`,
    );
  }
}

/**
 * A single page's file: unknown keys, and values in `texts` the page would drop.
 * Null if it is absent or unreadable.
 */
function readPage(name: string, texts: string[], others: string[] = []) {
  const file = path.join(contentDir(), `${name}.mdx`);
  if (!fs.existsSync(file)) return null;
  const parsed = readMdxFile(contentDir(), name);
  if (parsed === null) {
    error(file, 'unreadable or unparseable');
    return null;
  }
  const { data, content } = parsed;
  for (const key of Object.keys(data)) {
    if (![...texts, ...others].includes(key)) {
      error(file, `unknown frontmatter key "${key}"`);
    }
  }
  for (const key of texts) checkText(file, key, data[key]);
  return { file, data, content };
}

async function checkHome() {
  const page = readPage('home', ['eyebrow', 'headline'], ['words']);
  if (page === null) return;
  const { words } = page.data;
  if (words !== undefined && !isStringList(words)) {
    error(page.file, 'words must be a list of strings');
  }
  await checkMdx(page.file, page.content, '/');
}

async function checkContact() {
  const page = readPage('contact', ['heading', 'highlight', 'description']);
  if (page) await checkMdx(page.file, page.content, '/contact');
}

/** about.mdx: also the entries the page would skip or show empty. */
async function checkAbout() {
  const page = readPage(
    'about',
    [
      'heading',
      'description',
      'skillsHeading',
      'skillsBlurb',
      'interestsHeading',
      'interestsBlurb',
    ],
    ['skills', 'interests'],
  );
  if (page === null) return;
  const { file, data, content } = page;
  for (const [key, icons] of [
    ['skills', SKILL_ICON_NAMES],
    ['interests', INTEREST_ICON_NAMES],
  ] as const) {
    const value = data[key];
    if (value === undefined) continue;
    if (!Array.isArray(value)) {
      error(file, `${key} must be a list, got ${typeof value}`);
      continue;
    }
    value.forEach((entry: unknown, i) => {
      const item = (entry ?? {}) as Record<string, unknown>;
      const at = `${key} entry ${i + 1}`;
      if (typeof item.name !== 'string' || item.name.trim() === '') {
        error(file, `${at} has no name`);
      } else if (key === 'skills' && !isStringList(item.items)) {
        error(file, `${at}: items must be a list of strings`);
      } else if (key === 'interests') {
        checkText(file, `${at}: blurb`, item.blurb);
      }
      if (item.icon != null && !icons.some((icon) => icon === item.icon)) {
        error(
          file,
          `${at}: icon ${JSON.stringify(item.icon)} is not one of ${icons.join(', ')}`,
        );
      }
    });
  }
  await checkMdx(file, content, '/about');
}

/** portfolio.mdx: also unknown sections, and section values the pages would drop. */
async function checkPortfolioPage() {
  const page = readPage('portfolio', ['description'], ['sections']);
  if (!page || page.data.sections === undefined) return;
  const { file, data } = page;
  if (!isMap(data.sections)) {
    error(file, 'sections must be nested keys');
    return;
  }
  const slugs: string[] = PORTFOLIO_SECTIONS.map((s) => s.slug);
  for (const [slug, copy] of Object.entries(data.sections)) {
    if (!slugs.includes(slug)) {
      error(file, `unknown section "${slug}"`);
    } else if (!isMap(copy)) {
      error(file, `sections.${slug} must be nested keys`);
    } else {
      for (const [key, value] of Object.entries(copy)) {
        if (['name', 'description', 'note'].includes(key)) {
          checkText(file, `sections.${slug}.${key}`, value);
        } else {
          error(file, `unknown key "${key}" in sections.${slug}`);
        }
      }
      if (typeof copy.note !== 'string') continue;
      const page = `/portfolio/${slug}`;
      const field = `sections.${slug}.note`;
      await checkMdx(file, copy.note, page, { field });
      if (getSection(slug)?.type !== 'gallery') continue;
      // Every gallery shows it too, one folder deeper.
      const known = errors.length;
      await checkMdx(file, copy.note, `${page}/gallery`, { field });
      for (const found of errors.splice(known)) {
        if (errors.includes(found)) continue;
        errors.push(`${found}, on the page of a gallery: start it with "/"`);
      }
    }
  }
}

function checkTagVocabulary() {
  // `next-js` and `nextjs` slug apart, so report the spellings together.
  const collapsed = new Map<string, string[]>();
  for (const slug of spellings.keys()) {
    const key = slug.replace(/-/g, '');
    collapsed.set(key, [...(collapsed.get(key) ?? []), slug]);
  }
  for (const [key, slugs] of collapsed) {
    if (slugs.length > 1) {
      errors.push(
        `tags: ${slugs.map((s) => `"${s}"`).join(' and ')} both reduce to "${key}" — pick one spelling`,
      );
    }
  }

  for (const [slug, byName] of spellings) {
    if (byName.size > 1) {
      const where = [...byName]
        .map(([name, files]) => `"${name}" (${files.length})`)
        .join(', ');
      errors.push(`tags: "${slug}" is spelled ${byName.size} ways: ${where}`);
    }
  }
}

function reportTagVocabulary() {
  const counts = [...spellings]
    .map(([slug, byName]) => ({
      slug,
      name: [...byName.keys()][0] ?? slug,
      count: [...byName.values()].flat().length,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  if (counts.length === 0) return;
  console.log(`\nTag vocabulary (${counts.length}):`);
  for (const { name, slug, count } of counts) {
    console.log(`  ${String(count).padStart(3)}  ${name}  (${slug})`);
  }
  const singles = counts.filter((t) => t.count === 1);
  if (singles.length > 0) {
    console.log(
      `\n${singles.length} single-post tag(s), merge candidates: ${singles
        .map((t) => t.name)
        .join(', ')}`,
    );
  }
}

// Absent folders inside it are fine; without the folder nothing was checked.
try {
  fs.readdirSync(contentDir());
} catch (e) {
  error(contentDir(), (e as Error).message);
}

const blogDir = contentDir('blog');
for (const slug of listMdxSlugs(blogDir)) await checkFile(blogDir, slug, BLOG);

for (const section of PORTFOLIO_SECTIONS) {
  const dir = path.join(contentDir('portfolio'), section.slug);
  const schema = section.type === 'gallery' ? GALLERY : PROJECT;
  for (const slug of listMdxSlugs(dir)) await checkFile(dir, slug, schema);
}

await checkHome();
await checkContact();
await checkAbout();
await checkPortfolioPage();
readPage('blog', ['description']);
readPage('not-found', ['title', 'message']);

checkTagVocabulary();

if (notes.length > 0) {
  console.log('Notes:');
  for (const note of notes) console.log(`  ${note}`);
}

reportTagVocabulary();

if (errors.length > 0) {
  console.error(`\n${errors.length} error(s):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exitCode = 1;
} else {
  console.log('\nNo problems found.');
}
