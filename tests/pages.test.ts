import './load-tsx.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import type { Metadata } from 'next';
import { createElement, type ElementType } from 'react';
import { prerender } from 'react-dom/static';
import sharp from 'sharp';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
process.env.CONTENT_DIR = root;
process.env.MEDIA_DIR = path.join(root, 'media');
process.env.SITE_URL = 'https://site.example';
process.env.BLOG_POSTS_PER_PAGE = '3';

function write(file: string, yaml: string, body = 'Body.') {
  const full = path.join(root, `${file}.mdx`);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, `---\n${yaml}\n---\n${body}\n`);
}
// p1 is the oldest. `Big` is on four posts and `Thin` on one.
for (let n = 1; n <= 5; n++) {
  const tags = n < 5 ? '[Big]' : '[Thin, thin]';
  write(`blog/p${n}`, `title: P${n}\ndate: '2024-01-0${n}'\ntags: ${tags}`);
}
write('blog/p4', `title: 'A & B <i>'\ndate: '2024-01-04'\ntags: [BIG]`);
write('blog/wip', `title: WIP\ndate: '2024-01-09'\ndraft: true\ntags: [Big]`);
write('blog/later', `title: WIP\ndate: '2999-01-01'\ntags: [Big]`);
write('portfolio/open-source/app', "title: App\ndate: '2024-02-01'");
write('portfolio/open-source/wip', 'title: WIP\ndraft: true');
write('portfolio/photography/trip', "title: Trip\ndate: '2024-03-01'");

interface Page {
  default: ElementType;
  generateMetadata: (props: object) => Promise<Metadata>;
}
const load = async (page: string) =>
  (await import(`../app/${page}.tsx`)) as Page;
const propsOf = (params: object, query: object) => ({
  params: Promise.resolve(params),
  searchParams: Promise.resolve(query),
});
async function html(page: string, params: object, query = {}) {
  const { default: Component } = await load(page);
  const { prelude } = await prerender(
    createElement(Component, propsOf(params, query)),
    { onError: () => undefined },
  );
  return new Response(prelude).text();
}
const metadata = async (page: string, params: object, query = {}) =>
  (await load(page)).generateMetadata(propsOf(params, query));

const links = (out: string, pattern: RegExp) => [
  ...new Set([...out.matchAll(pattern)].map((m) => m[1])),
];

void test('the blog list is split into pages, newest first', async () => {
  const posts = async (query: object) =>
    links(await html('blog/page', {}, query), /href="\/blog\/(\w+)"/g);
  assert.deepEqual(await posts({}), ['p5', 'p4', 'p3']);
  assert.deepEqual(await posts({ page: '2' }), ['p2', 'p1']);
  assert.deepEqual(await posts({ tag: 'big', page: '2' }), ['p1']);
});

