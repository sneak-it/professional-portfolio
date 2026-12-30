import { createHmac } from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * Server-only: which image addresses are ours, and the `media/` file behind one.
 * Apart from lib/image.ts so that the proxy does not load sharp.
 */

/**
 * True for a path written plain, as Markdown encodes it, or fully encoded. The
 * optimizer caches by raw `url`, so any other spelling would be a fresh encode.
 */
export function isCanonicalSrc(src: string): boolean {
  try {
    const plain = decodeURIComponent(new URL(src, 'http://n').pathname);
    if (/\/\/|\/$/.test(plain)) return false;
    const encoded = plain.split('/').map(encodeURIComponent).join('/');
    return src === plain || src === encodeURI(plain) || src === encoded;
  } catch {
    return false;
  }
}

/**
 * True for a root-relative path on this origin, matching the `img-src 'self'`
 * CSP. Gates the MDX <img> renderer so an off-origin src fails at render.
 */
export function isLocalSrc(src: unknown): src is string {
  return (
    typeof src === 'string' && src.startsWith('/') && !src.startsWith('//')
  );
}

/** `MEDIA_DIR` (absolute, or relative to the cwd), else ./media. */
export function mediaDir(raw = process.env.MEDIA_DIR): string {
  const dir = raw?.trim();
  return dir
    ? path.resolve(/*turbopackIgnore: true*/ dir)
    : path.join(process.cwd(), 'media');
}

/** `MEDIA_NAME_KEY`; blank leaves file names public. */
const nameKey = () => process.env.MEDIA_NAME_KEY?.trim();

/**
 * What an image is called in public, since its file name can hold a date or a
 * place. From the name and the key alone, so it outlasts restarts and moves.
 */
export function publicName(file: string): string {
  const key = nameKey();
  if (!key) return file;
  const hash = createHmac('sha256', key).update(file).digest('hex');
  return hash.slice(0, 20) + path.extname(file).toLowerCase();
}

function namesIn(folder: string): string[] {
  try {
    return fs.readdirSync(/*turbopackIgnore: true*/ folder);
  } catch {
    return [];
  }
}

/**
 * The address to publish for one typed by hand, which names an image by its file.
 * Any other address comes back as it is.
 */
export function publicSrc(src: string): string {
  const dir = mediaDir();
  const full = nameKey() ? containedPath(src, dir) : null;
  if (full === null || full === dir) return src;
  if (!fs.existsSync(/*turbopackIgnore: true*/ full)) return src;
  const folder = src.slice(0, src.lastIndexOf('/') + 1);
  return folder + publicName(path.basename(full));
}

/**
 * Filesystem path backing a published `/media/...` URL, or null if it resolves
 * outside `dir` or is not a plain path. With a key, an image is found by its
 * public name only; its file name leads to a path where nothing is.
 */
export function mediaFilePath(
  src: unknown,
  dir: string = mediaDir(),
): string | null {
  const full = containedPath(src, dir);
  if (!nameKey() || full === null || full === dir) return full;
  const folder = path.dirname(full);
  const name = path.basename(full);
  const file = namesIn(folder).find((entry) => publicName(entry) === name);
  return path.join(folder, file ?? publicName(name));
}

/**
 * `src` as a path under `dir`, or null: `#`, `?` and `%` in a file name must be
 * encoded. SITE_AVATAR_URL and the route's `[...path]` both arrive from outside, so
 * the containment check is a real boundary.
 */
function containedPath(src: unknown, dir: string): string | null {
  if (!isLocalSrc(src)) return null;
  if (!/^\/media(?:\/[^?#]*)?$/.test(src)) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(src.slice('/media'.length));
  } catch {
    return null;
  }
  const full = path.resolve(dir, `.${rel}`);
  return full === dir || full.startsWith(dir + path.sep) ? full : null;
}

// What opening an address with no file behind it gives.
const NO_FILE = new Set([
  'ENOENT',
  'ENOTDIR',
  'ENAMETOOLONG',
  'ERR_INVALID_ARG_VALUE',
]);

/** False for a disk or permission failure, which says nothing about the file. */
export function isNoFile(error: unknown): boolean {
  return NO_FILE.has((error as NodeJS.ErrnoException).code ?? '');
}

/** True when a `/media` address has no file. */
export async function isMissing(src: string): Promise<boolean> {
  const file = mediaFilePath(src);
  if (file === null) return false;
  try {
    await fs.promises.access(file);
    return false;
  } catch (error) {
    return isNoFile(error);
  }
}
