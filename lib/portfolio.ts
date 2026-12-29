import fs from 'fs';
import path from 'path';
import { imageDimensions, loadableCover } from './image.ts';
import { mediaDir, mediaFilePath } from './image-src.ts';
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
function buttonHref(value: unknown): string | undefined {
  const href = text(value, '');
  return href && isSafeHref(href) ? href : undefined;
}

function projectSummary(section: SectionSlug, file: MdxFile): ProjectSummary {
  const { data } = file;
  const link = buttonHref(data.link);
  return {
    section,
    slug: file.slug,
    title: data.title as string,
    description: text(data.description, ''),
    coverImage: text(data.coverImage, ''),
    date: text(data.date, ''),
    updated: text(data.updated, '') || undefined,
    ...(isDraft(data) && { draft: true as const }),
    tech: strings(data.tech),
    link,
    linkLabel: link && (text(data.linkLabel, '') || 'Visit Site'),
    github: buttonHref(data.github),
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
function listGalleryImageFiles(slug: string): string[] {
  return listDir(path.join(mediaPhotographyDirectory, slug))
    .filter((file) => IMAGE_FILE_RE.test(file))
    .sort(byName);
}

/** Encoded, since a file name may hold `#`, `?` or `%`. */
function photoSrc(slug: string, file: string): string {
  return `/media/portfolio/photography/${slug}/${encodeURIComponent(file)}`;
}

/**
 * Newest mtime of a gallery's media folder and photos. The folder's moves when
 * a photo is added or removed, even if the copy kept the file's old mtime.
 */
export function galleryPhotosChanged(slug: string): Date | undefined {
  const dir = path.join(mediaPhotographyDirectory, slug);
  const files = listGalleryImageFiles(slug).map((file) => path.join(dir, file));
  const times = [dir, ...files].flatMap((file) => {
    try {
      return [fs.statSync(file).mtimeMs];
    } catch {
      return [];
    }
  });
  return times.length > 0 ? new Date(Math.max(...times)) : undefined;
}

/**
 * Cover src without dimension reads: frontmatter if its file exists, else the
 * first image in the gallery folder, else empty (CoverImage's gradient fallback).
 */
function galleryCoverSrc(slug: string, coverImage: unknown): string {
  const own = text(coverImage, '');
  const file = mediaFilePath(own);
  if (file !== null && fs.existsSync(file)) return own;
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

  // `Promise.all` keeps the readdir order; an unreadable file drops out.
  const scanned = await Promise.all(
    listGalleryImageFiles(slug).map(async (file) => {
      const imagePath = path.join(imagesDir, file);
      try {
        const { width, height } = await imageDimensions(imagePath);
        return {
          id: file,
          src: photoSrc(slug, file),
          // Filled in by the caller when frontmatter has nothing: a filename is
          // worse than useless read aloud.
          alt: alt[file] ?? '',
          width,
          height,
        };
      } catch (e) {
        console.error(`Error reading image dimensions for ${imagePath}`, e);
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
    (await loadableCover(text(data.coverImage, ''))) ||
    (await loadableCover(images[0]?.src));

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
 * Gallery listing: one readdir per gallery, no image headers. Also feeds the
 * hub via `getSectionSummaries`.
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
