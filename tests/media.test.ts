import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { createHash, randomFillSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { imageConfigDefault } from 'next/dist/shared/lib/image-config.js';
import sharp from 'sharp';
import { photoDimensions } from '../lib/image.ts';
import {
  checkPhoto,
  fileVersion,
  limiter,
  MAX_BYTES,
  sanitize,
  sanitizeCached,
} from '../lib/media.ts';
import { cleanSvg } from '../lib/svg.ts';
import { replaceKeepingTime } from './replace-file.ts';

/** The EXIF guarantee, asserted rather than documented. */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'media-test-'));

/** `sanitize` takes a path, so fixtures need a file. */
function scratch(name: string, body: Buffer): string {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, body);
  return file;
}

async function metadata(body: Buffer) {
  const { exif, xmp, iptc, width, height } = await sharp(body).metadata();
  return { hasMetadata: Boolean(exif || xmp || iptc), width, height };
}

void test('sanitize drops every metadata block', async () => {
  const xmp =
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><r:Description r:about="private"/></r:RDF></x:xmpmeta>';
  const image = await sharp({
    create: { width: 600, height: 400, channels: 3, background: '#c33' },
  })
    .withXmp(xmp)
    .withExifMerge({
      IFD0: { Artist: 'admin', Model: 'iPhone', Copyright: 'private' },
      IFD3: { GPSLatitudeRef: 'N', GPSLongitudeRef: 'W' },
    })
    .jpeg()
    .toBuffer();

  // sharp cannot write IPTC, so its segment goes in after the first two bytes.
  const iptc = Buffer.from(
    '\xff\xed\0\x28Photoshop 3.0\x008BIM\x04\x04\0\0\0\0\0\x0c\x1c\x02\x50\0\x07private',
    'latin1',
  );
  const original = Buffer.concat([
    image.subarray(0, 2),
    iptc,
    image.subarray(2),
  ]);

  // Guard the fixture: stripping nothing must not pass.
  const before = await sharp(original).metadata();
  assert.ok(before.exif && before.xmp && before.iptc);

  const { body, contentType } = await sanitize(scratch('exif.jpg', original));
  assert.equal(contentType, 'image/jpeg');
  assert.equal((await metadata(body)).hasMetadata, false);
});

