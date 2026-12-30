import { createHash, randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { gunzip } from 'zlib';
import sharp from 'sharp';
import type { Sharp } from 'sharp';
import { cleanSvg } from './svg.ts';

/**
 * Rebuilds a photo from pixels alone, which is what drops EXIF; lib/svg.ts cleans
 * SVG. `media/` is outside `public/`, so its files reach a visitor only this way.
 */

// Largest `images.deviceSizes` entry in next.config.ts.
export const MAX_EDGE = 3840;

export interface Sanitized {
  body: Buffer;
  contentType: string;
  /** `fileVersion` of the file as it was read. */
  version: string;
}

const CLEAR_PIXEL = {
  create: { width: 1, height: 1, channels: 4, background: 'transparent' },
} as const;

/** Formats re-encoded as themselves; anything else decodable becomes JPEG. */
const ENCODERS: Record<
  string,
  { contentType: string; encode: (t: Sharp) => Sharp }
> = {
  png: { contentType: 'image/png', encode: (t) => t.png() },
  webp: { contentType: 'image/webp', encode: (t) => t.webp({ quality: 90 }) },
  gif: { contentType: 'image/gif', encode: (t) => t.gif() },
};

// No mozjpeg: 5x the CPU, and the optimizer re-encodes this output anyway.
const JPEG = {
  contentType: 'image/jpeg',
  encode: (t: Sharp) => t.jpeg({ quality: 90 }),
};

/** Runs at most `n` wrapped calls at once; the rest wait in arrival order. */
export function limiter(n: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (active < n) active++;
    else await new Promise<void>((resolve) => queue.push(resolve));
    try {
      return await run();
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}

// One decode at a time keeps a gallery's first view under compose's 512 MB.
const slot = limiter(1);
// Process-wide, so the optimizer's encodes are single-threaded too.
sharp.concurrency(1);

/**
 * Keeps only the pixels, as sRGB. Rotates first: orientation lives in the EXIF
 * being dropped, so portraits would serve sideways without it. Throws on what
 * sharp can't decode; only an SVG that cannot be cleaned falls back to its bytes.
 */
export function sanitize(file: string): Promise<Sanitized> {
  return slot(() => rebuild(file));
}

/** False when any part of the image is visibly transparent. */
export function isOpaque(file: string): Promise<boolean> {
  // A 256 px copy: about a seventh of the time and a third of the memory.
  return slot(async () => {
    const small = await sharp(file, { animated: true })
      .resize(256, 256, { fit: 'inside' })
      .png()
      .toBuffer();
    return (await sharp(small).stats()).isOpaque;
  });
}

// Its own volume in compose, so stored copies outlive restarts and deploys.
const CACHE_DIR = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  '.next/cache/media',
);

// Bump when rebuild() output changes, so stored copies and ETags turn over.
const PIPELINE = 6;

/**
 * Names the ETag and stored copy. Hashed to keep the file's times private.
 * `ctimeMs` moves even when a copy keeps the old size and `mtimeMs`.
 */
export function fileVersion({ size, mtimeMs, ctimeMs }: fs.Stats): string {
  return createHash('sha256')
    .update(`${PIPELINE}-${size}-${mtimeMs}-${ctimeMs}`)
    .digest('base64url');
}

/** Where the stored copies of a file are, and which one is of this version. */
async function storedCopies(file: string, stat: fs.Stats, cacheDir: string) {
  // A runtime folder, not a build input: the ignores keep it out of the trace.
  const dir = path.join(
    /*turbopackIgnore: true*/ cacheDir,
    createHash('sha256').update(file).digest('hex'),
  );
  const version = fileVersion(stat);
  const names = await fs.promises.readdir(dir).catch((): string[] => []);
  const hit = names.find((name) => name.startsWith(`${version}.`));
  return { dir, version, names, hit };
}

/** Throws on a photo that cannot be served. One with a stored copy can be. */
export async function checkPhoto(
  file: string,
  cacheDir = CACHE_DIR,
): Promise<void> {
  const stat = await fs.promises.stat(file);
  const { hit } = await storedCopies(file, stat, cacheDir);
  if (!hit) await isOpaque(file);
}

/**
 * `sanitize`, stored so each version is rebuilt once and replaces the last.
 * ponytail: copies of deleted or renamed files stay until the volume is wiped.
 */
export async function sanitizeCached(
  file: string,
  stat: fs.Stats,
  cacheDir = CACHE_DIR,
): Promise<Sanitized> {
  const { dir, version, names, hit } = await storedCopies(file, stat, cacheDir);
  const at = (name: string) => path.join(/*turbopackIgnore: true*/ dir, name);
  if (hit) {
    // Null when a request for a newer version of the file has just replaced it.
    const body = await fs.promises.readFile(at(hit)).catch(() => null);
    const contentType = `image/${hit.slice(version.length + 1)}`;
    if (body) return { body, contentType, version };
  }

  const sanitized = await sanitize(file);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    // Written aside, then renamed, so a reader never sees half a file.
    const tmp = at(`.${randomUUID()}`);
    await fs.promises.writeFile(tmp, sanitized.body);
    const subtype = sanitized.contentType.slice('image/'.length);
    const stored = `${sanitized.version}.${subtype}`;
    await fs.promises.rename(tmp, at(stored));
    await Promise.all(
      names
        .filter((name) => name !== stored)
        .map((old) => fs.promises.rm(at(old), { force: true })),
    );
  } catch (error) {
    // Still served; only the next request rebuilds it again.
    console.error(
      `[media] cannot cache ${JSON.stringify(file)}: ${(error as Error).message}`,
    );
  }
  return sanitized;
}

