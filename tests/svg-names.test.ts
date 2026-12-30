import './load-tsx.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { gzipSync } from 'node:zlib';
import { createElement, type ElementType } from 'react';
import { prerender } from 'react-dom/static';
import sharp from 'sharp';

/** The optimizer refuses an SVG, so no page may send one there. */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'svg-names-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
delete process.env.MEDIA_NAME_KEY;
process.env.CONTENT_DIR = path.join(root, 'content');
process.env.MEDIA_DIR = path.join(root, 'media');

function write(name: string, body: string | Buffer) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600"/></svg>';
const photo = await sharp({
  create: { width: 900, height: 600, channels: 3, background: '#c33' },
})
  .jpeg()
  .toBuffer();

/** Each name, and whether it holds an SVG. */
const FILES: Record<string, boolean> = {
  'plain.svg': true,
  'LOGO.SVG': true,
  'saved-as.jpg': true,
  'packed.svgz': true,
  'photo.jpg': false,
  'oak #1.jpg': false,
};
for (const [name, isSvg] of Object.entries(FILES)) {
  const drawing = name.endsWith('z') ? gzipSync(svg) : svg;
  write(`media/images/${name}`, isSvg ? drawing : photo);
}
// A gallery goes by extension, so this is how an SVG gets in one.
write('media/portfolio/photography/g/saved-as.jpg', svg);
write('media/portfolio/photography/g/photo.jpg', photo);

async function html(page: string, params: object): Promise<string> {
  const { default: Component } = (await import(`../app/${page}.tsx`)) as {
    default: ElementType;
  };
  const props = {
    params: Promise.resolve(params),
    searchParams: Promise.resolve({}),
  };
  const { prelude } = await prerender(createElement(Component, props));
  return new Response(prelude).text();
}

const META = "title: 'T'\ndescription: 'd'\ndate: '2026-01-01'\n";
const optimized = (address: string) =>
  `/_next/image?url=${encodeURIComponent(address)}&amp;`;

for (const [name, isSvg] of Object.entries(FILES)) {
  const address = `/media/images/${encodeURIComponent(name)}`;
  // As the guide has it: `%23` for `#`, and the rest typed as it is.
  const typed = `/media/images/${name.replace('#', '%23')}`;

  void test(`${name} is drawn on every page`, async () => {
    const cover = `<CoverImage src="${typed}" alt="" sizes="1px" />`;
    const body = `![a](<${typed}>)\n\n<Figure src="${typed}" alt="b" />\n\n${cover}\n`;
    write('content/blog/p.mdx', `---\n${META}image: '${typed}'\n---\n${body}`);
    for (const section of ['open-source', 'photography']) {
      write(
        `content/portfolio/${section}/p.mdx`,
        `---\n${META}coverImage: '${typed}'\n---\n${body}`,
      );
    }
    const item = { section: 'open-source', slug: 'p' };
    for (const [page, params] of [
      ['blog/page', {}],
      ['blog/[slug]/page', item],
      ['portfolio/page', {}],
      ['portfolio/[section]/page', item],
      ['portfolio/[section]/page', { section: 'photography' }],
      ['portfolio/[section]/[slug]/page', item],
    ] as const) {
      const out = await html(page, params);
      assert.ok(out.includes(isSvg ? `src="${address}"` : optimized(address)));
      assert.equal(out.includes(optimized(address)), !isSvg, page);
      // The lightbox builds its own addresses from these.
      for (const [link] of out.matchAll(/<a [^>]*data-lightbox[^>]*>/g)) {
        assert.equal(link.includes('data-unoptimized'), isSvg, page);
      }
    }
  });
}

void test('an SVG in a gallery is drawn, and its photos are still optimized', async () => {
  write('content/portfolio/photography/g.mdx', `---\n${META}---\n`);
  const out = await html('portfolio/[section]/[slug]/page', {
    section: 'photography',
    slug: 'g',
  });
  const at = (name: string) => `/media/portfolio/photography/g/${name}`;
  assert.ok(out.includes(`src="${at('saved-as.jpg')}"`));
  assert.ok(!out.includes(encodeURIComponent(at('saved-as.jpg'))));
  assert.ok(out.includes(optimized(at('photo.jpg'))));
});

void test('the lightbox shows an SVG as it is, and a photo in several sizes', async () => {
  const { toSlide } = await import('../lib/lightbox.ts');
  const { localImageDimensions } = await import('../lib/image.ts');
  for (const [name, isSvg] of Object.entries(FILES)) {
    const src = `/media/images/${encodeURIComponent(name)}`;
    const size = await localImageDimensions(src);
    assert.ok(size, name);
    const slide = toSlide({ src, alt: '', ...size });
    assert.equal(slide.src === src, isSvg, name);
    assert.equal(slide.srcSet === undefined, isSvg, name);
  }
});

void test('an SVG that sharp cannot draw is still shown', async () => {
  let shapes = '<g id="a0"/>';
  for (let i = 1; i <= 5; i++) {
    shapes += `<g id="a${i}">${`<use href="#a${i - 1}"/>`.repeat(14)}</g>`;
  }
  const file = path.join(root, 'media/images/many.svg');
  write(
    'media/images/many.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><defs>${shapes}</defs><use href="#a5"/></svg>`,
  );
  await assert.rejects(sharp(file).png().toBuffer());
  const { coverFit, loadableCover } = await import('../lib/image.ts');
  const { sanitizeCached } = await import('../lib/media.ts');
  const src = '/media/images/many.svg';
  assert.equal(await loadableCover(src), src);
  assert.equal((await coverFit(src))?.backdrop, 'panel');
  const cache = path.join(root, 'cache');
  const { contentType } = await sanitizeCached(file, fs.statSync(file), cache);
  assert.equal(contentType, 'image/svg+xml');
});
