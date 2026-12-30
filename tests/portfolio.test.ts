import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, beforeEach } from 'node:test';
import sharp from 'sharp';
import { replaceKeepingTime } from './replace-file.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
// Each test starts with no content, whatever ran before it.
beforeEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root);
});
delete process.env.MEDIA_NAME_KEY;
process.env.CONTENT_DIR = root;
process.env.MEDIA_DIR = path.join(root, 'media');
const {
  galleryPhotosChanged,
  getPhotographyGalleries,
  getPhotographyGallery,
  getPortfolioPage,
  getProjectItem,
  getProjectItems,
  getSection,
} = await import('../lib/portfolio.ts');

// readMdxFile caches by mtime, so each rewrite moves the mtime forward.
let mtime = Date.now() / 1000;
function writePortfolio(yaml: string) {
  const file = path.join(root, 'portfolio.mdx');
  fs.writeFileSync(file, `---\n${yaml}\n---\n`);
  mtime += 1;
  fs.utimesSync(file, mtime, mtime);
}

void test('sections fall back to folder names and no description', () => {
  assert.deepEqual(getSection('technology-consulting'), {
    slug: 'technology-consulting',
    type: 'project',
    name: 'Technology Consulting',
    description: '',
    note: '',
  });
  assert.equal(getPortfolioPage().description, '');
});

void test('content/portfolio.mdx sets the hub description and section copy', () => {
  writePortfolio(
    "description: 'Hub.'\nsections:\n  photography:\n    name: 'Photos'\n    description: 'Mine.'\n    note: 'Rights.'",
  );
  assert.equal(getPortfolioPage().description, 'Hub.');
  assert.deepEqual(getSection('photography'), {
    slug: 'photography',
    type: 'gallery',
    name: 'Photos',
    description: 'Mine.',
    note: 'Rights.',
  });
  assert.equal(getSection('open-source')?.name, 'Open Source');
});

void test('non-text values and unknown section keys are ignored', () => {
  writePortfolio(
    "sections:\n  photography:\n    name: 2019\n  bogus:\n    name: 'X'",
  );
  assert.equal(getSection('photography')?.name, 'Photography');
  assert.equal(getSection('bogus'), null);
});

void test('galleryPhotosChanged is the day photos were added, not taken', () => {
  const dir = path.join(root, 'media/portfolio/photography/trip');
  const photo = path.join(dir, 'a.jpg');
  const setTime = (file: string, iso: string) => {
    fs.utimesSync(file, new Date(iso), new Date(iso));
  };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(photo, '');
  setTime(photo, '2020-03-01T09:15:00Z');
  setTime(dir, '2020-02-01T18:30:12.345Z');
  const day = new Date('2020-02-01');
  assert.deepEqual(galleryPhotosChanged('trip'), day);

  const added = path.join(dir, 'b.jpg');
  for (const change of [
    () => {
      fs.writeFileSync(added, '');
      setTime(added, '2019-07-04T18:30:12Z');
    },
    () => {
      fs.rmSync(added);
    },
  ]) {
    setTime(dir, '2020-02-01');
    change();
    assert.ok((galleryPhotosChanged('trip') ?? day) > day);
  }
  assert.equal(galleryPhotosChanged('missing'), undefined);
});

// Each hides `draft: true` from the parser, or could.
const meta = "title: 'T'\ndescription: 'd'\ndraft: true";
const drafts: Record<string, string> = {
  correct: `---\n${meta}\n---\nBody.\n`,
  'byte-order-mark': `\uFEFF---\n${meta}\n---\nBody.\n`,
  'trailing-space': `--- \n${meta}\n---\nBody.\n`,
  'never-closed': `---\n${meta}\n\nBody.\n`,
  'never-opened': `${meta}\n---\nBody.\n`,
  'blank-line-first': `\n---\n${meta}\n---\nBody.\n`,
  'four-dashes': `----\n${meta}\n----\nBody.\n`,
  'indented-close': `---\n${meta}\n ---\nBody.\n`,
  'text-above': `# T\n\n---\n${meta}\n---\nBody.\n`,
  'old-mac-lines': `---\r${meta.replaceAll('\n', '\r')}\r---\rBody.\r`,
};

void test('no frontmatter slip publishes a draft project or gallery', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  for (const section of ['open-source', 'photography']) {
    const dir = path.join(root, 'portfolio', section);
    fs.mkdirSync(dir, { recursive: true });
    for (const [slug, source] of Object.entries(drafts)) {
      fs.writeFileSync(path.join(dir, `${slug}.mdx`), source);
    }
    fs.writeFileSync(path.join(dir, 'live.mdx'), "---\ntitle: 'L'\n---\n");
  }

  // `live` proves the listings work at all.
  assert.deepEqual(
    getProjectItems('open-source').map((item) => item.slug),
    ['live'],
  );
  assert.deepEqual(
    getPhotographyGalleries().map((item) => item.slug),
    ['live'],
  );
  // At its own address a draft is a marked preview, or nothing.
  for (const slug of Object.keys(drafts)) {
    for (const item of [
      getProjectItem('open-source', slug),
      await getPhotographyGallery(slug),
    ]) {
      assert.ok(item === null || item.draft === true, slug);
    }
  }
  // The slips an editor does not show still leave the preview working.
  for (const slug of ['correct', 'byte-order-mark', 'trailing-space']) {
    assert.equal(getProjectItem('open-source', slug)?.title, 'T', slug);
  }
});