/** Drops the `pHYs` chunk of a PNG, where sharp copies the resolution from EXIF. */
function dropResolution(png: Buffer): Buffer {
  // After the 8-byte signature, each chunk is length, type, data and checksum.
  let start = 8;
  while (start < png.length) {
    const end = start + png.readUInt32BE(start) + 12;
    if (png.toString('latin1', start + 4, start + 8) === 'pHYs') {
      return Buffer.concat([png.subarray(0, start), png.subarray(end)]);
    }
    start = end;
  }
  return png;
}

// The most a compressed SVG may unpack to.
const MAX_UNPACKED = 50_000_000;

async function rebuild(file: string): Promise<Sanitized> {
  // Both from one open file, so a replacement cannot come between them.
  const opened = await fs.promises.open(file);
  let buffer: Buffer;
  let version: string;
  try {
    version = fileVersion(await opened.stat());
    buffer = await opened.readFile();
  } finally {
    await opened.close();
  }
  // Only an SVG can be compressed as a whole, and browsers draw it unpacked.
  if (buffer[0] === 0x1f && buffer[1] === 0x8b) {
    buffer = await promisify(gunzip)(buffer, { maxOutputLength: MAX_UNPACKED });
  }
  const { format, pages, hasAlpha } = await sharp(buffer).metadata();

  if (format === 'svg') {
    let body = buffer;
    try {
      body = cleanSvg(buffer);
    } catch (error) {
      // The drawing matters more than its metadata, unlike a photo's.
      console.error(
        `[media] cannot clean ${JSON.stringify(file)}, sent as it is: ${(error as Error).message}`,
      );
    }
    return { body, contentType: 'image/svg+xml', version };
  }

  const animated = (pages ?? 1) > 1;
  const { contentType, encode } = (format && ENCODERS[format]) || JPEG;

  let transformer = sharp(buffer, { animated });
  // No EXIF orientation on multi-frame images.
  if (!animated) transformer = transformer.rotate();
  // Clears colors hidden under transparency, but only where it covers: so tiled.
  if (hasAlpha)
    transformer = transformer.composite([{ input: CLEAR_PIXEL, tile: true }]);

  const encoded = await encode(
    transformer.resize(MAX_EDGE, MAX_EDGE, {
      fit: 'inside',
      withoutEnlargement: true,
    }),
  ).toBuffer();
  const body = format === 'png' ? dropResolution(encoded) : encoded;

  return { body, contentType, version };
}
