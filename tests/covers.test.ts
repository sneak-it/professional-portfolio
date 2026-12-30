import './load-tsx.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement, type ElementType } from 'react';
import { prerender } from 'react-dom/static';
import sharp from 'sharp';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'covers-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
delete process.env.MEDIA_NAME_KEY;
process.env.CONTENT_DIR = path.join(root, 'content');
process.env.MEDIA_DIR = path.join(root, 'media');
process.env.BLOG_POSTS_PER_PAGE = '50';

const { loadableCover } = await import('../lib/image.ts');

const photo = await sharp({
  create: {
    width: 900,
    height: 600,
    channels: 3,
    background: '#888',
    noise: { type: 'gaussian', mean: 128, sigma: 30 },
  },
})
  .jpeg()
  .toBuffer();

function write(name: string, body: string | Buffer) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

const BROKEN: Record<string, Buffer | null> = {
  missing: null,
  empty: Buffer.alloc(0),
  text: Buffer.from('not an image'),
  // Its header is intact, as after an interrupted copy.
  cut: photo.subarray(0, photo.length >> 1),
};
for (const [name, bytes] of Object.entries({ good: photo, ...BROKEN })) {
  if (bytes) write(`media/images/${name}.jpg`, bytes);
}
write(
  'media/images/logo.svg',
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><rect width="30" height="20"/></svg>',
);

void test('loadableCover keeps only a cover that can be drawn', async () => {
  for (const src of ['/media/images/good.jpg', '/media/images/logo.svg']) {
    assert.equal(await loadableCover(src), src);
  }
  for (const src of [
    ...Object.keys(BROKEN).map((name) => `/media/images/${name}.jpg`),
    '/media/images',
    '/images/good.jpg',
    'https://example.com/good.jpg',
    '',
    null,
    undefined,
  ]) {
    assert.equal(await loadableCover(src), '', String(src));
  }
});

void test('a repaired cover comes back', async () => {
  write('media/images/later.jpg', BROKEN.cut ?? '');
  assert.equal(await loadableCover('/media/images/later.jpg'), '');
  write('media/images/later.jpg', photo);
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(path.join(root, 'media/images/later.jpg'), later, later);
  assert.notEqual(await loadableCover('/media/images/later.jpg'), '');
});

interface Page {
  default: ElementType;
  generateMetadata: (props: object) => Promise<{
    openGraph: { images: Array<{ url: string }> };
  }>;
}

const load = async (page: string) =>
  (await import(`../app/${page}.tsx`)) as Page;

async function html(page: string, params: object): Promise<string> {
  const { default: Component } = await load(page);
  const props = {
    params: Promise.resolve(params),
    searchParams: Promise.resolve({}),
  };
  const { prelude } = await prerender(createElement(Component, props));
  return new Response(prelude).text();
}

async function shareImage(page: string, params: object) {
  const { generateMetadata } = await load(page);
  const props = { params: Promise.resolve(params) };
  return (await generateMetadata(props)).openGraph.images[0]?.url;
}

// The accent gradient of `CoverImage`.
const GRADIENT = 'absolute inset-0 bg-gradient-to-br from-accent/30';

const META = "title: 'T'\ndescription: 'd'\ndate: '2026-01-01'\n";

