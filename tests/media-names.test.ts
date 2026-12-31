import './load-tsx.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, type TestContext } from 'node:test';
import type { Metadata } from 'next';
import { NextRequest } from 'next/server.js';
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
process.env.SITE_URL = 'https://site.example';
// The photo route stores its copies under the working directory.
process.chdir(root);

const { GET } = await import('../app/media/[...path]/route.ts');
const { CachedMDX } = await import('../components/MDXComponents.tsx');
const { isMissing, publicName, publicSrc } =
  await import('../lib/image-src.ts');
const { personJsonLd } = await import('../lib/jsonld.ts');
const { readBody } = await import('../lib/markdown.ts');
const { getPostBySlug } = await import('../lib/mdx.ts');
const { getPhotographyGalleries, getPhotographyGallery, getProjectItem } =
  await import('../lib/portfolio.ts');
const { proxy } = await import('../proxy.ts');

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

const BODY = `![a](${cover}) [b](${cover}) ![c](${drawing}) https://site.example${cover}

## https://site.example${cover}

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
  // Only the ending of an image is kept: any other may be part of the name.
  assert.match(publicName('St. PRIVATE'), /^[0-9a-f]{20}$/);
});

void test('an image opens by its public name only, wherever it is', async () => {
  for (const typed of TYPED) {
    const address = publicSrc(typed);
    assert.doesNotMatch(address, /PRIVATE/);
    assert.equal(await get(address), 200, typed);
    assert.equal(await get(typed), 404, typed);
    // What the proxy asks, so the optimizer sends no stored copy either.
    assert.equal(await isMissing(address), false, typed);
    assert.equal(await isMissing(typed), true, typed);
  }
  for (const typed of [`${TRIP}/PRIVATE-gone.jpg`, '/media/none/PRIVATE.jpg']) {
    const address = publicSrc(typed);
    assert.match(address, /^\/media\/[\w/]*\/[0-9a-f]{20}\.jpg$/);
    for (const src of [typed, address]) {
      assert.equal(await get(src), 404, src);
      assert.equal(await isMissing(src), true, src);
    }
  }
  assert.equal(publicSrc('/media'), '/media');
});

void test('an address is published by where it leads, not by its spelling', (t) => {
  const address = publicSrc(cover);
  for (const [typed, page] of [
    ['../media/images/blog/PRIVATE-cover.png', '/blog/post'],
    ['../../media/images/blog/PRIVATE-cover.png', '/portfolio/open-source/app'],
    ['media/images/blog/PRIVATE-cover.png', '/'],
    ['https://site.example/media/images/blog/PRIVATE-cover.png', '/'],
    ['//site.example/media/images/blog/PRIVATE-cover.png', '/'],
    ['/media/images/./blog/%50RIVATE-cover.png', '/'],
    ['/media/images/blog/PRIVATE-cover.png?PRIVATE', '/'],
  ] as const) {
    assert.equal(publicSrc(typed, page), address, typed);
  }
  assert.equal(publicSrc(`${cover}#view`), `${address}#view`);
  // The part of a drawing to show, whose id can hold a dot.
  const part = `${publicSrc(drawing)}#zoom.detail`;
  assert.equal(publicSrc(`${drawing}#zoom.detail`), part);
  process.env.MEDIA_NAME_KEY = '';
  t.after(() => {
    process.env.MEDIA_NAME_KEY = 'test key';
  });
  assert.equal(publicSrc(`${drawing}#zoom.detail`), `${drawing}#zoom.detail`);
  process.env.MEDIA_NAME_KEY = 'test key';

  // A bare `#`, `?` or `%` in a file name ends the address, or breaks it.
  for (const typed of [
    '/media/St. PRIVATE #1 PRIVATE.jpg',
    '/media/St. PRIVATE? PRIVATE.jpg',
    '/media/St. PRIVATE.svg #1 PRIVATE.b',
    '/media/PRIVATE.svg#1 PRIVATE.svg',
    '/media/PRIVATE 100%.jpg',
    '/media/a.PRIVATE',
    // Leads nowhere, yet shows the name.
    'media/images/PRIVATE.jpg',
    'media/PRIVATE',
  ]) {
    assert.doesNotMatch(publicSrc(typed, '/blog/post'), /PRIVATE/, typed);
  }
  for (const other of [
    'https://other.example/media/logo.png',
    '//other.example/media/logo.png',
    '/blog/post',
    '#top',
    'mailto:a@b.c',
    '',
  ]) {
    assert.equal(publicSrc(other, '/blog/post'), other);
  }
});