void test('sanitize bakes in orientation instead of serving it sideways', async () => {
  // 600x400 stored, flagged for a quarter turn, so it displays 400x600.
  const original = await sharp({
    create: { width: 600, height: 400, channels: 3, background: '#39f' },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();

  const { body } = await sanitize(scratch('rotated.jpg', original));
  const after = await metadata(body);
  assert.equal(after.hasMetadata, false);
  assert.deepEqual(
    { width: after.width, height: after.height },
    { width: 400, height: 600 },
  );
});

void test('sanitize caps the long edge', async () => {
  const original = await sharp({
    create: { width: 6000, height: 4000, channels: 3, background: '#444' },
  })
    .jpeg()
    .toBuffer();

  const { body } = await sanitize(scratch('huge.jpg', original));
  assert.equal((await metadata(body)).width, 3840);
});

void test('sanitize keeps animated frames instead of flattening them', async () => {
  const frames = Buffer.concat(
    await Promise.all(
      ['#f00', '#0f0', '#00f'].map((background) =>
        sharp({ create: { width: 40, height: 40, channels: 3, background } })
          .raw()
          .toBuffer(),
      ),
    ),
  );
  const original = await sharp(frames, {
    raw: { width: 40, height: 120, channels: 3, pageHeight: 40 },
  })
    .gif({ loop: 0, delay: [100, 100, 100] })
    .toBuffer();

  const { body, contentType } = await sanitize(scratch('anim.gif', original));
  assert.equal(contentType, 'image/gif');
  const after = await sharp(body, { animated: true }).metadata();
  assert.equal(after.pages, 3);
  assert.equal(Boolean(after.exif || after.xmp || after.iptc), false);
});

void test('sanitize converts to sRGB and drops the color profile', async () => {
  const solid = (...rgb: number[]) =>
    Buffer.alloc(40 * 40 * 3, Buffer.from(rgb));
  const frames = Buffer.concat([solid(200, 60, 60), solid(60, 200, 60)]);
  const wide = () =>
    sharp(frames, {
      raw: { width: 40, height: 80, channels: 3, pageHeight: 40 },
    }).withIccProfile('p3');

  for (const [name, original] of [
    ['p3.jpg', await wide().jpeg({ quality: 100 }).toBuffer()],
    ['p3-16bit.png', await wide().toColourspace('rgb16').png().toBuffer()],
    ['p3-animated.webp', await wide().webp({ lossless: true }).toBuffer()],
  ] as const) {
    assert.ok((await sharp(original).metadata()).icc, `${name} has a profile`);
    const { body } = await sanitize(scratch(name, original));
    assert.equal(Boolean((await sharp(body).metadata()).icc), false, name);
    // Dropped without converting, red would come out near 184.
    const red = (await sharp(body).raw().toBuffer()).readUInt8(0);
    assert.ok(Math.abs(red - 200) < 6, `${name}: red is ${red}`);
  }
});

void test('sanitize clears colors hidden under transparency', async () => {
  // Large enough that clearing only one 128 px tile fails.
  const frame = (red: number, hidden: number[]) => {
    const visible = Buffer.alloc(100 * 4, Buffer.from([red, 60, 60, 255]));
    const erased = Buffer.alloc(500 * 4, Buffer.from([...hidden, 0]));
    return Buffer.alloc(600 * 400 * 4, Buffer.concat([visible, erased]));
  };
  const image = (hidden: number[]) =>
    sharp(Buffer.concat([frame(200, hidden), frame(90, hidden)]), {
      raw: { width: 600, height: 800, channels: 4, pageHeight: 400 },
    });
  const lossless = { lossless: true, exact: true };

  for (const [name, encode] of [
    ['erased.png', (hidden: number[]) => image(hidden).png()],
    ['erased.webp', (hidden: number[]) => image(hidden).webp(lossless)],
  ] as const) {
    const original = await encode([40, 200, 90]).toBuffer();
    const control = await encode([0, 0, 0]).toBuffer();
    assert.ok(!original.equals(control), `${name} hides a color`);
    const { body } = await sanitize(scratch(name, original));
    const { body: expected } = await sanitize(scratch(name, control));
    assert.ok(body.equals(expected), `${name} still hides a color`);

    // What shows still shows, and what is transparent stays so, in both frames.
    const pixels = await sharp(body, { animated: true }).raw().toBuffer();
    for (const [top, red] of [
      [0, 200],
      [400, 90],
    ] as const) {
      const at = (left: number) => {
        const start = ((top + 200) * 600 + left) * 4;
        return [...pixels.subarray(start, start + 4)];
      };
      const shown = at(50);
      assert.ok(
        [red, 60, 60, 255].every((v, i) => Math.abs(v - (shown[i] ?? 0)) < 6),
        `${name}: ${shown.join()} shows at ${top}`,
      );
      assert.equal(at(300)[3], 0, `${name}: not transparent at ${top}`);
    }
  }
});

void test('sanitize drops the resolution of a PNG', async () => {
  const sanitizedAt = async (density: number) => {
    const original = await sharp({
      create: { width: 60, height: 40, channels: 3, background: '#c33' },
    })
      .withDensity(density)
      .png()
      .toBuffer();
    assert.equal((await sharp(original).metadata()).density, density);
    return (await sanitize(scratch(`${density}.png`, original))).body;
  };
  const body = await sanitizedAt(217);
  assert.equal(body.includes('pHYs'), false);
  assert.ok(body.equals(await sanitizedAt(314)));
  // Still a whole image.
  assert.equal((await sharp(body).stats()).channels[0]?.mean, 204);
});

const drawing = (inner: string, declarations = '') =>
  Buffer.from(
    `${declarations}<svg xmlns="http://www.w3.org/2000/svg" width="9" height="6">${inner}</svg>`,
  );

void test('sanitize cleans an SVG, whatever its file is called', async () => {
  const svg = (inner: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${inner}<rect width="10" height="10"/></svg>`;
  for (const name of ['x.svg', 'x.jpg']) {
    const { body, contentType } = await sanitize(
      scratch(name, Buffer.from(svg('<!-- private -->'))),
    );
    assert.equal(contentType, 'image/svg+xml');
    assert.equal(body.toString(), svg(''));
  }
});

void test('only selectors in SVG styles trigger the drawing fallback', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const pixels = (file: Buffer) => sharp(file).ensureAlpha().raw().toBuffer();
  for (const style of [
    '',
    '<style>title&#58;empty + rect {fill:red}</style>',
  ]) {
    const input = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><metadata>private</metadata>${style}<title>${style ? 'blue' : 'status:empty'}</title><rect width="10" height="10" fill="blue"/></svg>`,
    );
    const { body } = await sanitize(scratch('style.svg', input));
    assert.ok((await pixels(input)).equals(await pixels(body)));
    if (style) assert.ok(body.equals(input));
    else assert.ok(!body.includes('private'));
  }
  assert.equal(logged.mock.callCount(), 1);
});

void test('a CSS rule in an XML entity cannot recolor the served drawing', async (t) => {
  const rule = 'title:empty + rect {fill:red}';
  const pixels = (file: Buffer) => sharp(file).ensureAlpha().raw().toBuffer();
  const logged = t.mock.method(console, 'error', () => undefined);
  for (const [value, use] of [
    [rule, '<style>&rule;</style>'],
    [`<style>${rule}</style>`, '&rule;'],
  ]) {
    const input = drawing(
      `${use}<title>blue</title><rect width="9" height="6" fill="blue"/>`,
      `<!DOCTYPE svg [<!ENTITY rule "${value}">]>`,
    );
    const before = await pixels(input);
    assert.deepEqual([...before.subarray(0, 4)], [0, 0, 255, 255]);
    const { body } = await sanitize(scratch('rule.svg', input));
    assert.ok((await pixels(body)).equals(before));
  }
  assert.equal(logged.mock.callCount(), 2);
});

void test('an SVG that cannot be cleaned is sent whole, and unpacked', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const svg = Buffer.from(
    `<!DOCTYPE svg [<?note it's?>]><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><metadata>a</metadata></svg>`,
  );
  for (const [name, file] of [
    ['odd.svg', svg],
    ['odd.svgz', gzipSync(svg)],
  ] as const) {
    const { body, contentType } = await sanitize(scratch(name, file));
    assert.equal(contentType, 'image/svg+xml');
    assert.ok(body.equals(svg), name);
  }
  const lines = logged.mock.calls.map((call) => call.arguments.join(' '));
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? '', /cannot clean .*odd\.svg", sent as it is/);
});