void test('a project button needs a link that is safe to follow', () => {
  const dir = path.join(root, 'portfolio/open-source');
  const project = (link: string) => {
    fs.writeFileSync(
      path.join(dir, 'linked.mdx'),
      `---\ntitle: T\nlink: ${JSON.stringify(link)}\ngithub: ${JSON.stringify(link)}\n---\n`,
    );
    mtime += 1;
    fs.utimesSync(path.join(dir, 'linked.mdx'), mtime, mtime);
    return getProjectItem('open-source', 'linked');
  };
  fs.mkdirSync(dir, { recursive: true });
  for (const link of ['https://example.com', '/blog/x', 'mailto:a@b.c']) {
    const item = project(link);
    assert.equal(item?.link, link);
    assert.equal(item.github, link);
    assert.equal(item.linkLabel, 'Visit Site');
  }
  for (const link of ['javascript:alert(1)', 'java\nscript:x', 'data:,x', '']) {
    const item = project(link);
    assert.ok(item);
    assert.equal(item.link, undefined, link);
    assert.equal(item.github, undefined, link);
    assert.equal(item.linkLabel, undefined, link);
  }
});

void test('projects and galleries are listed newest first', () => {
  const dates = { a: '2024-01-02', b: '2024-01-03', c: '2024-01-01' };
  for (const section of ['open-source', 'photography']) {
    const dir = path.join(root, 'portfolio', section);
    fs.mkdirSync(dir, { recursive: true });
    for (const [slug, date] of Object.entries(dates)) {
      fs.writeFileSync(
        path.join(dir, `${slug}.mdx`),
        `---\ntitle: T\ndate: '${date}'\n---\n`,
      );
    }
  }
  for (const items of [
    getProjectItems('open-source'),
    getPhotographyGalleries(),
  ]) {
    assert.deepEqual(
      items.map((item) => item.slug),
      ['b', 'a', 'c'],
    );
  }
});

void test('gallery photos are in order, described, and less any that is damaged', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const entries = path.join(root, 'portfolio/photography');
  const photos = path.join(root, 'media/portfolio/photography/walk');
  fs.mkdirSync(entries, { recursive: true });
  fs.mkdirSync(photos, { recursive: true });
  fs.writeFileSync(
    path.join(entries, 'walk.mdx'),
    '---\ntitle: Walk\nalt:\n  IMG_2.jpg: Fog\n  IMG_3.jpg: 5\n---\n',
  );
  const photo = await sharp({
    create: { width: 9, height: 6, channels: 3, background: '#c33' },
  })
    .png({ compressionLevel: 0 })
    .toBuffer();
  for (const n of [10, 2, 3]) {
    fs.writeFileSync(path.join(photos, `IMG_${n}.jpg`), photo);
  }
  fs.writeFileSync(path.join(photos, 'IMG_1.jpg'), 'not a photo');
  // Its header is intact, as after an interrupted copy.
  fs.writeFileSync(path.join(photos, 'IMG_4.jpg'), photo.subarray(0, -80));

  const gallery = await getPhotographyGallery('walk');
  assert.match(gallery?.coverImage ?? '', /IMG_2\.jpg$/);
  assert.deepEqual(
    gallery?.images.map(({ id, alt }) => [id, alt]),
    [
      ['IMG_2.jpg', 'Fog'],
      ['IMG_3.jpg', 'Walk, photo 2 of 3'],
      ['IMG_10.jpg', 'Walk, photo 3 of 3'],
    ],
  );
  assert.equal(logged.mock.callCount(), 2);

  // Known by now, so another ten visits neither open nor log them.
  const opened = t.mock.method(fs.promises, 'readFile');
  await Promise.all(
    Array.from({ length: 10 }, () => getPhotographyGallery('walk')),
  );
  assert.equal(logged.mock.callCount(), 2);
  assert.equal(opened.mock.callCount(), 0);

  replaceKeepingTime(path.join(photos, 'IMG_4.jpg'), photo);
  assert.equal((await getPhotographyGallery('walk'))?.images.length, 4);
});

void test('a damaged photo is checked once by simultaneous visits, and a disk error is not remembered', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const entries = path.join(root, 'portfolio/photography');
  const photos = path.join(root, 'media/portfolio/photography/busy');
  fs.mkdirSync(entries, { recursive: true });
  fs.mkdirSync(photos, { recursive: true });
  fs.writeFileSync(path.join(entries, 'busy.mdx'), '---\ntitle: Busy\n---\n');
  const photo = await sharp({
    create: { width: 9, height: 6, channels: 3, background: '#c33' },
  })
    .png({ compressionLevel: 0 })
    .toBuffer();
  fs.writeFileSync(path.join(photos, 'cut.png'), photo.subarray(0, -80));
  fs.writeFileSync(path.join(photos, 'text.png'), 'not a photo');
  fs.writeFileSync(path.join(photos, 'whole.png'), photo);
  const visit = async () =>
    (await getPhotographyGallery('busy'))?.images.map(({ id }) => id);

  const error = Object.assign(new Error('EIO'), {
    code: 'EIO',
    syscall: 'read',
  });
  const failing = t.mock.method(fs.promises, 'readFile', () =>
    Promise.reject(error),
  );
  assert.deepEqual(await visit(), []);
  failing.mock.restore();
  assert.equal(logged.mock.callCount(), 3);
  logged.mock.resetCalls();

  const read = t.mock.method(fs.promises, 'readFile');
  const lists = await Promise.all(Array.from({ length: 10 }, visit));
  for (const list of lists) assert.deepEqual(list, ['whole.png']);
  const opened = read.mock.calls.map(({ arguments: [file] }) =>
    path.basename(file as string),
  );
  assert.deepEqual(opened.sort(), ['cut.png', 'text.png', 'whole.png']);
  const lines = logged.mock.calls
    .map((call) => call.arguments.join(' '))
    .sort();
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? '', /cut\.png"/);
  assert.match(lines[1] ?? '', /text\.png"/);
});
