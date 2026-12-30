import {
  contentDir,
  isDraft,
  listMdxFiles,
  readMdxFile,
  strings,
  text,
  type MdxFile,
} from './content.ts';
import { publicSrc } from './image-src.ts';
import { readBody, readTime, type BodyText, type Heading } from './markdown.ts';
import { slugify } from './slug.ts';
import { byDateDesc } from './sort.ts';

const postsDirectory = contentDir('blog');

export interface BlogPostMeta {
  title: string;
  date: string;
  // Only title and date are structural; a post with no tags is publishable.
  tags: string[];
  // Derived from the body when frontmatter omits them, so they are never blank.
  readTime: string;
  excerpt: string;
  updated?: string;
  image?: string;
  /** Only ever set on a direct lookup; listings filter drafts out. */
  draft?: true;
  /** Forces the contents list on or off. */
  toc?: boolean;
}

export interface BlogPostSummary {
  slug: string;
  meta: BlogPostMeta;
}

export interface BlogPost extends BlogPostSummary {
  content: string;
  headings: Heading[];
}

// Parsing takes up to 20 ms. Keyed by the frontmatter object, which an edit
// to the file replaces.
const bodies = new WeakMap<object, BodyText>();

function bodyOf(file: MdxFile): BodyText {
  let body = bodies.get(file.data);
  if (!body) bodies.set(file.data, (body = readBody(file.content)));
  return body;
}

/**
 * Frontmatter as `BlogPostMeta`, deriving what the author left out. Only named
 * fields: client components receive all of it.
 */
function postMeta(file: MdxFile): BlogPostMeta {
  const { data } = file;
  return {
    title: data.title as string,
    date: data.date as string,
    tags: strings(data.tags),
    readTime: text(data.readTime, '') || readTime(bodyOf(file).words),
    excerpt: text(data.excerpt, '') || bodyOf(file).excerpt,
    updated: text(data.updated, '') || undefined,
    image: publicSrc(text(data.image, ''), `/blog/${file.slug}`) || undefined,
    ...(isDraft(data) && { draft: true as const }),
    toc: typeof data.toc === 'boolean' ? data.toc : undefined,
  };
}

export function getPostBySlug(slug: string): BlogPost | null {
  const file = readMdxFile(postsDirectory, slug, {
    required: ['title', 'date'],
  });
  if (file === null) return null;

  return {
    slug: file.slug,
    meta: postMeta(file),
    content: file.content,
    headings: bodyOf(file).headings,
  };
}

// List views (/blog, sitemap) need metadata only, so `content` is dropped.
export function getAllPostMeta(): BlogPostSummary[] {
  return listMdxFiles(postsDirectory, { required: ['title', 'date'] })
    .map((file) => ({ slug: file.slug, meta: postMeta(file) }))
    .sort((a, b) => byDateDesc(a.meta, b.meta));
}

/** Below this a tag view is thin duplicate content: no sitemap, noindex. */
export const TAG_INDEX_MIN_POSTS = 3;

export interface Tag {
  name: string;
  slug: string;
  count: number;
}

/**
 * Distinct tags across published posts, most-used first. Display name is
 * first-seen and posts arrive newest-first, so the newest spelling wins.
 */
export function getTags(): Tag[] {
  const byName = new Map<string, Tag>();
  for (const post of getAllPostMeta()) {
    // Per post, so `tags: ['AI', 'ai']` counts once.
    for (const slug of new Set(post.meta.tags.map(slugify))) {
      if (slug === '') continue;
      const tag = byName.get(slug);
      if (tag) tag.count += 1;
      else
        byName.set(slug, {
          name: post.meta.tags.find((n) => slugify(n) === slug) ?? slug,
          slug,
          count: 1,
        });
    }
  }
  return [...byName.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name),
  );
}

/** Published posts carrying a tag, by slug; `[]` for an unknown slug. */
export function getPostsByTag(slug: string): BlogPostSummary[] {
  return getAllPostMeta().filter((post) =>
    post.meta.tags.some((name) => slugify(name) === slug),
  );
}

/** All that a link to a neighbor shows, since the browser gets it as data. */
export interface PostLink {
  slug: string;
  title: string;
}

const postLink = ({ slug, meta }: BlogPostSummary): PostLink => ({
  slug,
  title: meta.title,
});

/** Neighbors in the published list; `{}` for a draft or unknown slug. */
export function getAdjacentPosts(slug: string): {
  prev?: PostLink;
  next?: PostLink;
} {
  const posts = getAllPostMeta();
  const i = posts.findIndex((p) => p.slug === slug);
  if (i === -1) return {};
  // Newest-first, so the older post is the next index.
  const [older, newer] = [posts[i + 1], posts[i - 1]];
  return {
    prev: older && postLink(older),
    next: newer && postLink(newer),
  };
}
