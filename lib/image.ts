import fs from 'fs';
import sharp from 'sharp';
import { mediaFilePath } from './image-src.ts';
import {
  MAX_BYTES,
  MAX_EDGE,
  attempt,
  checkPhoto,
  fileVersion,
  isAnimated,
  isOpaque,
} from './media.ts';

/**
 * Server-only: a dimension read memoized by file version. The gallery scan and
 * the MDX <img> renderer stamp it to avoid CLS. lib/media.ts serves the bytes.
 */

interface Size {
  width: number;
  height: number;
  /** Set for an SVG, whatever its name: the optimizer refuses it. */
  unoptimized?: true;
}

interface Measured {
  version: string;
  size: Size;
  mayBeLarge: boolean;
  // Set by measureCover on first use.
  opaque?: boolean;
  // Set by checked on first use.
  opens?: true;
}

const dimensionCache = new Map<string, Measured>();
// About 0.4 MB when full.
const DIMENSION_CACHE_MAX = 2000;

async function measure(imagePath: string): Promise<Measured> {
  const version = fileVersion(await fs.promises.stat(imagePath));
  const cached = dimensionCache.get(imagePath);
  if (cached?.version === version) return cached;

  // sharp remembers files by path, so a replaced one would keep its old size.
  // Set here because every copy of sharp that loads turns this back on.
  sharp.cache(false);
  const metadata = await attempt('measure', imagePath, version, () =>
    sharp(imagePath)
      .metadata()
      // sharp hides a disk error, and reading the whole file shows it.
      .catch(async () =>
        sharp(await fs.promises.readFile(imagePath)).metadata(),
      ),
  );

  const { width, height, orientation = 1, format, pages, hasAlpha } = metadata;
  // Served pixels: quarter-turns (orientations 5-8) applied, long edge capped at
  // MAX_EDGE as sanitize() does. An SVG isn't resized, but only its ratio matters.
  const turned = orientation >= 5 && !isAnimated(metadata);
  const [w, h] = turned ? [height, width] : [width, height];
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
  const size = { width: Math.round(w * scale), height: Math.round(h * scale) };
  const svg = format === 'svg';
  // No encoder adds 1% to the raw pixels, so few images can be over the limit.
  const raw = size.width * size.height * (pages ?? 1) * (hasAlpha ? 4 : 3);
  const entry: Measured = {
    version,
    size: svg ? { ...size, unoptimized: true } : size,
    mayBeLarge: svg || raw * 1.01 > MAX_BYTES,
  };

  // Insertion-ordered eviction: a long-lived container serving a bind-mounted,
  // editable tree would otherwise grow this Map for every path ever requested.
  if (dimensionCache.size >= DIMENSION_CACHE_MAX) {
    const oldest = dimensionCache.keys().next().value;
    if (oldest !== undefined) dimensionCache.delete(oldest);
  }
  dimensionCache.set(imagePath, entry);
  return entry;
}

/** `measure`, but throws on an image that the photo route would refuse. */
async function checked(file: string): Promise<Measured> {
  const m = await measure(file);
  if (!m.opens) await checkPhoto(file, m.mayBeLarge);
  m.opens = true;
  return m;
}

/** Served size of an image. Throws on one that cannot be served. */
export async function photoDimensions(file: string): Promise<Size> {
  return (await checked(file)).size;
}

/** `checked`, and a decode of the pixels, about 35 ms the first time. */
async function measureCover(file: string): Promise<Measured> {
  const m = await checked(file);
  m.opaque ??= await isOpaque(file).catch((error: unknown) => {
    // A browser can draw an SVG that sharp cannot.
    if (m.size.unoptimized) return false;
    throw error;
  });
  return m;
}

/** A cover's published address, or '' if its file is missing or cannot be served. */
export async function loadableCover(
  src: string | null | undefined,
): Promise<string> {
  if (!src) return '';
  try {
    const file = mediaFilePath(src);
    if (file === null) return '';
    await measureCover(file);
    return src;
  } catch {
    return '';
  }
}

/**
 * Intrinsic width/height for a local (media/) image, read on the server to
 * reserve layout space. Null for one that cannot be served.
 */
export async function localImageDimensions(src: string): Promise<Size | null> {
  try {
    const file = mediaFilePath(src);
    return file === null ? null : await photoDimensions(file);
  } catch {
    return null;
  }
}

/**
 * `sizes` for an object-cover image. A photo wider than its box (width over
 * height) is drawn wider than the box, so every slot grows by that factor.
 */
export async function coverSizes(
  src: string | null | undefined,
  sizes: string,
  boxAspect: number,
): Promise<string> {
  const dims = src ? await localImageDimensions(src) : null;
  if (!dims) return sizes;
  const stretch = Math.ceil((dims.width / dims.height / boxAspect) * 100) / 100;
  if (stretch <= 1) return sizes;
  return sizes
    .split(',')
    .map((slot) =>
      slot.trim().replace(/\S+$/, (len) => `calc(${len} * ${stretch})`),
    )
    .join(', ');
}

/** How a cover sits in its box when it doesn't fill it; px caps are absent for SVG. */
export interface CoverFit {
  backdrop: 'blur' | 'panel';
  maxWidth?: number;
  maxHeight?: number;
}

// Next's smallest device width: narrower covers are enlarged in a phone-wide box.
const MIN_FILL_WIDTH = 640;

/**
 * Null fills the box, cropped. Otherwise the cover is drawn whole on a backdrop:
 * a panel behind transparency, else a blurred copy of itself.
 * @param box Box width over height; omit when the box takes the cover's shape.
 * @param maxCrop Largest share of the cover a fill may crop away.
 */
export async function coverFit(
  src: string | null | undefined,
  box?: number,
  maxCrop = 0.25,
): Promise<CoverFit | null> {
  let m: Measured;
  try {
    const file = mediaFilePath(src);
    if (file === null) return null;
    m = await measureCover(file);
  } catch {
    return null;
  }

  const { width, height, unoptimized: svg } = m.size;
  const cap = svg ? {} : { maxWidth: width, maxHeight: height };
  if (!m.opaque) return { backdrop: 'panel', ...cap };
  const r = box && Number.isFinite(box) ? width / height / box : 1;
  const crop = 1 - Math.min(r, 1 / r);
  if (crop > maxCrop || (!svg && width < MIN_FILL_WIDTH)) {
    return { backdrop: 'blur', ...cap };
  }
  return null;
}
