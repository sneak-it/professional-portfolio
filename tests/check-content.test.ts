import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Runs `check:content` on `files` alone; its errors, without the folder. */
function check(name: string, files: Record<string, string>) {
  const dir = path.join(root, name);
  const media = path.join(dir, 'media');
  for (const [file, text] of Object.entries(files)) {
    const full = path.join(dir, 'content', `${file}.mdx`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  fs.mkdirSync(path.join(media, 'portfolio/photography/trip'), {
    recursive: true,
  });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
  fs.writeFileSync(path.join(media, 'my pic.svg'), svg);
  fs.writeFileSync(path.join(media, 'broken.jpg'), 'text');
  fs.writeFileSync(path.join(media, 'portfolio/photography/trip/1.jpg'), svg);
  const { status, stderr } = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../scripts/check-content.ts', import.meta.url))],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        CONTENT_DIR: path.join(dir, 'content'),
        MEDIA_DIR: media,
      },
    },
  );
  const errors = stderr
    .split('\n')
    .filter((line) => line.startsWith('  '))
    .map((line) => line.trim().replace(`${dir}/content/`, ''));
  assert.equal(status, errors.length > 0 ? 1 : 0, stderr);
  return errors;
}

const POST = "---\ntitle: 'T'\ndate: '2024-01-01'\n---\n";
const META = "title: 'T'\ndescription: 'D'\n";

void test('values the special pages would drop are named', () => {
  assert.deepEqual(
    check('pages', {
      home: '---\neyebrow: [a]\nheadline: 5\nwords: Solutions\nwrods: [a]\n---\n',
      contact: '---\nheading: 5\nhighligth: x\n---\n',
      'not-found':
        '---\ntitle: [a]\nmesage: x\n---\n<Callot>not shown</Callot>',
      about:
        '---\nskills:\n  - { name: S, icon: opps, items: [a] }\n  - { name: S, items: [a] }\ninterests:\n  - { name: I, icon: ops }\n  - { name: I, icon: bot }\n---\n',
    }).sort(),
    [
      'about.mdx: interests entry 1: icon "ops" is not one of server, bot, gamepad, camera, wrench, sprout',
      'about.mdx: skills entry 1: icon "opps" is not one of ops, network, data, business',
      'contact.mdx: heading must be text, not a number (quote it)',
      'contact.mdx: unknown frontmatter key "highligth"',
      'home.mdx: eyebrow must be text, not a list',
      'home.mdx: headline must be text, not a number (quote it)',
      'home.mdx: unknown frontmatter key "wrods"',
      'home.mdx: words must be a list of strings',
      'not-found.mdx: title must be text, not a list',
      'not-found.mdx: unknown frontmatter key "mesage"',
    ],
  );
});

void test('links that lead nowhere are named, wherever they are written', () => {
  assert.deepEqual(
    check('links', {
      home: '[x](/home)',
      contact: '[x](blog/none)',
      about: '<a href="/abuot">x</a>',
      portfolio:
        "---\nsections:\n  photography:\n    note: '[x](/contcat)'\n---\n[not shown](/none)",
      'blog/post': `${POST}[a](/blog/none) [b](none) [c](javascript:x) [d](example.com)
[e](#gone) [f]() [g](/media/none.pdf) [h][ref] [i](/blog/none)

<CoverCard href="/portfolio/none" title="t" sizes="1px" />
<CoverCard title="t" sizes="1px" />

[ref]: /portfolio/open-source/none
`,
      'portfolio/open-source/unsafe': `---\n${META}link: 'javascript:alert(1)'\ngithub: 'not a url'\n---\n`,
      'portfolio/open-source/bare': `---\n${META}link: 'example.com'\n---\n`,
    }).sort(),
    [
      'about.mdx: body link "/abuot" leads to no page or file here',
      'blog/post.mdx: body link "" leads to no page or file here',
      'blog/post.mdx: body link "#gone" matches no heading in this text',
      'blog/post.mdx: body link "/blog/none" leads to no page or file here',
      'blog/post.mdx: body link "/media/none.pdf" leads to no page or file here',
      'blog/post.mdx: body link "/portfolio/none" leads to no page or file here',
      'blog/post.mdx: body link "/portfolio/open-source/none" leads to no page or file here',
      'blog/post.mdx: body link "example.com" leads to no page or file here (another site needs https://)',
      'blog/post.mdx: body link "javascript:x" is not http, https or mailto, so it is not shown as a link',
      'blog/post.mdx: body link "none" leads to no page or file here (another site needs https://)',
      'contact.mdx: body link "blog/none" leads to no page or file here (another site needs https://)',
      'home.mdx: body link "/home" leads to no page or file here',
      'portfolio.mdx: sections.photography.note link "/contcat" leads to no page or file here',
      'portfolio/open-source/bare.mdx: link "example.com" leads to no page or file here (another site needs https://)',
      'portfolio/open-source/unsafe.mdx: github "not a url" leads to no page or file here (another site needs https://)',
      'portfolio/open-source/unsafe.mdx: link "javascript:alert(1)" is not http, https or mailto, so it is not shown as a link',
    ],
  );
});