const optimize = async (src: string) => {
  const query = `w=640&q=75&url=${encodeURIComponent(src)}`;
  return (await proxy(new NextRequest(`https://n/_next/image?${query}`)))
    .status;
};
/** What the photo route and the optimizer answer. */
const both = async (src: string) => [await get(src), await optimize(src)];

void test('a real name opens nothing, even with its downloaded copy beside it', async () => {
  const typed = '/media/copy/PRIVATE.png';
  const address = publicSrc(typed);
  write(typed, fs.readFileSync(path.join(root, cover)));
  write(address, fs.readFileSync(path.join(root, cover)));
  assert.deepEqual(await both(typed), [404, 404]);
  assert.deepEqual(await both(address), [200, 200]);
  // The copy is a file like any other, with a public name of its own.
  assert.deepEqual(await both(publicSrc(address)), [200, 200]);
});

void test('a photo that is deleted, or replaced by a folder, is gone', async () => {
  const typed = '/media/swap/PRIVATE.png';
  const address = publicSrc(typed);
  const file = path.join(root, typed);
  write(typed, fs.readFileSync(path.join(root, cover)));
  assert.deepEqual(await both(address), [200, 200]);
  fs.rmSync(file);
  assert.deepEqual(await both(address), [404, 404]);
  fs.mkdirSync(file);
  assert.deepEqual(await both(address), [404, 404]);
  fs.rmdirSync(file);
  write(typed, fs.readFileSync(path.join(root, cover)));
  assert.deepEqual(await both(address), [200, 200]);
  fs.rmSync(path.dirname(file), { recursive: true });
  assert.deepEqual(await both(address), [404, 404]);
});

/** A folder that last changed long enough ago to be remembered. */
function settled(t: TestContext) {
  const { statSync } = fs;
  t.mock.method(fs, 'statSync', (...args: Parameters<typeof statSync>) => {
    const stat = statSync(...args);
    if (stat?.isDirectory()) stat.ctimeMs = 1;
    return stat;
  });
}

void test('a folder that cannot be listed is an error, not a deletion', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  write('media/locked/PRIVATE.png', fs.readFileSync(path.join(root, cover)));
  const address = publicSrc('/media/locked/PRIVATE.png');
  for (const code of ['EACCES', 'EIO']) {
    const failing = t.mock.method(fs, 'readdirSync', () => {
      throw Object.assign(new Error(code), { code, syscall: 'scandir' });
    });
    assert.deepEqual(await both(address), [503, 200], code);
    failing.mock.restore();
  }
  assert.equal(logged.mock.callCount(), 2);
  assert.deepEqual(await both(address), [200, 200]);
});

void test('a folder is listed once, until it or the key changes', async (t) => {
  settled(t);
  write('media/warm/PRIVATE.png', fs.readFileSync(path.join(root, cover)));
  const address = publicSrc('/media/warm/PRIVATE.png');
  const listed = t.mock.method(fs, 'readdirSync');
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(await both(address), [200, 200]);
    assert.equal(await get('/media/warm/none.png'), 404);
  }
  assert.equal(listed.mock.callCount(), 1);

  process.env.MEDIA_NAME_KEY = 'other key';
  t.after(() => {
    process.env.MEDIA_NAME_KEY = 'test key';
  });
  assert.equal(await get(address), 404);
  assert.equal(await get(publicSrc('/media/warm/PRIVATE.png')), 200);
  assert.equal(listed.mock.callCount(), 2);
});

const show = async (source: string, page = '/blog/post') => {
  const file = 'blog/shown.mdx';
  const { prelude } = await prerender(
    createElement(CachedMDX, { source, file, page }),
  );
  return new Response(prelude).text();
};

