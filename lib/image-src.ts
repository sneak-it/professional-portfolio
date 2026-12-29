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

/**
 * Filesystem path backing a `/media/...` URL, or null if it resolves outside
 * `dir` or is not a plain path: `#`, `?` and `%` in a file name must be encoded.
 * SITE_AVATAR_URL and the route's `[...path]` both arrive from outside, so the
 * containment check is a real boundary.
 */
export function mediaFilePath(
  src: unknown,
  dir: string = mediaDir(),
): string | null {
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