void test('a photography note is checked on the pages of the galleries too', () => {
  const note = `'[a](/none) [b](../media/my%20pic.svg) [c](/media/my%20pic.svg) ![d](../media/my%20pic.svg)'`;
  const deeper = `, on the page of a gallery: start it with "/"`;
  assert.deepEqual(
    check('note', {
      portfolio: `---\nsections:\n  photography:\n    note: ${note}\n  open-source:\n    note: ${note}\n---\n`,
    }).sort(),
    [
      'portfolio.mdx: sections.open-source.note link "/none" leads to no page or file here',
      `portfolio.mdx: sections.photography.note image "../media/my%20pic.svg" is not a site-relative media path (in a file name, write # as %23, ? as %3F, % as %25)${deeper}`,
      `portfolio.mdx: sections.photography.note link "../media/my%20pic.svg" leads to no page or file here (another site needs https://)${deeper}`,
      'portfolio.mdx: sections.photography.note link "/none" leads to no page or file here',
    ],
  );
});

void test('images and charts a body cannot show are named', () => {
  assert.deepEqual(
    check('bodies', {
      'blog/post': `${POST}![a](/media/none.png) <img src="https://n/a.png" />

<Figure src="/media/broken.jpg" alt="b" />

<Figure alt="no address" />

<CoverCard href="/blog" coverImage="/media/gone.jpg" title="t" sizes="1px" />

<BarChart><Bar label="a" value="lots" /></BarChart>

<BarChart><Bar label="a" value="1" /><Marker after="b" label="m" /></BarChart>
`,
    }).sort(),
    [
      'blog/post.mdx: body image "" is not a site-relative media path (in a file name, write # as %23, ? as %3F, % as %25)',
      'blog/post.mdx: body image "/media/broken.jpg" is damaged, unreadable, too large, or not an image',
      'blog/post.mdx: body image "/media/gone.jpg" has no file under media/',
      'blog/post.mdx: body image "/media/none.png" has no file under media/',
      'blog/post.mdx: body image "https://n/a.png" is not a site-relative media path (in a file name, write # as %23, ? as %3F, % as %25)',
      'blog/post.mdx: chart not drawn: Bar "a": value "lots" is not a number like 380,875 or 12.5',
      'blog/post.mdx: chart not drawn: Marker "m": no bar labelled "b"',
    ],
  );
});

void test('alt text that reaches no photo is named', () => {
  const gallery = (alt: string) => `---\n${META}alt: ${alt}\n---\n`;
  assert.deepEqual(
    check('alt', {
      'portfolio/photography/trip': gallery(
        '\n  1.jpg: Fog\n  2.jpg: Sun\n  "1.JPG": [a]',
      ),
      'portfolio/photography/text': gallery('Fog'),
      // No folder: photographs are not in the repository.
      'portfolio/photography/away': gallery('\n  1.jpg: Fog'),
    }).sort(),
    [
      'portfolio/photography/text.mdx: alt must be nested keys, one per photo',
      'portfolio/photography/trip.mdx: alt "1.JPG" is not a file in media/portfolio/photography/trip',
      'portfolio/photography/trip.mdx: alt "1.JPG" must be text, not a list',
      'portfolio/photography/trip.mdx: alt "2.jpg" is not a file in media/portfolio/photography/trip',
    ],
  );
});

