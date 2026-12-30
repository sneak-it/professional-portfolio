import './load-tsx.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import type { Metadata } from 'next';
import { createElement, type ElementType } from 'react';
import { prerender } from 'react-dom/static';
import sharp from 'sharp';

const repo = process.cwd();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
process.env.MEDIA_NAME_KEY = 'test key';
process.env.CONTENT_DIR = path.join(root, 'content');
process.env.MEDIA_DIR = path.join(root, 'media');
process.env.SITE_AVATAR_URL = '/media/images/PRIVATE-me.jpg';
// The photo route stores its copies under the working directory.
process.chdir(root);

const { GET } = await import('../app/media/[...path]/route.ts');
const { isMissing, publicName, publicSrc } =
  await import('../lib/image-src.ts');
const { personJsonLd } = await import('../lib/jsonld.ts');
const { getPhotographyGalleries, getPhotographyGallery } =
  await import('../lib/portfolio.ts');

function write(name: string, body: string | Buffer) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

// Every file name on disk says PRIVATE, so none may reach a page.
const TRIP = '/media/portfolio/photography/trip';
const TYPED = [
  `${TRIP}/PRIVATE_10.jpg`,
  `${TRIP}/PRIVATE_2.jpg`,
  `${TRIP}/PRIVATE%20oak.JPG`,
  '/media/images/PRIVATE-me.jpg',
  '/media/images/blog/PRIVATE-cover.png',
  '/media/images/blog/PRIVATE%20drawing.svg',
  '/media/portfolio/open-source/app/PRIVATE.webp',
];
const [ten = '', , , , cover = '', drawing = '', project = ''] = TYPED;
const image = sharp({
  create: { width: 60, height: 40, channels: 3, background: '#c33' },
});
for (const typed of TYPED) {
  write(
    decodeURIComponent(typed),
    typed.endsWith('.svg')
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'
      : await image.clone().png().toBuffer(),
  );
}
write('media/images/avatar-placeholder.png', await image.png().toBuffer());

const BODY = `![a](${cover}) [b](${cover}) ![c](${drawing})

<img src="${project}" alt="d" /> <a href="${project}">e</a>

<Figure src="/media/images/blog/PRIVATE drawing.svg" alt="f" />

<CoverCard href="${cover}" coverImage="${ten}" title="t" sizes="1px" />

<CoverImage src="${project}" alt="g" sizes="1px" />
`;
write(
  'content/portfolio/photography/trip.mdx',
  `---\ntitle: T\ndescription: D\ncoverImage: '${ten}'\nalt:\n  PRIVATE_2.jpg: Fog\n---\n`,
);
write(
  'content/portfolio/open-source/app.mdx',
  `---\ntitle: T\ndescription: D\ncoverImage: '${project}'\nlink: '${cover}'\n---\n${BODY}`,
);
write(
  'content/blog/post.mdx',
  `---\ntitle: T\ndate: '2024-01-01'\nimage: '${cover}'\n---\n${BODY}`,
);
write('content/home.mdx', `---\nheadline: H\nwords: [a]\n---\n${BODY}`);

const get = async (src: string) => {
  const { pathname } = new URL(src, 'http://n');
  const parts = pathname.split('/').slice(2).map(decodeURIComponent);
  const props = { params: Promise.resolve({ path: parts }) };
  return (await GET(new Request(`http://n${pathname}`), props)).status;
};

void test('a public name comes from the file name and the key alone', () => {
  // Written out: another result would change the address of every image.
  assert.equal(publicName('IMG_2.jpg'), '165b523e052663e3cc52.jpg');
  assert.match(publicName('Oak Street.JPG'), /^[0-9a-f]{20}\.jpg$/);
});

