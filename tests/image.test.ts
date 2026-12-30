import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { coverFit, coverSizes, photoDimensions } from '../lib/image.ts';
import { isLocalSrc, mediaDir, mediaFilePath } from '../lib/image-src.ts';
import { sanitize } from '../lib/media.ts';

// Passing undefined reads the variable, which a developer may have set.
delete process.env.MEDIA_DIR;
delete process.env.MEDIA_NAME_KEY;

void test('isLocalSrc accepts only same-origin paths', () => {
  for (const src of [
    '/a.png',
    '/media/images/blog/x.webp',
    '/media/portfolio/p/1.jpg',
    '/',
  ]) {
    assert.equal(isLocalSrc(src), true, src);
  }
  for (const src of [
    'https://evil.example/x.png',
    'http://evil.example/x.png',
    '//evil.example/x.png', // protocol-relative
    // Browsers read these as the line above.
    '/\\evil.example/x.png',
    '/\t/evil.example/x.png',
    '/\n\\evil.example/x.png',
    '//',
    'data:image/svg+xml;base64,PHN2Zy8+',
    'javascript:alert(1)',
    'media/images/x.png', // relative, resolves off the current route
    '',
    undefined,
    null,
    42,
  ]) {
    assert.equal(isLocalSrc(src), false, String(src));
  }
});

void test('mediaFilePath keeps env- and URL-supplied paths inside media/', () => {
  const dir = '/srv/app/media';
  assert.equal(
    mediaFilePath('/media/images/a.png', dir),
    '/srv/app/media/images/a.png',
  );
  assert.equal(mediaFilePath('/media', dir), '/srv/app/media');

  // Anything resolving outside media/ resolves to nothing, including the
  // sibling directory Next *does* serve verbatim.
  assert.equal(mediaFilePath('/public/images/a.png', dir), null);
  assert.equal(mediaFilePath('/images/a.png', dir), null);
  assert.equal(mediaFilePath('/media/../public/a.png', dir), null);
  assert.equal(mediaFilePath('/media/../../etc/passwd', dir), null);
  assert.equal(mediaFilePath('/media/../media-x/a.png', dir), null);
  assert.equal(mediaFilePath('/mediax/a.png', dir), null);
  assert.equal(mediaFilePath('/../../etc/passwd', dir), null);
  assert.equal(mediaFilePath('//evil.example/x.png', dir), null);
  assert.equal(mediaFilePath('https://evil.example/x.png', dir), null);
  assert.equal(mediaFilePath('media/images/a.png', dir), null);
  assert.equal(mediaFilePath(undefined, dir), null);
});

void test('mediaDir defaults to ./media and resolves MEDIA_DIR', () => {
  assert.equal(mediaDir(undefined), path.resolve('media'));
  assert.equal(mediaDir('   '), path.resolve('media'));
  assert.equal(mediaDir(' /srv/media '), '/srv/media');
  assert.equal(mediaDir('../private'), path.resolve('../private'));
});

void test('a replaced image is measured again, whatever sharp remembers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'measure-'));
  const file = path.join(dir, 'a.webp');
  const write = async (width: number, time: number) => {
    await sharp({
      create: { width, height: 40, channels: 3, background: '#c33' },
    })
      .webp()
      .toFile(file);
    fs.utimesSync(file, time, time);
    // On by default, and again whenever another copy of sharp loads.
    sharp.cache(true);
  };
  try {
    await write(60, 1);
    assert.equal((await photoDimensions(file)).width, 60);
    await write(90, 2);
    assert.equal((await photoDimensions(file)).width, 90);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

void test('photoDimensions reports the served size: turned, long edge capped', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-test-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const write = async (
    name: string,
    width: number,
    height: number,
    orientation?: number,
  ) => {
    const file = path.join(dir, name);
    let img = sharp({
      create: { width, height, channels: 3, background: '#c33' },
    });
    if (orientation) img = img.withMetadata({ orientation });
    await img.jpeg().toFile(file);
    return file;
  };
  assert.deepEqual(await photoDimensions(await write('big.jpg', 5000, 2000)), {
    width: 3840,
    height: 1536,
  });
  assert.deepEqual(
    await photoDimensions(await write('turned.jpg', 5000, 2000, 6)),
    { width: 1536, height: 3840 },
  );
  assert.deepEqual(await photoDimensions(await write('small.jpg', 600, 400)), {
    width: 600,
    height: 400,
  });
});

void test('an image of several frames is measured as it is sent', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frames-test-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // Two different frames of 60x40, marked as lying on their side.
  const pixels = Buffer.alloc(60 * 80 * 3).map((_, i) => (i * i) % 251);
  const frames = sharp(pixels, {
    raw: { width: 60, height: 80, channels: 3, pageHeight: 40 },
  }).withMetadata({ orientation: 6 });
  for (const [name, image, width, height, pages] of [
    // Its frames stay, and cannot be turned.
    ['moving.webp', frames.clone().webp(), 60, 40, 2],
    ['moving.gif', frames.clone().gif(), 60, 40, 2],
    // Pages of a document: the first is sent, as a JPEG.
    ['pages.tiff', frames.clone().tiff(), 40, 60, undefined],
  ] as const) {
    const file = path.join(dir, name);
    await image.toFile(file);
    assert.equal((await sharp(file).metadata()).pages, 2, name);
    const sent = await sharp((await sanitize(file)).body).metadata();
    assert.deepEqual(
      [sent.width, sent.height, sent.pages],
      [width, height, pages],
      name,
    );
    assert.deepEqual(await photoDimensions(file), { width, height }, name);
  }
});