void test('page links keep the tag', async () => {
  const out = await html('blog/page', {}, { tag: 'big' });
  assert.match(out, /href="\/blog\?tag=big&amp;page=2"/);
  assert.doesNotMatch(out, /href="\/blog\?page=/);
});

const ITEM = 'portfolio/[section]/[slug]/page';
void test('an address with nothing behind it is a 404', async () => {
  for (const [page, params, query] of [
    ...['0', '3', '01', '-1', '1.5', 'x', ''].map(
      (n) => ['blog/page', {}, { page: n }] as const,
    ),
    ['blog/page', {}, { tag: 'none' }],
    ['blog/[slug]/page', { slug: 'none' }],
    ['portfolio/[section]/page', { section: 'none' }],
    [ITEM, { section: 'none', slug: 'app' }],
    [ITEM, { section: 'open-source', slug: 'none' }],
    [ITEM, { section: 'photography', slug: 'none' }],
  ] as const) {
    await assert.rejects(
      html(page, params, query),
      { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' },
      `${page} ${JSON.stringify({ ...params, ...query })}`,
    );
  }
});

void test('each page names its own address, and thin tags are not indexed', async () => {
  const thin = { index: false, follow: true };
  for (const [page, params, query, address, robots] of [
    ['blog/page', {}, {}, '/blog'],
    ['blog/page', {}, { page: '1' }, '/blog'],
    ['blog/page', {}, { page: '2' }, '/blog?page=2'],
    ['blog/page', {}, { tag: 'big' }, '/blog?tag=big'],
    ['blog/page', {}, { tag: 'big', page: '2' }, '/blog?tag=big&page=2'],
    ['blog/page', {}, { tag: 'thin' }, '/blog?tag=thin', thin],
    ['blog/[slug]/page', { slug: 'p1' }, {}, '/blog/p1'],
    [
      ITEM,
      { section: 'open-source', slug: 'app' },
      {},
      '/portfolio/open-source/app',
    ],
  ] as const) {
    const found = await metadata(page, params, query);
    assert.equal(found.alternates?.canonical, address);
    assert.equal(found.openGraph?.url, address);
    assert.deepEqual(found.robots, robots, address);
  }
});

void test('contents show from four sections, unless the post decides', async () => {
  const shown = async (count: number, toc = '') => {
    write(
      'blog/toc',
      `title: T\ndate: '2999-01-01'${toc}`,
      '## S\n\n'.repeat(count),
    );
    const later = new Date(Date.now() + count * 1000 + toc.length * 60_000);
    fs.utimesSync(path.join(root, 'blog/toc.mdx'), later, later);
    const out = await html('blog/[slug]/page', { slug: 'toc' });
    return out.includes('aria-label="Table of contents"');
  };
  assert.equal(await shown(3), false);
  assert.equal(await shown(4), true);
  assert.equal(await shown(1, '\ntoc: true'), true);
  assert.equal(await shown(4, '\ntoc: false'), false);
});

void test('the feed lists published posts, newest first, as valid XML', async () => {
  const { GET } = await import('../app/feed.xml/route.ts');
  const xml = await GET().text();
  assert.deepEqual(
    links(xml, /<guid[^>]*>https:\/\/site\.example\/blog\/(\w+)</g),
    ['p5', 'p4', 'p3', 'p2', 'p1'],
  );
  assert.match(xml, /<title>A &amp; B &lt;i&gt;<\/title>/);
  assert.match(xml, /<pubDate>Fri, 05 Jan 2024 00:00:00 GMT<\/pubDate>/);
  assert.doesNotMatch(xml, /WIP/);
});

void test('the sitemap holds what is published, without thin tags', async () => {
  const { default: sitemap } = await import('../app/sitemap.ts');
  const entries = new Map(
    sitemap().map(({ url, lastModified }) => [
      url.replace('https://site.example', ''),
      lastModified && new Date(lastModified).toISOString().slice(0, 10),
    ]),
  );
  assert.deepEqual([...entries.keys()].sort(), [
    '/',
    '/about',
    '/blog',
    '/blog/p1',
    '/blog/p2',
    '/blog/p3',
    '/blog/p4',
    '/blog/p5',
    '/blog?tag=big',
    '/contact',
    '/portfolio',
    '/portfolio/open-source',
    '/portfolio/open-source/app',
    '/portfolio/photography',
    '/portfolio/photography/trip',
    '/portfolio/technology-consulting',
  ]);
  assert.equal(entries.get('/blog'), '2024-01-05');
  assert.equal(entries.get('/portfolio'), '2024-03-01');
  assert.equal(entries.get('/about'), undefined);
});

void test('a scheduled post is published when its day comes, without a restart', async (t) => {
  const { GET } = await import('../app/feed.xml/route.ts');
  assert.doesNotMatch(await GET().text(), /blog\/later/);
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2999-01-02') });
  assert.match(await GET().text(), /blog\/later/);
});

void test('robots.txt names the sitemap of this site', async () => {
  const { default: robots } = await import('../app/robots.ts');
  assert.equal(robots().sitemap, 'https://site.example/sitemap.xml');
});

void test('the share card has the size that pages give for it', async () => {
  const { GET } = await import('../app/brand/opengraph-image/route.tsx');
  const card = await sharp(await (await GET()).bytes()).metadata();
  const { openGraph } = await metadata('blog/page', {});
  const [image] = [openGraph?.images].flat();
  assert.ok(image && typeof image === 'object' && 'width' in image);
  assert.deepEqual([image.width, image.height], [card.width, card.height]);
});