void test('no way of writing an image shows its file name', async () => {
  const gone = '/media/images/blog/PRIVATE-gone.jpg';
  const full = `https://site.example${cover}`;
  const address = publicSrc(cover);
  for (const [source, shown] of [
    [`![a](${gone})`, publicSrc(gone)],
    [`<Figure src="${gone}" alt="a" />`, publicSrc(gone)],
    [`[a](${gone})`, publicSrc(gone)],
    [`[a](${cover}#view)`, `${address}#view`],
    [`[a](..${cover})`, address],
    [`![a](..${cover})`, encodeURIComponent(address)],
    [`[a](${full})`, address],
    [`<a href="${full}">a</a>`, address],
    // The link text is the address too.
    [full, `>${address}<`],
    [`[a][ref]\n\n[ref]: ${cover}`, address],
    [`<img src="${drawing}" srcSet="${cover} 2x" />`, publicSrc(drawing)],
    [`<Figure src="${drawing}" srcSet="${cover} 2x" />`, publicSrc(drawing)],
    [`<picture><source srcSet="${cover} 1x, ${ten} 2x" /></picture>`, ''],
    [`<video poster="${cover}" />`, '<video'],
    [`<div data-x="${cover}">a</div>`, '<div>a'],
    [`<div data-x='{"src":"${cover}"}'>a</div>`, '<div>a'],
    [`<div data-x="src=..${cover}">a</div>`, '<div>a'],
    [`<div data-x="src:${cover}">a</div>`, '<div>a'],
    [`<div data-x="${encodeURIComponent(cover)}">a</div>`, '<div>a'],
    [`<div data-x="https://a.example/b,${cover}">a</div>`, '<div>a'],
    [`<div data-x="https://site.example:443${cover}">a</div>`, '<div>a'],
    [`<div data-x="http://site.example:80${cover}">a</div>`, '<div>a'],
    [`<div data-x="//me@site.example${cover}">a</div>`, '<div>a'],
    // A file name without an ending.
    [`<div data-x="${TRIP}/PRIVATE">a</div>`, '<div>a'],
    [
      `<div data-x="${encodeURIComponent(`${TRIP}/PRIVATE`)}">a</div>`,
      '<div>a',
    ],
    [`<div data-x="site.example${TRIP}/PRIVATE">a</div>`, '<div>a'],
    [`<div data-x="https://site.example${TRIP}/PRIVATE">a</div>`, '<div>a'],
    [`<div data-x="media/images/PRIVATE 2x">a</div>`, '<div>a'],
    [
      `<img src="${drawing}" srcSet="${TRIP}/PRIVATE 2x" />`,
      publicSrc(drawing),
    ],
    [`<p data-x="/media/images/PRIVATE drawing.svg">a</p>`, '<p>a'],
    [`<a href="/about" data-x="${full}">a</a>`, 'href="/about"'],
    [`![a](${cover} "${cover}")`, encodeURIComponent(address)],
    // Written without its first slash, so it leads nowhere.
    [`[a](${cover.slice(1)})`, '<p>a</p>'],
    [`[a](/_next/image?url=${encodeURIComponent(cover)}&w=640&q=75)`, '>a<'],
    [`![a](/_next/image?url=${cover}&w=640&q=75)`, '<p>'],
  ] as const) {
    const out = await show(source);
    assert.doesNotMatch(out, /PRIVATE/, source);
    assert.ok(out.includes(shown), `${source}: ${out}`);
  }
});

void test('an address typed as text hides the name on the page and in its summary', async (t) => {
  process.env.SITE_URL = 'https://www.site.example';
  t.after(() => {
    process.env.SITE_URL = 'https://site.example';
  });
  const bare = `${TRIP}/PRIVATE`;
  for (const [typed, shown] of [
    [`www.site.example${cover}`, publicSrc(cover)],
    [`https://www.site.example:443${cover}`, publicSrc(cover)],
    [`http://www.site.example:80${cover}`, publicSrc(cover)],
    [`https://www.site.example${bare}`, publicSrc(bare)],
    [`[**https://www.site.example${cover}**](${cover})`, publicSrc(cover)],
    // Leads nowhere, so it is no link, and its text would show the name.
    [`https://www.site.example/_next/image?url=${cover}`, ''],
  ] as const) {
    const out = await show(typed);
    assert.doesNotMatch(out, /PRIVATE/, typed);
    assert.ok(out.includes(shown && `>${shown}<`), out);
    assert.equal(readBody(typed).excerpt, shown, typed);
  }
  for (const typed of [
    'www.other.example/media/logo.png',
    'https://www.site.example/about',
    '`https://www.site.example/media/a.png`',
  ]) {
    const text = typed.replaceAll('`', '');
    assert.ok((await show(typed)).includes(`>${text}<`), typed);
    assert.equal(readBody(typed).excerpt, text);
  }
});