void test('coverSizes widens each slot by how far the photo overflows its box', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cover-test-'));
  t.after(() => {
    delete process.env.MEDIA_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.MEDIA_DIR = dir;
  const write = (name: string, width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: '#c33' } })
      .jpeg()
      .toFile(path.join(dir, name));
  await write('wide.jpg', 1600, 900);
  await write('tall.jpg', 900, 1600);
  const sizes = '(max-width: 48rem) 100vw, 24rem';

  // 16:9 in a 4:5 box: drawn at 2.23 box widths.
  assert.equal(
    await coverSizes('/media/wide.jpg', sizes, 4 / 5),
    '(max-width: 48rem) calc(100vw * 2.23), calc(24rem * 2.23)',
  );
  // Narrower than the box: it fills the width, so the slot already fits.
  assert.equal(await coverSizes('/media/tall.jpg', sizes, 1), sizes);
  // Unmeasurable sources keep the box width.
  assert.equal(await coverSizes('/media/missing.jpg', sizes, 1), sizes);
  assert.equal(await coverSizes(null, sizes, 1), sizes);
});

void test('coverFit fills ordinary covers and fits the rest', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fit-test-'));
  t.after(() => {
    delete process.env.MEDIA_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.MEDIA_DIR = dir;
  const write = (name: string, width: number, height: number, alpha = 1) =>
    sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: 200, g: 50, b: 50, alpha },
      },
    }).toFile(path.join(dir, name));
  await write('photo.jpg', 1600, 1200);
  await write('wide.jpg', 1600, 900);
  await write('screenshot.png', 1000, 1030);
  await write('logo.png', 1000, 153, 0);
  await write('small.jpg', 170, 128);
  await sharp({
    create: { width: 2000, height: 1500, channels: 4, background: '#c33' },
  })
    .composite([
      {
        input: {
          create: {
            width: 2000,
            height: 100,
            channels: 4,
            background: '#000',
          },
        },
        top: 0,
        left: 0,
        blend: 'dest-out',
      },
    ])
    .png()
    .toFile(path.join(dir, 'strip.png'));
  fs.writeFileSync(
    path.join(dir, 'logo.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="30" viewBox="0 0 100 30"><rect x="10" y="5" width="80" height="20" fill="#333"/></svg>',
  );

  assert.equal(await coverFit('/media/photo.jpg', 4 / 3), null);
  assert.equal(await coverFit('/media/photo.jpg'), null);
  // 16:9 in 4:3 crops exactly a quarter.
  assert.equal(await coverFit('/media/wide.jpg', 4 / 3), null);
  // screenshot: an alpha channel with nothing transparent in it.
  assert.deepEqual(await coverFit('/media/screenshot.png', 4 / 3), {
    backdrop: 'blur',
    maxWidth: 1000,
    maxHeight: 1030,
  });
  assert.equal(await coverFit('/media/screenshot.png', 4 / 3, 0.5), null);
  // unknown box
  assert.equal(await coverFit('/media/screenshot.png', Infinity), null);
  assert.deepEqual(await coverFit('/media/logo.png', 4 / 3), {
    backdrop: 'panel',
    maxWidth: 1000,
    maxHeight: 153,
  });
  // strip: survives the downscale before the check.
  assert.equal((await coverFit('/media/strip.png', 4 / 3))?.backdrop, 'panel');
  const small = { backdrop: 'blur', maxWidth: 170, maxHeight: 128 };
  assert.deepEqual(await coverFit('/media/small.jpg', 4 / 3), small);
  assert.deepEqual(await coverFit('/media/small.jpg'), small);
  // svg: no pixel cap on a vector.
  assert.deepEqual(await coverFit('/media/logo.svg', 4 / 3), {
    backdrop: 'panel',
  });

  // replaced: same name, new mtime, opaque now.
  const logo = path.join(dir, 'logo.png');
  await write('logo.png', 1600, 1200);
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(logo, later, later);
  assert.equal(await coverFit('/media/logo.png', 4 / 3), null);

  assert.equal(await coverFit('/media/missing.png', 4 / 3), null);
  assert.equal(await coverFit(null, 4 / 3), null);
  assert.equal(await coverFit('https://example.com/a.png', 4 / 3), null);
});