void test('an image opens by its public name only, wherever it is', async () => {
  for (const typed of TYPED) {
    const address = publicSrc(typed);
    assert.doesNotMatch(address, /PRIVATE/);
    assert.equal(publicSrc(address), address);
    assert.equal(await get(address), 200, typed);
    assert.equal(await get(typed), 404, typed);
    // What the proxy asks, so the optimizer sends no stored copy either.
    assert.equal(await isMissing(address), false, typed);
    assert.equal(await isMissing(typed), true, typed);
  }
  for (const nothing of [`${TRIP}/none.jpg`, '/media/none/a.jpg', '/media']) {
    assert.equal(publicSrc(nothing), nothing);
    assert.equal(await get(nothing), 404, nothing);
  }
});

void test('a gallery keeps its cover, order and alt text under public names', async () => {
  const gallery = await getPhotographyGallery('trip');
  assert.equal(gallery?.coverImage, publicSrc(ten));
  assert.equal(getPhotographyGalleries()[0]?.coverImage, publicSrc(ten));
  assert.deepEqual(
    gallery?.images.map(({ id, src, alt }) => [id, src, alt]),
    [
      ['PRIVATE oak.JPG', 'T, photo 1 of 3'],
      ['PRIVATE_2.jpg', 'Fog'],
      ['PRIVATE_10.jpg', 'T, photo 3 of 3'],
    ].map(([file = '', alt]) => {
      const name = publicName(file);
      return [name, `${TRIP}/${name}`, alt];
    }),
  );
});

void test('no page gives a file name, however the image got there', async () => {
  for (const [page, params, count] of [
    ['page', {}, 4],
    ['about/page', {}, 1],
    ['blog/page', {}, 1],
    // Two covers, a drawing, a photo and the avatar.
    ['blog/[slug]/page', { slug: 'post' }, 5],
    ['portfolio/page', {}, 2],
    ['portfolio/[section]/page', { section: 'photography' }, 1],
    // The cover, and the image behind the button.
    ['portfolio/[section]/page', { section: 'open-source' }, 2],
    [
      'portfolio/[section]/[slug]/page',
      { section: 'photography', slug: 'trip' },
      3,
    ],
    [
      'portfolio/[section]/[slug]/page',
      { section: 'open-source', slug: 'app' },
      4,
    ],
  ] as const) {
    const { default: Page, generateMetadata } = (await import(
      `../app/${page}.tsx`
    )) as {
      default: ElementType;
      generateMetadata?: (props: object) => Promise<Metadata>;
    };
    const props = {
      params: Promise.resolve(params),
      searchParams: Promise.resolve({}),
    };
    const { prelude } = await prerender(createElement(Page, props));
    const out =
      (await new Response(prelude).text()) +
      JSON.stringify((await generateMetadata?.(props)) ?? '');
    const where = `${page} ${JSON.stringify(params)}`;
    assert.doesNotMatch(out, /PRIVATE/, where);
    const shown = new Set(
      out.replaceAll('%2F', '/').match(/\/media\/[\w/-]*\/[0-9a-f]{20}\.\w+/g),
    );
    assert.equal(shown.size, count, `${where}: ${[...shown].join(' ')}`);
    for (const src of shown) assert.equal(await get(src), 200, src);
  }
});

void test('the placeholder avatar is not published as a portrait', (t) => {
  assert.match(String(personJsonLd().image), /[0-9a-f]{20}\.jpg$/);
  t.mock.method(console, 'warn', () => undefined);
  const portrait = path.join(root, 'media/images/PRIVATE-me.jpg');
  fs.renameSync(portrait, `${portrait}.away`);
  t.after(() => {
    fs.renameSync(`${portrait}.away`, portrait);
  });
  assert.equal(personJsonLd().image, undefined);
});

void test('check:content takes file names, and reports one with no file', () => {
  const run = () =>
    spawnSync(process.execPath, [path.join(repo, 'scripts/check-content.ts')], {
      encoding: 'utf8',
    }).stderr;
  assert.equal(run(), '');
  const bad = 'content/blog/bad.mdx';
  write(
    bad,
    `---\ntitle: T\ndate: '2024-01-01'\nimage: '${TRIP}/none.jpg'\n---\n`,
  );
  assert.match(run(), /none\.jpg" has no file under media/);
  fs.rmSync(path.join(root, bad));
});