void test('a compressed SVG is sent unpacked and clean, up to a limit', async () => {
  const svg = (inner: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${inner}</svg>`;
  const packed = gzipSync(svg('<!-- private -->'));
  const { body } = await sanitize(scratch('packed.svg', packed));
  assert.equal(body.toString(), svg(''));

  // A small file can unpack to more than the server has memory for.
  const huge = gzipSync(svg(' '.repeat(50_000_000)));
  assert.ok(huge.length < 100_000);
  await assert.rejects(() => sanitize(scratch('huge.svg', huge)));
});

void test('sanitize fails closed rather than falling back to raw bytes', async () => {
  const notAnImage = scratch('x.bin', Buffer.from('definitely not an image'));
  await assert.rejects(() => sanitize(notAnImage));
});

void test('the size limit is the one the optimizer has', () => {
  assert.equal(MAX_BYTES, imageConfigDefault.maximumResponseBody);
});

void test('an image is refused above the size limit, once it is rebuilt', async () => {
  const svg = (length: number) => {
    const [start, end] = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">',
      '</svg>',
    ];
    return Buffer.from(
      start + ' '.repeat(length - start.length - end.length) + end,
    );
  };
  for (const size of [MAX_BYTES - 1, MAX_BYTES]) {
    const { body } = await sanitize(scratch('full.svg', svg(size)));
    assert.equal(body.length, size);
  }
  const over = scratch('full.svg', svg(MAX_BYTES + 1));
  await assert.rejects(sanitize(over), /over the limit/);

  // Pixels that cannot be compressed, so the size only shows at the end.
  const raw = { width: 3840, height: 3840, channels: 4 } as const;
  const noise = randomFillSync(Buffer.alloc(3840 * 3840 * 4));
  const png = await sharp(noise, { raw })
    .png({ compressionLevel: 0 })
    .toBuffer();
  const file = scratch('noise.png', png);
  await assert.rejects(sanitize(file), /over the limit/);
  // A page has to leave out what the route refuses.
  await assert.rejects(photoDimensions(file), /over the limit/);
});

/** Every file under `dir`, recursively, excluding dotfiles. */
function filesIn(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => path.join(e.parentPath, e.name));
}

void test('public/ holds nothing, because Next serves it verbatim', () => {
  assert.deepEqual(
    fs.readdirSync('public'),
    ['.gitkeep'],
    'public/ is served without stripping. Move images to media/.',
  );
});

const IMAGE_NAME = /\.(jpe?g|png|webp|gif|svgz?|avif|hei[cf]|tiff?)$/i;

/**
 * Whether an image holds metadata. Throws on one that cannot be inspected. A photo
 * inside an SVG is its author's to clean, as the site sends it unchanged.
 */
async function holdsMetadata(name: string, file: Buffer): Promise<boolean> {
  let bytes = file;
  let meta;
  try {
    if (file[0] === 0x1f && file[1] === 0x8b) {
      bytes = gunzipSync(file, { maxOutputLength: MAX_BYTES });
    }
    meta = await sharp(bytes).metadata();
  } catch (error) {
    if (IMAGE_NAME.test(name)) throw error;
    return false; // a placeholder, such as .gitkeep
  }
  if (meta.format !== 'svg') return Boolean(meta.exif || meta.xmp || meta.iptc);

  return !cleanSvg(bytes).equals(bytes);
}

void test('metadata is found in every kind of image that could be committed', async () => {
  const marked = await jpeg(9, 6);
  const plain = await sharp(marked).toBuffer();
  const photo = marked.toString('base64');
  const holding = drawing(`<image href="data:image/jpeg;base64,${photo}"/>`);
  const noted = drawing('<metadata>private</metadata>');

  for (const [name, file, expected] of [
    ['plain.jpg', plain, false],
    ['marked.jpg', marked, true],
    ['marked', marked, true],
    ['plain.svg', drawing('<g/>'), false],
    ['noted.svg', noted, true],
    ['noted.svgz', gzipSync(noted), true],
    ['noted.jpg', noted, true],
    ['photo.svg', holding, false],
    ['.gitkeep', Buffer.alloc(0), false],
    ['README.md', Buffer.from('Images go here.'), false],
  ] as const) {
    assert.equal(await holdsMetadata(name, file), expected, name);
  }
  for (const [name, file] of [
    ['empty.png', Buffer.alloc(0)],
    ['text.JPG', Buffer.from('not a photo')],
    ['cut.svgz', gzipSync(noted).subarray(0, 40)],
    ['odd.svg', Buffer.from(`<!DOCTYPE svg [<?note it's?>]>${String(noted)}`)],
  ] as const) {
    await assert.rejects(holdsMetadata(name, file), name);
  }
});

