import './load-tsx.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, type TestContext } from 'node:test';
import { createElement, type ElementType, type ReactNode } from 'react';
import { prerender } from 'react-dom/static';
import sharp from 'sharp';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'render-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
process.env.CONTENT_DIR = root;
process.env.MEDIA_DIR = path.join(root, 'media');

const { readBody } = await import('../lib/markdown.ts');
const { CachedMDX, mdxComponents } =
  await import('../components/MDXComponents.tsx');
const { default: JsonLd } = await import('../components/JsonLd.tsx');
const { BLOCKED_TAGS } = await import('../lib/harden.ts');

const FALLBACK = 'This text could not be displayed.';

/** Server HTML. Rejects where the live page would be a 500. */
async function html(node: ReactNode): Promise<string> {
  const errors: unknown[] = [];
  const { prelude } = await prerender(node, {
    onError: (e) => void errors.push(e),
  });
  const out = await new Response(prelude).text();
  if (errors.length > 0) throw errors[0];
  return out;
}

const body = (source: string, file = 'blog/x.mdx') =>
  html(createElement(CachedMDX, { source, page: '/blog/x', file }));

/** Silences console.error and returns the messages it got. */
function logged(t: TestContext): () => string[] {
  const { mock } = t.mock.method(console, 'error', () => undefined);
  return () => mock.calls.map((call) => String(call.arguments[0]));
}

// Enough for any component to render; each ignores what it doesn't know.
const PROPS = {
  src: '/media/x.svg',
  alt: 'a',
  href: '/x',
  title: 't',
  label: 'l',
  value: '1',
  date: '2026-01-01',
  after: 'l',
  chart: 'flowchart LR',
  coverImage: '/media/x.svg',
  sizes: '1px',
};
const ATTRS = Object.entries(PROPS)
  .map(([key, value]) => `${key}="${value}"`)
  .join(' ');

// The Mdx* aliases are what lib/harden.ts turns <a> and <img> into.
const authored = Object.entries(mdxComponents).filter(([name]) =>
  /^(?!Mdx)[A-Z]/.test(name),
);

for (const [name, component] of authored) {
  void test(`<${name}>: only text the page shows is derived from it`, async (t) => {
    logged(t);
    // The component decides; one that throws on children can't show them.
    const shown = await html(
      createElement(component as ElementType, PROPS, 'MARK'),
    ).then(
      (out) => out.includes('MARK'),
      () => false,
    );

    const inline = `<${name} ${ATTRS}>MARK</${name}>\n\nAfter.\n`;
    const page = await body(inline);
    assert.ok(!page.includes(FALLBACK), 'add it to COMPONENT_NAMES');
    assert.ok(page.includes('After.'));
    assert.equal(page.includes('MARK'), shown, 'page');
    assert.equal(readBody(inline).excerpt.includes('MARK'), shown, 'excerpt');

    const block = `<${name} ${ATTRS}>\n\nMARK\n\n## Same\n\n</${name}>\n\n## Same\n`;
    const anchors = (await body(block)).matchAll(/<h2[^>]* id="([^"]*)"/g);
    assert.deepEqual(
      readBody(block).headings.map((h) => h.id),
      [...anchors].map((m) => m[1]),
      'contents',
    );
  });
}

void test('a slip React would throw on leaves the rest of the page', async (t) => {
  logged(t);
  for (const slip of [
    '<CoverCard title="t" />',
    '<Surface as="zz z">x</Surface>',
    '<Surface as>x</Surface>',
    '<div style="color:red">x</div>',
    '<Figure src="/media/x.svg" alt="a">caption</Figure>',
    '<Figure src="/media/none.jpg" alt="a">caption</Figure>',
  ]) {
    const page = await body(`${slip}\n\nRest.`);
    assert.ok(page.includes('Rest.'), slip);
  }
});

void test('a broken body becomes one line, logged once for each file', async (t) => {
  const log = logged(t);
  for (const file of ['blog/a.mdx', 'blog/b.mdx', 'blog/a.mdx']) {
    assert.equal(await body('I <3 this', file), `<p>${FALLBACK}</p>`);
  }
  const from = log().map((line) => /of "(.*?)"/.exec(line)?.[1]);
  assert.deepEqual(from, [
    path.join(root, 'blog/a.mdx'),
    path.join(root, 'blog/b.mdx'),
  ]);
});

const META = "---\ntitle: 'T'\ndescription: 'd'\ndate: '2026-01-01'\n---\n";
const NOTES = [
  '---',
  'sections:',
  '  open-source:',
  "    note: 'I <3 it'",
  '  photography:',
  "    note: 'I <3 it'",
  '---',
  '',
].join('\n');

for (const [page, params, file, text, field = 'body'] of [
  ['page', {}, 'home.mdx', 'I <3 it'],
  ['about/page', {}, 'about.mdx', 'I <3 it'],
  ['contact/page', {}, 'contact.mdx', 'I <3 it'],
  ['blog/[slug]/page', { slug: 'p' }, 'blog/p.mdx', `${META}I <3 it`],
  [
    'portfolio/[section]/[slug]/page',
    { section: 'open-source', slug: 'p' },
    'portfolio/open-source/p.mdx',
    `${META}I <3 it`,
  ],
  [
    'portfolio/[section]/page',
    { section: 'open-source' },
    'portfolio.mdx',
    NOTES,
    'sections.open-source.note',
  ],
  [
    'portfolio/[section]/[slug]/page',
    { section: 'photography', slug: 'g' },
    'portfolio.mdx',
    NOTES,
    'sections.photography.note',
  ],
] as const) {
  void test(`app/${page} survives a broken ${field} and names ${file}`, async (t) => {
    const log = logged(t);
    const write = (name: string, content: string) => {
      const full = path.join(root, name);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };
    write('portfolio/photography/g.mdx', META);
    write(file, text);

    const { default: Page } = (await import(`../app/${page}.tsx`)) as {
      default: ElementType;
    };
    const out = await html(
      createElement(Page, { params: Promise.resolve(params) }),
    );
    assert.ok(out.includes(FALLBACK));
    const line = `Cannot render ${field} of "${path.join(root, file)}": `;
    assert.ok(
      log().some((entry) => entry.startsWith(line)),
      log().join('\n'),
    );
  });
}