void test('what is not an image of this site stays as written', async () => {
  const logo = 'https://other.example/media/logo.png';
  assert.ok((await show(`[a](${logo})`)).includes(`href="${logo}"`));
  for (const text of [
    logo,
    'https://other.example:8080/media/logo.png',
    'A wall of social media/press cards. Taken in May.',
    'multimedia/a.png',
  ]) {
    assert.ok((await show(`<p title="${text}">a</p>`)).includes(text), text);
  }
  assert.doesNotMatch(await show(`![a](${logo})`), /<img/);
  // Text for the reader, here a diagram's own source.
  const chart = '```mermaid\nflowchart LR\n  a["/media/x.jpg"] --> b\n```';
  assert.match(await show(chart), /<svg/);
});

void test('one text on two pages leads to the right place from each', async () => {
  const source = '[a](../media/images/blog/PRIVATE-cover.png)';
  for (let i = 0; i < 2; i++) {
    const near = await show(source, '/portfolio/photography');
    assert.ok(near.includes(`href="${publicSrc(cover)}"`), near);
    // One folder deeper, the same address leads to no image.
    const deep = await show(source, '/portfolio/photography/trip');
    assert.equal(deep, '<p>a</p>');
  }
});

void test('a project button hides the name too', () => {
  for (const [i, [typed, shown]] of [
    [`https://site.example${cover}#a`, `${publicSrc(cover)}#a`],
    [`../..${cover}`, publicSrc(cover)],
    [cover.slice(1), undefined],
    ['https://github.com/a/media/b', 'https://github.com/a/media/b'],
  ].entries()) {
    // A file each: one rewritten within a clock tick would be read from memory.
    const file = `content/portfolio/open-source/button-${i}.mdx`;
    write(file, `---\ntitle: T\nlink: '${typed}'\ngithub: '${typed}'\n---\n`);
    const item = getProjectItem('open-source', `button-${i}`);
    fs.rmSync(path.join(root, file));
    assert.ok(item);
    assert.equal(item.link, shown);
    assert.equal(item.github, shown);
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
    // Any case, since a heading's id is in lowercase.
    assert.doesNotMatch(out, /private/i, where);
    const shown = new Set(
      out.replaceAll('%2F', '/').match(/\/media\/[\w/-]*\/[0-9a-f]{20}\.\w+/g),
    );
    assert.equal(shown.size, count, `${where}: ${[...shown].join(' ')}`);
    for (const src of shown) assert.equal(await get(src), 200, src);
  }
});

void test('a summary, a contents list and the feed hide the name too', async () => {
  const { GET: feed } = await import('../app/feed.xml/route.ts');
  assert.doesNotMatch(await feed().text(), /private/i);
  const post = getPostBySlug('post');
  assert.ok(post);
  assert.ok(post.meta.excerpt.includes(publicSrc(cover)), post.meta.excerpt);
  assert.equal(post.headings[0]?.text, publicSrc(cover));
  const ids = (await show(post.content)).matchAll(/<h2 id="([^"]*)"/g);
  assert.deepEqual(
    post.headings.map(({ id }) => id),
    [...ids].map((m) => m[1]),
  );
});

void test('the placeholder avatar is not published as a portrait', async (t) => {
  assert.match(String((await personJsonLd()).image), /[0-9a-f]{20}\.jpg$/);
  t.mock.method(console, 'warn', () => undefined);
  const portrait = path.join(root, 'media/images/PRIVATE-me.jpg');
  fs.renameSync(portrait, `${portrait}.away`);
  t.after(() => {
    fs.renameSync(`${portrait}.away`, portrait);
  });
  assert.equal((await personJsonLd()).image, undefined);
});

void test('a damaged avatar is left out of the structured data, as on the page', async (t) => {
  const avatar = path.join(root, 'media/images/PRIVATE-me.jpg');
  const original = fs.readFileSync(avatar);
  t.after(() => {
    fs.writeFileSync(avatar, original);
  });
  t.mock.method(console, 'error', () => undefined);
  fs.writeFileSync(avatar, 'not a photo');
  assert.equal((await personJsonLd()).image, undefined);
});

const runCheck = () =>
  spawnSync(process.execPath, [path.join(repo, 'scripts/check-content.ts')], {
    encoding: 'utf8',
  });
