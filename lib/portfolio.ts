import fs from 'fs';
import path from 'path';
import { loadableCover, photoDimensions } from './image.ts';
import {
  hasFile,
  isDiskError,
  mediaDir,
  publicName,
  publicSrc,
} from './image-src.ts';
import { logFailure } from './media.ts';
import {
  contentDir,
  isDraft,
  listDir,
  listMdxFiles,
  readMdxFile,
  strings,
  text,
  type MdxFile,
} from './content.ts';
import { isSafeHref } from './href.ts';
import { titleFromSlug } from './slug.ts';
import { byDateDesc, byName } from './sort.ts';

/**
 * MDX-driven Portfolio data layer. Three sections, each a folder of `.mdx`
 * under `content/portfolio/<section>/`: 'technology-consulting' and
 * 'open-source' render as project write-ups, 'photography' as a gallery whose
 * images are scanned from `media/portfolio/photography/<slug>/`. Adding an
 * item is dropping an MDX file in the matching folder.
 */

export const PORTFOLIO_SECTIONS = [
  { slug: 'technology-consulting', type: 'project' },
  { slug: 'photography', type: 'gallery' },
  { slug: 'open-source', type: 'project' },
] as const;

/** Copy from `content/portfolio.mdx`; `description`, `note` are '' if unset. */
export type PortfolioSection = (typeof PORTFOLIO_SECTIONS)[number] & {
  name: string;
  description: string;
  note: string;
};
export type SectionSlug = PortfolioSection['slug'];

export interface PortfolioImage {
  id: string;
  src: string;
  alt: string;
  width: number;
  height: number;
  unoptimized?: true;
}

/** Project-style item (technology-consulting, open-source). */
export interface ProjectItem {
  section: SectionSlug;
  slug: string;
  title: string;
  description: string;
  coverImage: string;
  date: string;
  updated?: string;
  /** Only ever set on a direct lookup; listings filter drafts out. */
  draft?: true;
  content?: string;
  tech?: string[];
  link?: string;
  /** Button text for `link`; set whenever `link` is. */
  linkLabel?: string;
  github?: string;
}

/** Gallery-style item. No `content`: nothing renders a photography body. */
export interface GalleryItem {
  section: 'photography';
  slug: string;
  title: string;
  description: string;
  coverImage: string;
  date: string;
  draft?: true;
  images: PortfolioImage[];
}

/**
 * Listing shapes: covers, titles, and a photo count, without the MDX body or
 * the per-image dimensions. Same split as `getAllPostMeta` (see lib/mdx.ts).
 */
export type ProjectSummary = Omit<ProjectItem, 'content'>;

export type GallerySummary = Omit<GalleryItem, 'images'> & {
  imageCount: number;
  cardDescription?: string;
  updated?: string;
};

/** Hub-card summary for the /portfolio index. */
export interface SectionSummary {
  slug: SectionSlug;
  name: string;
  type: PortfolioSection['type'];
  count: number;
  coverImage: string | null;
}

const portfolioDirectory = contentDir('portfolio');
// A file whose frontmatter was not recognized has no title, and may be a draft.
const ENTRY = { required: ['title'] };
const mediaPhotographyDirectory = path.join(
  mediaDir(),
  'portfolio/photography',
);

