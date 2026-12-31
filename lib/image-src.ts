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
 * True for a path on this origin, however it is spelled (`//` and `/\` are not one).
 * Gates the MDX <img> renderer so an off-origin src fails at render.
 */
export function isLocalSrc(src: unknown): src is string {
  return (
    typeof src === 'string' && src.startsWith('/') && ownUrl(src, '/') !== null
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
export const hidesNames = () => Boolean(nameKey());

/** Extensions that a public name keeps. */
const LOCAL_IMAGE_RE = /\.(jpe?g|png|webp|gif|svg)$/i;

/**
 * What an image is called in public, since its file name can hold a date or a
 * place. From the name and the key alone, so it outlasts restarts and moves.
 */
export function publicName(file: string): string {
  const key = nameKey();
  if (!key) return file;
  const hash = createHmac('sha256', key).update(file).digest('hex');
  // Any other ending may be part of the name, as in `St. Mary`.
  const ending = LOCAL_IMAGE_RE.exec(file)?.[0].toLowerCase() ?? '';
  return hash.slice(0, 20) + ending;
}

function decoded(address: string): string {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}

// lib/site.ts warns about a SITE_URL that cannot be used.
const siteHost = () =>
  URL.parse(process.env.SITE_URL?.trim() ?? '')?.host || 'localhost:3000';

/** `typed` as a link on the page at `page`; null if it leads to another site. */
export function ownUrl(typed: string, page: string): URL | null {
  const host = siteHost();
  const url = URL.parse(typed, `https://${host}${page}`);
  return url?.host === host ? url : null;
}

/** Whether text holds an address that would show the file name of an image. */
export function showsFileName(value: string): boolean {
  if (!hidesNames()) return false;
  // Only a leading // introduces a host. A path can have repeated slashes.
  const own = value.replace(
    /(?<=^|[\s,"'(:=])(?:https?:)?\/\/[^\s,"'()]+/gi,
    (address) => (ownUrl(address, '/') ? address : ''),
  );
  const plain = decoded(own);
  if (!plain.includes('media')) return false;
  // Without its first slash, only what goes on like an address: not "media/press".
  return /[/\\]media[/\\]+[^\s/\\"']|(?:^|[^\w-])media[/\\](?:.*\.\w|\S+[/\\]\S)/s.test(
    plain,
  );
}

/**
 * The address to publish for one typed on the page at `page`; '' if it would show
 * a file name and lead nowhere. Once for each: a result is not a typed address.
 */
export function publicSrc(typed: string, page = '/'): string {
  const url = ownUrl(typed, page);
  const { dir, base } = path.posix.parse(
    path.posix.resolve(decoded(url?.pathname ?? '/')),
  );
  if (!url || !`${dir}/`.startsWith('/media/')) {
    // A relative address can miss media/, as `media/a` does on a post.
    const missed = hidesNames() && `${dir}/`.includes('/media/');
    return missed || showsFileName(typed) ? '' : typed;
  }
  const address = `${dir}/${publicName(base)}`;
  // With a dot, the rest of a file name typed with a bare `#`, or a part of an SVG.
  const ending = /\.svg$/i.test(base) ? LOCAL_IMAGE_RE : /\.[a-z]/i;
  return (
    address.split('/').map(encodeURIComponent).join('/') +
    (nameKey() && ending.test(url.hash) ? '' : url.hash)
  );
}

/** Text of a body. A bare address is a link that shows the address, so it is published. */
export function publicText(text: string): string {
  if (!nameKey() || !/^(?:https?:|www\.)\S+$/i.test(text)) return text;
  // As Markdown links it.
  const typed = text.replace(/^www/i, 'http://$&');
  const shown = publicSrc(typed);
  return shown === typed ? text : shown;
}

interface Folder {
  /** Changes with the key and with the folder's entries. */
  state: string;
  /** File names by public name. */
  files: Map<string, string>;
}

const folders = new Map<string, Folder>();
const FOLDERS_MAX = 500;

/** The files of a folder by public name. Throws if it cannot be listed. */
function filesIn(folder: string): Map<string, string> {
  const stat = fs.statSync(/*turbopackIgnore: true*/ folder);
  const state = `${nameKey()} ${stat.mtimeMs} ${stat.ctimeMs}`;
  const known = folders.get(folder);
  if (known?.state === state) return known.files;

  const names = fs.readdirSync(/*turbopackIgnore: true*/ folder);
  const files = new Map(names.map((name) => [publicName(name), name]));
  folders.delete(folder);
  // A disk's clock can tick every 2 s, so another change could look the same.
  if (Date.now() - stat.ctimeMs > 2000) {
    if (folders.size >= FOLDERS_MAX) {
      const oldest = folders.keys().next().value;
      if (oldest !== undefined) folders.delete(oldest);
    }
    folders.set(folder, { state, files });
  }
  return files;
}

/**
 * Filesystem path backing a published `/media/...` address, or null if there is
 * none. With a key, an image is found by its public name only, and this throws
 * if its folder cannot be read.
 */
export function mediaFilePath(
  src: unknown,
  dir: string = mediaDir(),
): string | null {
  const full = containedPath(src, dir);
  if (!nameKey() || full === null || full === dir) return full;
  const folder = path.dirname(full);
  const file = filesIn(folder).get(path.basename(full));
  return file === undefined ? null : path.join(folder, file);
}

/** Whether a published address has a file that can be read now. */
export function hasFile(src: string): boolean {
  try {
    const file = mediaFilePath(src);
    return (
      file !== null && fs.statSync(/*turbopackIgnore: true*/ file).isFile()
    );
  } catch {
    return false;
  }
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

/** True for a failure to read, rather than of what was read. */
export function isDiskError(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).syscall !== undefined;
}

/** True when a `/media/` address has no file, and not when the disk failed. */
export async function isMissing(src: string): Promise<boolean> {
  if (!src.startsWith('/media/')) return false;
  try {
    const file = mediaFilePath(src);
    return file === null || !(await fs.promises.stat(file)).isFile();
  } catch (error) {
    return isNoFile(error);
  }
}