async function checkStagedImage(file: string, staged: Buffer) {
  const marked = await holdsMetadata(file, staged).catch((cause: unknown) => {
    throw new Error(`Cannot inspect staged image ${file}`, { cause });
  });
  assert.equal(
    marked,
    false,
    `${file} carries metadata and is committed. Stripping on the way out does not help: git keeps the original forever.`,
  );
}

void test('an error on a staged file names it', async () => {
  await assert.rejects(
    checkStagedImage('media/broken.svg', Buffer.from('not an image')),
    /media\/broken\.svg/,
  );
});

void test('no committed image carries metadata into git history', async (t) => {
  let tracked: string[];
  try {
    tracked = execFileSync('git', ['ls-files', '-z', 'media'], {
      encoding: 'utf8',
    })
      .split('\0')
      .filter(Boolean);
  } catch {
    t.skip('not a git checkout');
    return;
  }

  for (const file of tracked) {
    // As staged, which is what a commit takes, not as it is on disk.
    const staged = execFileSync('git', ['show', `:./${file}`], {
      maxBuffer: Infinity,
    });
    await checkStagedImage(file, staged);
  }
});

void test('limiter runs at most n calls at once, in arrival order', async () => {
  const slot = limiter(2);
  let running = 0;
  let peak = 0;
  const order: number[] = [];
  await Promise.all(
    [0, 1, 2, 3, 4].map((i) =>
      slot(async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 10));
        order.push(i);
        running--;
      }),
    ),
  );
  assert.equal(peak, 2);
  assert.deepEqual(order, [0, 1, 2, 3, 4]);
});