const checkContent = () => runCheck().stderr;

void test('descriptions starting with media/press survive on home and About', async (t) => {
  const source = `![media/press highlights](${cover} "media/press caption")

<p title="media/press contacts">Contact</p>`;
  const pages = [
    ['/', 'content/home.mdx', 'headline: H'],
    ['/about', 'content/about.mdx', 'heading: H'],
    ['/blog/prose', 'content/blog/prose.mdx', "title: T\ndate: '2024-01-01'"],
  ] as const;
  for (const [page, file, fields] of pages) {
    const full = path.join(root, file);
    const original = fs.existsSync(full) ? fs.readFileSync(full) : null;
    t.after(() => {
      if (original) write(file, original);
      else fs.rmSync(full);
    });
    write(file, `---\n${fields}\n---\n${source}`);
    const out = await show(source, page);
    assert.match(out, /alt="media\/press highlights"/, page);
    assert.match(out, /title="media\/press caption"/, page);
    assert.match(out, /title="media\/press contacts"/, page);
    assert.doesNotMatch(out, /PRIVATE/, page);
  }
  assert.equal(checkContent(), '');
});

void test('with a key, an address outside an image or link is left out, whatever it holds', async (t) => {
  const attributes = (value: string) => `<video poster="${value}" />

<source srcSet="${value}" />

<blockquote cite="${value}" title="social media/press cards" lang="fr">a</blockquote>

<a href="/about" ping="${value}">b</a>

<div data-photo="${value}" itemID="${value}" />

<svg><image xlink:href="${value}" /></svg>`;
  const names = [
    'poster',
    'srcSet',
    'cite',
    'ping',
    'data-photo',
    'itemID',
    'xlink:href',
  ];
  const values = [
    'media/PRIVATE',
    'see media/PRIVATE',
    '//media/images/PRIVATE-photo.png',
    'https://other.example/a.png',
  ];
  const home = 'content/home.mdx';
  const blog = 'content/blog/attrs.mdx';
  const original = fs.readFileSync(path.join(root, home));
  t.after(() => {
    process.env.MEDIA_NAME_KEY = 'test key';
    write(home, original);
    fs.rmSync(path.join(root, blog), { force: true });
  });
  const body = values.map(attributes).join('\n\n');
  write(home, `---\nheadline: H\n---\n${body}`);
  write(blog, `---\ntitle: T\ndate: '2024-01-01'\n---\n${body}`);
  const errors = checkContent();
  for (const [file, page] of [
    [home, '/'],
    [blog, '/blog/attrs'],
  ] as const) {
    const out = await show(body, page);
    for (const name of names) {
      assert.ok(!out.includes(` ${name}=`), `${page} ${name}: ${out}`);
      for (const value of values) {
        const found = `${path.join(root, file)}: body ${name} "${value}"`;
        assert.ok(errors.includes(found), `${found}\n${errors}`);
      }
    }
    assert.ok(out.includes('title="social media/press cards" lang="fr"'), out);
  }
  process.env.MEDIA_NAME_KEY = '';
  const open = await show(body, '/blog/attrs-without-key');
  for (const name of names) {
    for (const value of values) {
      assert.ok(open.includes(` ${name}="${value}"`), `${name} ${value}`);
    }
  }
});

void test('check:content takes file names, however they are written', (t) => {
  const good = 'content/portfolio/open-source/good.mdx';
  t.after(() => {
    fs.rmSync(path.join(root, good));
  });
  write(
    good,
    `---\ntitle: T\ndescription: D\ncoverImage: '../..${cover}'\nlink: 'https://site.example${cover}#a'\n---
[a](../..${cover}) ![b](../..${cover}) ![c](https://site.example${cover})

[d](https://site.example/about) <p title="https://other.example/media/x.png">e</p>
`,
  );
  assert.equal(checkContent(), '');
});