/** Nested frontmatter keys, or {} for anything that is not a map. */
function keys(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function portfolioPage(): Record<string, unknown> {
  return readMdxFile(contentDir(), 'portfolio')?.data ?? {};
}

export function getPortfolioPage(): { description: string } {
  return { description: text(portfolioPage().description, '') };
}

export function getSections(): PortfolioSection[] {
  const copy = keys(portfolioPage().sections);
  return PORTFOLIO_SECTIONS.map((section) => {
    const data = keys(copy[section.slug]);
    return {
      ...section,
      name: text(data.name, titleFromSlug(section.slug)),
      description: text(data.description, ''),
      note: text(data.note, ''),
    };
  });
}

/** Look up a section by slug; validates a dynamic route param. */
export function getSection(slug: string): PortfolioSection | null {
  return getSections().find((s) => s.slug === slug) ?? null;
}

function sectionDir(section: SectionSlug): string {
  return path.join(portfolioDirectory, section);
}

// -- Project sections --------------------------------------------------------

/** Checked as links in page bodies are; an unsafe one gets no button. */
function buttonHref(value: unknown, page: string): string | undefined {
  const href = text(value, '');
  return isSafeHref(href) ? publicSrc(href, page) || undefined : undefined;
}

function projectSummary(section: SectionSlug, file: MdxFile): ProjectSummary {
  const { data } = file;
  const page = `/portfolio/${section}/${file.slug}`;
  const link = buttonHref(data.link, page);
  return {
    section,
    slug: file.slug,
    title: data.title as string,
    description: text(data.description, ''),
    coverImage: publicSrc(text(data.coverImage, ''), page),
    date: text(data.date, ''),
    updated: text(data.updated, '') || undefined,
    ...(isDraft(data) && { draft: true as const }),
    tech: strings(data.tech),
    link,
    linkLabel: link && (text(data.linkLabel, '') || 'Visit Site'),
    github: buttonHref(data.github, page),
  };
}

export function getProjectItem(
  section: SectionSlug,
  slug: string,
): ProjectItem | null {
  const file = readMdxFile(sectionDir(section), slug, ENTRY);
  if (file === null) return null;
  return { ...projectSummary(section, file), content: file.content };
}

/** Listing: metadata only, no MDX body. */
export function getProjectItems(section: SectionSlug): ProjectSummary[] {
  return listMdxFiles(sectionDir(section), ENTRY)
    .map((file) => projectSummary(section, file))
    .sort(byDateDesc);
}

// -- Photography (gallery) section ------------------------------------------

const IMAGE_FILE_RE = /\.(jpe?g|png|webp|gif)$/i;

/** Image filenames in a gallery's folder. */
export function listGalleryImageFiles(slug: string): string[] {
  return listDir(path.join(mediaPhotographyDirectory, slug))
    .filter((file) => IMAGE_FILE_RE.test(file))
    .sort(byName);
}

/** Encoded, since a name may hold `#`, `?` or `%`. */
function photoSrc(slug: string, file: string): string {
  return `/media/portfolio/photography/${slug}/${encodeURIComponent(publicName(file))}`;
}

/**
 * Day a photo was last added to or removed from a gallery, for the sitemap.
 * Never a photo's own time, which can be when it was taken.
 */
export function galleryPhotosChanged(slug: string): Date | undefined {
  try {
    const { mtime } = fs.statSync(path.join(mediaPhotographyDirectory, slug));
    return new Date(mtime.setUTCHours(0, 0, 0, 0));
  } catch {
    return undefined;
  }
}

/** The cover a gallery's frontmatter names, or ''. */
const ownCover = (slug: string, coverImage: unknown) =>
  publicSrc(text(coverImage, ''), `/portfolio/photography/${slug}`);

/**
 * Cover src without dimension reads: frontmatter if its file exists, else the
 * first image in the gallery folder, else empty (CoverImage's gradient fallback).
 */
function galleryCoverSrc(slug: string, coverImage: unknown): string {
  const own = ownCover(slug, coverImage);
  if (hasFile(own)) return own;
  const first = listGalleryImageFiles(slug)[0];
  return first ? photoSrc(slug, first) : '';
}

/**
 * Per-image alt text from gallery frontmatter, keyed by filename:
 *
 *   alt:
 *     dsc_0142.jpg: 'Fog lifting off the ridge at sunrise'
 *
 * Only string values are kept, since alt text is read aloud verbatim.
 */
function altMap(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

async function scanImages(
  slug: string,
  alt: Record<string, string>,
): Promise<PortfolioImage[]> {
  const imagesDir = path.join(mediaPhotographyDirectory, slug);

  // `Promise.all` keeps the readdir order; a photo that cannot be opened drops out.
  const scanned = await Promise.all(
    listGalleryImageFiles(slug).map(async (file) => {
      const imagePath = path.join(imagesDir, file);
      try {
        const size = await photoDimensions(imagePath);
        return {
          id: publicName(file),
          src: photoSrc(slug, file),
          // Filled in by the caller when frontmatter has nothing: a filename is
          // worse than useless read aloud.
          alt: alt[file] ?? '',
          ...size,
        };
      } catch (error) {
        // Damage has been logged once.
        if (isDiskError(error)) logFailure(imagePath, error);
        return null;
      }
    }),
  );

  return scanned.filter((image): image is PortfolioImage => image !== null);
}

export async function getPhotographyGallery(
  slug: string,
): Promise<GalleryItem | null> {
  const file = readMdxFile(sectionDir('photography'), slug, ENTRY);
  if (file === null) return null;

  const { data } = file;
  const title = data.title as string;
  const images = (await scanImages(file.slug, altMap(data.alt))).map(
    (image, i, all) => ({
      ...image,
      alt: image.alt || `${title}, photo ${i + 1} of ${all.length}`,
    }),
  );
  const coverImage =
    (await loadableCover(ownCover(file.slug, data.coverImage))) ||
    (images[0]?.src ?? '');

  return {
    section: 'photography',
    slug: file.slug,
    title,
    description: text(data.description, ''),
    coverImage,
    date: text(data.date, ''),
    ...(isDraft(data) && { draft: true as const }),
    images,
  };
}

/**
 * Gallery listing: one readdir per gallery, and no photo is opened, so the count
 * includes damaged ones. Also feeds the hub via `getSectionSummaries`.
 */
export function getPhotographyGalleries(): GallerySummary[] {
  return listMdxFiles(sectionDir('photography'), ENTRY)
    .map((mdx) => {
      const { data } = mdx;
      return {
        section: 'photography' as const,
        slug: mdx.slug,
        title: data.title as string,
        description: text(data.description, ''),
        cardDescription: text(data.cardDescription, '') || undefined,
        coverImage: galleryCoverSrc(mdx.slug, data.coverImage),
        date: text(data.date, ''),
        updated: text(data.updated, '') || undefined,
        imageCount: listGalleryImageFiles(mdx.slug).length,
      };
    })
    .sort(byDateDesc);
}

// -- Hub ---------------------------------------------------------------------

export function getSectionSummaries(): SectionSummary[] {
  return getSections().map((section) => {
    if (section.type === 'gallery') {
      const covers = getPhotographyGalleries();
      return {
        slug: section.slug,
        name: section.name,
        type: section.type,
        count: covers.length,
        coverImage: covers[0]?.coverImage ?? null,
      };
    }

    const items = getProjectItems(section.slug);
    return {
      slug: section.slug,
      name: section.name,
      type: section.type,
      count: items.length,
      coverImage: items[0]?.coverImage ?? null,
    };
  });
}