void test('a draft preview asks search engines to skip it', async () => {
  for (const [page, dir, params] of [
    ['blog/[slug]/page', 'blog', {}],
    [
      'portfolio/[section]/[slug]/page',
      'portfolio/open-source',
      { section: 'open-source' },
    ],
    [
      'portfolio/[section]/[slug]/page',
      'portfolio/photography',
      { section: 'photography' },
    ],
  ] as const) {
    const { generateMetadata } = (await import(`../app/${page}.tsx`)) as {
      generateMetadata: (props: object) => Promise<{ robots?: unknown }>;
    };
    const robots = async (slug: string, meta: string) => {
      const file = path.join(root, dir, `${slug}.mdx`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, meta);
      const props = { params: Promise.resolve({ ...params, slug }) };
      return (await generateMetadata(props)).robots;
    };
    const skip = { index: false, follow: false };
    assert.equal(await robots('live', META), undefined, dir);
    assert.deepEqual(
      await robots('wip', META.replace(/---\n$/, 'draft: true\n---\n')),
      skip,
      dir,
    );
    assert.deepEqual(
      await robots('later', META.replace('2026-01-01', '2999-01-01')),
      skip,
      dir,
    );
  }
});

void test('a body in use stays compiled, and one read once is let go', async () => {
  const read = (n: number) =>
    CachedMDX({
      source: `Body ${n}`,
      page: '/blog/many',
      file: 'blog/many.mdx',
    });
  const popular = await read(0);
  const once = await read(1);
  for (let n = 2; n <= 200; n++) {
    await read(n);
    assert.equal(await read(0), popular, `recompiled after ${n} others`);
  }
  assert.notEqual(await read(1), once);
});

void test('a link in a body is dropped or hardened, however it is written', async () => {
  const link = async (source: string) =>
    /<a [^>]*>/.exec(await body(source))?.[0];
  for (const href of ['javascript:alert(1)', 'data:text/html,x']) {
    assert.equal(await link(`[x](${href})`), undefined, href);
    assert.equal(await link(`<a href="${href}">x</a>`), undefined, href);
  }
  for (const source of [
    '[x](https://a.com)',
    '[x](//a.com)',
    '<a href="https://a.com" rel="opener" target="_self">x</a>',
  ]) {
    const tag = (await link(source)) ?? '';
    assert.deepEqual(tag.match(/ (rel|target)="[^"]*"/g)?.sort(), [
      ' rel="noopener"',
      ' target="_blank"',
    ]);
  }
  assert.doesNotMatch((await link('[x](/about)')) ?? 'none', /target=|none/);
});

void test('an image from another site is left out', async () => {
  for (const source of [
    '![x](https://a.com/x.png)',
    '<img src="//a.com/x.png" />',
    '<img src="/\\a.com/x.png" />',
    '<Figure src="/\\a.com/x.png" alt="a" />',
    '<Figure src="https://a.com/x.png" alt="x" />',
  ]) {
    assert.doesNotMatch(await body(source), /<img/, source);
  }
});

void test('a photo opens the lightbox, unless it is inside a link', async () => {
  fs.mkdirSync(path.join(root, 'media'), { recursive: true });
  await sharp({
    create: { width: 9, height: 6, channels: 3, background: '#c33' },
  }).toFile(path.join(root, 'media/p.jpg'));
  const figure = '<Figure src="/media/p.jpg" alt="x" />';
  const image = '<img src="/media/p.jpg" alt="x" />';

  for (const [source, opens] of [
    ['![x](/media/p.jpg)', true],
    [image, true],
    [figure, true],
    ['[![x](/media/p.jpg)](/about)', false],
    ['[*![x](/media/p.jpg)*](https://a.com)', false],
    [`<a href="/about">${image}</a>`, false],
    [`<a href="/about">${figure}</a>`, false],
  ] as const) {
    const page = await body(source);
    assert.match(page, /<img/, source);
    // One link each: the photo's own, or the one around it.
    assert.equal(page.match(/<a /g)?.length, 1, source);
    assert.equal(page.includes('data-lightbox'), opens, source);
  }
});

void test('code in a body never runs', async () => {
  const page = await body('Sum {40 + 2}.\n\n<p title={"4" + "2"}>x</p>');
  assert.match(page, /Sum/);
  assert.doesNotMatch(page, /42/);
});

void test('a blocked tag has no component to render it', async () => {
  for (const tag of BLOCKED_TAGS) {
    const component = mdxComponents[tag as 'input'] as ElementType;
    assert.equal(await html(createElement(component)), '', tag);
  }
});

void test('text in structured data cannot end its script', async () => {
  const data = { name: '</script><script>alert(1)</script><!--' };
  const [, json = '', rest] =
    /^<script[^>]*>(.*?)<\/script>(.*)$/s.exec(
      await html(createElement(JsonLd, { data })),
    ) ?? [];
  assert.deepEqual(JSON.parse(json), data);
  assert.equal(rest, '');
});