void test('an SVG view ending like an image name needs an explicit dot with a key', async (t) => {
  const file = 'content/blog/view.mdx';
  const svg = '/media/images/PRIVATE-views.svg';
  write(
    svg,
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><view id="icon.png" viewBox="0 0 5 5"/></svg>',
  );
  t.after(() => {
    process.env.MEDIA_NAME_KEY = 'test key';
    fs.rmSync(path.join(root, file));
    fs.rmSync(path.join(root, svg));
  });
  const source = `[view](${svg}#icon.png) [explicit](${svg}#icon%2Epng) [other](${svg}#zoom.detail)`;
  write(file, `---\ntitle: T\ndate: '2024-01-01'\n---\n${source}`);
  const out = await show(source);
  assert.ok(out.includes(`href="${publicSrc(svg)}#icon%2Epng"`), out);
  assert.doesNotMatch(out, /PRIVATE|#icon\.png/);
  const errors = checkContent().match(/body link .*/g);
  assert.equal(errors?.length, 1);
  assert.match(errors?.[0] ?? '', /#icon\.png.*%2E/);
  process.env.MEDIA_NAME_KEY = '';
  assert.equal(checkContent(), '');
  assert.ok(
    (await show(source, '/blog/no-key')).includes(`href="${svg}#icon.png"`),
  );
});

void test('check:content knows a heading by the id on its page, with or without a key', async (t) => {
  const file = 'content/blog/heading.mdx';
  t.after(() => {
    process.env.MEDIA_NAME_KEY = 'test key';
    fs.rmSync(path.join(root, file));
  });
  const heading = `## https://site.example${cover}`;
  const ids: string[] = [];
  for (const [key, page] of [
    ['test key', '/blog/heading'],
    ['', '/blog/heading-without-key'],
  ] as const) {
    process.env.MEDIA_NAME_KEY = key;
    ids.push(/<h2 id="([^"]*)"/.exec(await show(heading, page))?.[1] ?? '');
  }
  const [hidden, typed] = ids;
  assert.notEqual(hidden, typed);
  for (const [key, right, wrong] of [
    ['test key', hidden, typed],
    ['', typed, hidden],
  ] as const) {
    process.env.MEDIA_NAME_KEY = key;
    write(
      file,
      `---\ntitle: T\ndate: '2024-01-01'\n---\n${heading}\n\n[a](#${right}) [b](#${wrong})\n`,
    );
    assert.deepEqual(
      checkContent().match(/body link .*/g),
      [`body link "#${wrong}" matches no heading in this text`],
      key,
    );
  }
});

void test('check:content reports what the page leaves out to hide a name', (t) => {
  const bad = 'content/blog/bad.mdx';
  t.after(() => {
    fs.rmSync(path.join(root, bad));
  });
  write(
    bad,
    `---\ntitle: T\ndate: '2024-01-01'\nimage: '${TRIP}/none.jpg'\n---
[a](https://site.example/none) [b](https://site.example/media/none.jpg)

<img src="${drawing}" alt="c" srcSet="${cover} 2x" />

<video poster="..${cover}" />

<video poster="https://site.example:443${cover}" />

<div data-x='{"src":"${cover}"}'>d</div>

[e](mailto:a@b.c?body=${cover}) [f](/about?image=${cover})
`,
  );
  const why = 'could show the file name of an image, so the page leaves it out';
  assert.deepEqual(
    checkContent()
      .split('\n')
      .filter((line) => line.startsWith('  '))
      .map((line) => line.replace(`  ${path.join(root, bad)}: `, ''))
      .sort(),
    [
      `body data-x "{"src":"${cover}"}" ${why}`,
      `body link "/about?image=${cover}" ${why}`,
      'body link "https://site.example/media/none.jpg" leads to no page or file here',
      'body link "https://site.example/none" leads to no page or file here',
      `body link "mailto:a@b.c?body=${cover}" ${why}`,
      `body poster "..${cover}" ${why}`,
      `body poster "https://site.example:443${cover}" ${why}`,
      `body srcSet "${cover} 2x" ${why}`,
      `image "${TRIP}/none.jpg" has no file under media/`,
    ],
  );
});

void test('check:content notes a link that starts with //media/, without failing', (t) => {
  const file = 'content/blog/slashes.mdx';
  t.after(() => {
    fs.rmSync(path.join(root, file));
  });
  write(
    file,
    `---\ntitle: T\ndate: '2024-01-01'\n---\n[a](//media/images/a.jpg) [b](//other.example/media/a.jpg)\n`,
  );
  const { status, stdout, stderr } = runCheck();
  assert.equal(stderr, '');
  assert.equal(status, 0);
  assert.deepEqual(stdout.match(/body link .*/g), [
    'body link "//media/images/a.jpg" leads to a site named "media"; a file here starts with /media/',
  ]);
});