void test('limiter frees the slot when a call throws', async () => {
  const slot = limiter(1);
  await assert.rejects(slot(() => Promise.reject(new Error('boom'))));
  assert.equal(await slot(() => Promise.resolve('next')), 'next');
});

/** Carries EXIF, so a stripped copy is distinguishable from the original. */
function jpeg(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: '#c33' } })
    .withExifMerge({ IFD0: { Artist: 'admin' } })
    .jpeg()
    .toBuffer();
}

void test('sanitizeCached serves the stored copy while the file is unchanged', async () => {
  const cacheDir = path.join(tmp, 'cache-hit');
  const file = scratch('hit.jpg', await jpeg(60, 40));

  await sanitizeCached(file, fs.statSync(file), cacheDir);
  const [stored, ...others] = filesIn(cacheDir);
  assert.ok(stored);
  assert.equal(others.length, 0);
  assert.equal((await metadata(fs.readFileSync(stored))).hasMetadata, false);

  // A marker in place of the stored copy shows the second call read it.
  fs.writeFileSync(stored, 'stored copy');
  const again = await sanitizeCached(file, fs.statSync(file), cacheDir);
  assert.equal(again.body.toString(), 'stored copy');
  assert.equal(again.contentType, 'image/jpeg');
});

void test('sanitizeCached rebuilds a changed file and drops the old copy', async () => {
  const cacheDir = path.join(tmp, 'cache-change');
  const file = scratch('change.jpg', await jpeg(60, 40));
  const before = fs.statSync(file);
  await sanitizeCached(file, before, cacheDir);

  fs.writeFileSync(file, await jpeg(30, 20));
  const { body } = await sanitizeCached(file, fs.statSync(file), cacheDir);

  assert.equal((await metadata(body)).width, 30);
  const stored = filesIn(cacheDir);
  assert.equal(stored.length, 1);

  // A request that began before the change keeps the new copy in place.
  await sanitizeCached(file, before, cacheDir);
  assert.deepEqual(filesIn(cacheDir), stored);
});

void test('a file replaced under its old time and size counts as changed', async () => {
  const cacheDir = path.join(tmp, 'cache-same-time');
  const svg = (width: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"/>`;
  const file = scratch('same.svg', Buffer.from(svg(10)));
  // A whole second, so that putting the time back is exact.
  fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
  const before = fs.statSync(file);
  await sanitizeCached(file, before, cacheDir);
  assert.equal((await photoDimensions(file)).width, 10);

  replaceKeepingTime(file, svg(20));
  const after = fs.statSync(file);
  assert.deepEqual([after.mtimeMs, after.size], [before.mtimeMs, before.size]);

  const { body } = await sanitizeCached(file, after, cacheDir);
  assert.equal(body.toString(), svg(20));
  assert.equal((await photoDimensions(file)).width, 20);
  assert.equal(filesIn(cacheDir).length, 1);
});

void test('sanitizeCached rebuilds a stored copy it cannot read', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const cacheDir = path.join(tmp, 'cache-unreadable');
  const file = scratch('unreadable.jpg', await jpeg(60, 40));
  await sanitizeCached(file, fs.statSync(file), cacheDir);
  const [stored = ''] = filesIn(cacheDir);
  fs.rmSync(stored);
  fs.mkdirSync(stored);

  const { body } = await sanitizeCached(file, fs.statSync(file), cacheDir);
  assert.deepEqual(await metadata(body), {
    hasMetadata: false,
    width: 60,
    height: 40,
  });
});

