import './load-tsx.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import sharp from 'sharp';

// Any name a disk allows must survive the trip into an address and back.
const NAMES = [
  'plain.jpg',
  'two  spaces.jpg',
  ' leading.jpg',
  'hash #1.jpg',
  'fifty%.jpg',
  'literal %25.jpg',
  'dots %2e%2e.jpg',
  'what?x.jpg',
  'a+b & c;d=e,f.jpg',
  "it's (1) [2]!.jpg",
  'über é.jpg',
  'cafe\u0301.jpg',
  '日本 📷.jpg',
  'back\\slash "quote" <b>.jpg',
];

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
delete process.env.MEDIA_NAME_KEY;
process.env.CONTENT_DIR = path.join(root, 'content');
process.env.MEDIA_DIR = path.join(root, 'media');
// The photo route stores its copies under the working directory.
process.chdir(root);

const { GET } = await import('../app/media/[...path]/route.ts');
const { isCanonicalSrc, mediaFilePath } = await import('../lib/image-src.ts');
const { localImageDimensions } = await import('../lib/image.ts');
const { toSlide } = await import('../lib/lightbox.ts');
const { getPhotographyGalleries, getPhotographyGallery } =
  await import('../lib/portfolio.ts');

const SECTION = 'portfolio/photography';

/** A gallery holding one photo per name, each `100 + index` pixels wide. */
async function gallery(slug: string, names: string[]) {
  const entries = path.join(root, 'content', SECTION);
  const photos = path.join(root, 'media', SECTION, slug);
  fs.mkdirSync(entries, { recursive: true });
  fs.mkdirSync(photos, { recursive: true });
  fs.writeFileSync(path.join(entries, `${slug}.mdx`), "---\ntitle: 'T'\n---\n");
  await Promise.all(
    names.map((name, i) =>
      sharp({
        create: { width: 100 + i, height: 50, channels: 3, background: '#c33' },
      })
        .jpeg()
        .toFile(path.join(photos, name)),
    ),
  );
}

/** The photo route's answer, with the address split and decoded as Next does. */
function fetchPhoto(src: string) {
  const url = new URL(src, 'http://n');
  const parts = url.pathname.split('/').slice(2).map(decodeURIComponent);
  return GET(new Request(url), { params: Promise.resolve({ path: parts }) });
}

// Read by every test and changed by none.
await gallery('all', NAMES);
for (const [i, name] of NAMES.entries()) await gallery(`c${i}`, [name]);

void test('a gallery photo loads and downloads whatever its name', async () => {
  const images = (await getPhotographyGallery('all'))?.images ?? [];
  assert.deepEqual(images.map((i) => i.id).sort(), [...NAMES].sort());

  for (const image of images) {
    const { id: name, src } = image;
    assert.ok(isCanonicalSrc(src), `the optimizer accepts ${src}`);
    const response = await fetchPhoto(src);
    assert.equal(response.status, 200, src);
    const { width } = await sharp(await response.bytes()).metadata();
    assert.equal(width, 100 + NAMES.indexOf(name), `${src} is its own photo`);
    assert.deepEqual(toSlide(image).download, { url: src, filename: name });
  }
});

void test('a default cover loads whatever its name', async () => {
  const covers = getPhotographyGalleries().filter((g) => g.slug !== 'all');
  assert.equal(covers.length, NAMES.length);
  for (const { coverImage } of covers) {
    assert.ok(isCanonicalSrc(coverImage), coverImage);
    assert.equal((await fetchPhoto(coverImage)).status, 200, coverImage);
  }
});

void test('an address written by hand is measured in either spelling', async () => {
  const at = (name: string) => `/media/${SECTION}/all/${name}`;
  for (const src of [
    at('two  spaces.jpg'),
    at('two%20%20spaces.jpg'),
    at('über é.jpg'),
    at('%C3%BCber%20%C3%A9.jpg'),
    at('hash%20%231.jpg'),
    at('fifty%25.jpg'),
  ]) {
    assert.ok(isCanonicalSrc(src), src);
    assert.equal((await localImageDimensions(src))?.height, 50, src);
  }
  // Not an address of these files, so not a match on disk either.
  for (const name of ['hash #1.jpg', 'fifty%.jpg', 'what?x.jpg']) {
    assert.equal(mediaFilePath(at(name)), null, name);
  }
});

void test('an encoded address cannot leave media/', async () => {
  // A real photo, since the route refuses anything else wherever it is.
  fs.copyFileSync(
    path.join(root, 'media', SECTION, 'all/plain.jpg'),
    path.join(root, 'secret.jpg'),
  );
  for (const src of [
    '/media/%2e%2e/secret.jpg',
    '/media/..%2Fsecret.jpg',
    '/media/%2e%2e%2fsecret.jpg',
    '/media/x%2F..%2F..%2Fsecret.jpg',
  ]) {
    assert.equal(mediaFilePath(src), null, src);
  }
  for (const parts of [
    ['..', 'secret.jpg'],
    ['../secret.jpg'],
    ['%2e%2e', 'secret.jpg'],
    ['%2e%2e%2fsecret.jpg'],
    ['a\0.jpg'],
  ]) {
    const { status } = await GET(new Request('http://n/media/x'), {
      params: Promise.resolve({ path: parts }),
    });
    assert.equal(status, 404, JSON.stringify(parts));
  }
});