void test('links, images and charts that work raise nothing', () => {
  assert.deepEqual(
    check('good', {
      home: '---\neyebrow: E\nheadline: H\nwords: [a, b]\n---\n[x](/about) [y](blog/post)',
      contact: '---\nheading: H\nhighlight: x\ndescription: D\n---\n[x](/)',
      'not-found': '---\ntitle: T\nmessage: M\n---\n',
      about: '---\nskills:\n  - { name: S, icon: ops, items: [a] }\n---\n',
      portfolio:
        "---\nsections:\n  photography:\n    note: '[x](/contact)'\n---\n",
      'blog/post': `---\ntitle: 'T'\ndate: '2024-01-01'\ntags: [X]\n---\n## Two words

[a](#two-words) [b](#top) [c](/blog/draft#any) [d](draft) [e](/blog?tag=x)
[f](/portfolio/open-source/) [g](/portfolio/open-source/app) [h](/feed.xml)
[i](https://example.com) [j](//example.com) [k](mailto:a@b.c) [l](/media/my%20pic.svg)
<a id="spot">m</a> [n](#spot) note[^1] https://example.com

![o](</media/my pic.svg>) <img src="/media/my%20pic.svg" />

<Figure src="/media/my pic.svg" alt="p" />

<CoverImage src="" alt="" />

<CoverCard href="/blog" title="t" sizes="1px" />

<BarChart><Bar label="a" value="1,000" show /><Marker after="a" label="m" /></BarChart>

\`[in code](/none)\`

{/* [in a comment](/none) */}

[^1]: Text.
`,
      'blog/draft': `---\ntitle: 'T'\ndate: '2024-01-01'\ndraft: true\n---\n`,
      'portfolio/open-source/app': `---\n${META}link: '/blog/post'\ngithub: 'https://github.com/a/b'\n---\n[x](mailto:a@b.c)\n`,
      'portfolio/open-source/none': `---\n${META}link: ''\ngithub:\n---\n`,
      'portfolio/photography/trip': `---\n${META}alt:\n  1.jpg: Fog\n---\n`,
    }),
    [],
  );
});

void test('the sample content has no errors', () => {
  const env = { ...process.env };
  delete env.CONTENT_DIR;
  delete env.MEDIA_DIR;
  const { status, stderr } = spawnSync(
    process.execPath,
    ['scripts/check-content.ts'],
    { encoding: 'utf8', env },
  );
  assert.equal(status, 0, stderr);
});

void test('missing fields, odd dates and tags spelled two ways are named', () => {
  assert.deepEqual(
    check('fields', {
      'blog/a':
        "---\ntitle: ''\ndate: soon\nupdated: 5\ntags: [Next.js, AI, '!!']\n---\n",
      'blog/b': '---\ntitle: T\ntags: [NextJS, ai, 5]\n---\n',
      'blog/c': "---\ntitle: T\ndate: '2024-01-01'\ntags: AI\n---\n",
      'portfolio/open-source/p': '---\ntitle: T\n---\n',
      portfolio:
        '---\nsections:\n  photos: { name: x }\n  photography: x\n  open-source: { nmae: x }\n---\n',
    }).sort(),
    [
      'blog/a.mdx: date "soon" is not a parseable date',
      'blog/a.mdx: missing or empty required field "title"',
      'blog/a.mdx: tag "!!" has no slug-able characters',
      'blog/a.mdx: updated must be a quoted string, got number',
      'blog/b.mdx: missing or empty required field "date"',
      'blog/b.mdx: tags contains a non-string entry',
      'blog/c.mdx: tags must be a list, got string',
      'portfolio.mdx: sections.photography must be nested keys',
      'portfolio.mdx: unknown key "nmae" in sections.open-source',
      'portfolio.mdx: unknown section "photos"',
      'portfolio/open-source/p.mdx: missing or empty required field "description"',
      'tags: "ai" is spelled 2 ways: "AI" (1), "ai" (1)',
      'tags: "next-js" and "nextjs" both reduce to "nextjs" \u2014 pick one spelling',
    ],
  );
});