void test('a stored copy that is empty or over the limit is rebuilt', async () => {
  const cacheDir = path.join(tmp, 'cache-empty');
  const file = scratch('emptied.jpg', await jpeg(60, 40));
  const load = () => sanitizeCached(file, fs.statSync(file), cacheDir);
  const { body: good } = await load();
  const [stored = ''] = filesIn(cacheDir);

  for (const [size, sent] of [
    [0, good.length],
    [MAX_BYTES - 1, MAX_BYTES - 1],
    [MAX_BYTES, MAX_BYTES],
    [MAX_BYTES + 1, good.length],
  ] as const) {
    fs.truncateSync(stored, size);
    assert.equal((await load()).body.length, sent, `${size} bytes`);
    assert.equal(fs.statSync(stored).size, sent);
    fs.writeFileSync(stored, good);
  }
});

void test('pages and routes, each with a copy of the module, share what is damaged', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const second = '../lib/media.ts?second';
  const copy = (await import(second)) as {
    sanitizeCached: typeof sanitizeCached;
  };
  assert.notEqual(copy.sanitizeCached, sanitizeCached);
  const cacheDir = path.join(tmp, 'cache-shared');
  const file = scratch('text.jpg', Buffer.from('not a photo'));
  const stat = fs.statSync(file);
  await assert.rejects(checkPhoto(file, false, cacheDir));
  await assert.rejects(copy.sanitizeCached(file, stat, cacheDir));
  assert.equal(logged.mock.callCount(), 1);
});

void test('sanitizeCached still serves stripped bytes when the cache is unwritable', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  // Nothing can be created under a regular file.
  const cacheDir = path.join(scratch('not-a-dir', Buffer.alloc(0)), 'cache');
  const original = await jpeg(60, 40);
  assert.equal((await metadata(original)).hasMetadata, true);
  const file = scratch('unwritable.jpg', original);

  const { body } = await sanitizeCached(file, fs.statSync(file), cacheDir);
  assert.equal((await metadata(body)).hasMetadata, false);
  assert.equal(logged.mock.callCount(), 1);
  assert.match(
    logged.mock.calls[0]?.arguments.join(' ') ?? '',
    /unwritable\.jpg": ENOTDIR/,
  );
});

void test('checkPhoto refuses a photo damaged past its header, unless a copy is stored', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const cacheDir = path.join(tmp, 'cache-check');
  // Two frames of 60x60 that do not compress away.
  const busy = Buffer.alloc(60 * 120 * 3).map((_, i) => (i * i) % 251);
  const frames = sharp(busy, {
    raw: { width: 60, height: 120, channels: 3, pageHeight: 60 },
  });
  const jpg = await frames.clone().jpeg().toBuffer();
  const gif = await frames.clone().gif().toBuffer();
  await checkPhoto(scratch('whole.jpg', jpg), false, cacheDir);
  await checkPhoto(scratch('whole.gif', gif), false, cacheDir);
  await checkPhoto(scratch('whole.jpg', jpg), true, cacheDir);
  assert.deepEqual(filesIn(cacheDir), [], 'a check stores nothing');

  for (const [name, bytes] of [
    ['cut.jpg', jpg.subarray(0, jpg.length >> 1)],
    // Only the second frame.
    ['late.gif', gif.fill(0x5a, gif.length - 400, gif.length - 200)],
  ] as const) {
    const file = scratch(name, bytes);
    assert.equal((await sharp(file).metadata()).width, 60, name);
    await assert.rejects(sanitize(file), name);
    await assert.rejects(checkPhoto(file, false, cacheDir), name);

    const dir = createHash('sha256').update(file).digest('hex');
    fs.mkdirSync(path.join(cacheDir, dir), { recursive: true });
    const copy = path.join(
      cacheDir,
      dir,
      `${fileVersion(fs.statSync(file))}.jpeg`,
    );
    fs.writeFileSync(copy, '');
    await assert.rejects(checkPhoto(file, false, cacheDir), name);
    fs.writeFileSync(copy, 'stored copy');
    await checkPhoto(file, false, cacheDir);
  }
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