for (const name of ['good', ...Object.keys(BROKEN)]) {
  const good = name === 'good';
  const src = `/media/images/${name}.jpg`;
  const body = `<CoverImage src="${src}" alt="" sizes="1px" />\n`;

  void test(`a ${name} cover on posts and projects`, async () => {
    fs.rmSync(path.join(root, 'content'), { recursive: true, force: true });
    write('content/blog/p.mdx', `---\n${META}image: '${src}'\n---\n${body}`);
    write(
      'content/portfolio/open-source/p.mdx',
      `---\n${META}coverImage: '${src}'\n---\n${body}`,
    );
    const item = { section: 'open-source', slug: 'p' };

    for (const [page, params, gradient = true] of [
      ['blog/page', {}],
      ['blog/[slug]/page', { slug: 'p' }],
      // The other sections are empty here, so the hub always has a gradient.
      ['portfolio/page', {}, false],
      ['portfolio/[section]/page', item],
      // A project without a cover gives its title the whole width.
      ['portfolio/[section]/[slug]/page', item, false],
    ] as const) {
      const out = await html(page, params);
      assert.equal(out.includes(`${name}.jpg`), good, `${page} uses the file`);
      if (gradient) {
        assert.equal(out.includes(GRADIENT), !good, `${page} gradient`);
      }
    }
    for (const page of [
      'blog/[slug]/page',
      'portfolio/[section]/[slug]/page',
    ]) {
      assert.equal((await shareImage(page, item)) === src, good, page);
    }
  });

  void test(`a ${name} cover on a gallery`, async () => {
    fs.rmSync(path.join(root, 'content'), { recursive: true, force: true });
    const dir = 'portfolio/photography';
    write(`content/${dir}/own.mdx`, `---\n${META}coverImage: '${src}'\n---\n`);
    write(`media/${dir}/own/first.jpg`, photo);
    const out = await html('portfolio/[section]/page', {
      section: 'photography',
    });
    assert.equal(out.includes(`${name}.jpg`), good);
    if (name === 'missing') assert.ok(out.includes('first.jpg'));
    else assert.equal(out.includes(GRADIENT), !good);

    const gallery = { section: 'photography', slug: 'own' };
    assert.equal(
      await shareImage('portfolio/[section]/[slug]/page', gallery),
      good ? src : `/media/${dir}/own/first.jpg`,
    );
  });

  const bytes = BROKEN[name];
  if (!bytes) continue;
  void test(`a gallery whose first photo is ${name}`, async (t) => {
    t.mock.method(console, 'error', () => undefined);
    fs.rmSync(path.join(root, 'content'), { recursive: true, force: true });
    const dir = `portfolio/photography`;
    write(`content/${dir}/${name}.mdx`, `---\n${META}---\n`);
    write(`media/${dir}/${name}/first.jpg`, bytes);
    const out = await html('portfolio/[section]/page', {
      section: 'photography',
    });
    assert.ok(out.includes(GRADIENT));
    assert.ok(!out.includes('first.jpg'));

    // Not among the photos, nor in the structured data.
    write(`media/${dir}/${name}/second.jpg`, photo);
    const page = await html('portfolio/[section]/[slug]/page', {
      section: 'photography',
      slug: name,
    });
    assert.ok(!page.includes('first.jpg'));
    assert.equal(page.match(/"@type":"ImageObject"/g)?.length, 1);
    assert.equal(page.match(/aria-label="View image: /g)?.length, 1);
    assert.ok(page.includes('second.jpg'));
  });
}

// `next/image` refuses a resized `fill` image, but only outside production.
void test('a cover drawn whole does not break the page in development', async () => {
  assert.notEqual(process.env.NODE_ENV, 'production');
  fs.rmSync(path.join(root, 'content'), { recursive: true, force: true });
  const src = '/media/images/logo.svg';
  write(
    'content/portfolio/open-source/p.mdx',
    `---\n${META}coverImage: '${src}'\n---\n`,
  );
  const item = { section: 'open-source', slug: 'p' };
  for (const page of [
    'portfolio/page',
    'portfolio/[section]/page',
    'portfolio/[section]/[slug]/page',
  ]) {
    const out = await html(page, item);
    assert.match(out, /width:84%/, page);
    assert.ok(out.includes(src), page);
  }
});

void test('check:content reports a cover or a gallery photo that cannot be drawn', () => {
  fs.rmSync(path.join(root, 'content'), { recursive: true, force: true });
  for (const name of ['good', ...Object.keys(BROKEN)]) {
    write(
      `content/portfolio/open-source/${name}.mdx`,
      `---\n${META}coverImage: '/media/images/${name}.jpg'\n---\n`,
    );
  }
  // No page names the photos of a gallery, so the folder is read.
  const gallery = 'portfolio/photography/checked';
  write(`content/${gallery}.mdx`, `---\n${META}---\n`);
  write(`media/${gallery}/fine.jpg`, photo);
  write(`media/${gallery}/half.jpg`, BROKEN.cut ?? '');
  const script = new URL('../scripts/check-content.ts', import.meta.url);
  const { stderr } = spawnSync(process.execPath, [fileURLToPath(script)], {
    encoding: 'utf8',
  });
  assert.match(stderr, /missing\.jpg" has no file under media/);
  for (const name of ['empty', 'text', 'cut']) {
    assert.ok(stderr.includes(`${name}.jpg" is damaged, unreadable,`), name);
  }
  assert.match(stderr, /checked\.mdx: photo "half\.jpg" is damaged/);
  assert.match(stderr, /^5 error\(s\):$/m);
});

void test('no card waits more than 0.6 s to appear', async () => {
  fs.rmSync(path.join(root, 'content'), { recursive: true, force: true });
  const names = Array.from({ length: 20 }, (_, i) => `n${i}`);
  const entries = names.map((name) => `  - { name: ${name}, items: [a] }`);
  write(
    'content/about.mdx',
    `---\nskills:\n${entries.join('\n')}\ninterests:\n${entries.join('\n')}\n---\n`,
  );
  for (const dir of ['blog', 'portfolio/open-source', 'portfolio/photography'])
    for (const name of names)
      write(`content/${dir}/${name}.mdx`, `---\n${META}---\n`);

  for (const [page, params, cards] of [
    ['about/page', {}, 40],
    ['blog/page', {}, 20],
    ['portfolio/[section]/page', { section: 'open-source' }, 20],
    ['portfolio/[section]/page', { section: 'photography' }, 20],
  ] as const) {
    const out = await html(page, params);
    const waits = [...out.matchAll(/animation-delay:(\d+)ms/g)].map((m) =>
      Number(m[1]),
    );
    assert.ok(waits.length >= cards, `${page} has ${waits.length} cards`);
    assert.ok(Math.max(...waits) <= 600, `${page} waits ${Math.max(...waits)}`);
  }
});
