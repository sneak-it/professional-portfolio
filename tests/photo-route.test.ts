import './load-tsx.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import sharp from 'sharp';
import nextConfig from '../next.config.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'route-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
const at = (name: string) => path.join(root, 'media', name);
fs.mkdirSync(at('folder'), { recursive: true });
process.env.MEDIA_DIR = path.join(root, 'media');
// The photo route stores its copies under the working directory.
process.chdir(root);

const { GET } = await import('../app/media/[...path]/route.ts');

const photo = await sharp({
  create: { width: 60, height: 40, channels: 3, background: '#c33' },
})
  .withExifMerge({ IFD0: { Artist: 'private' } })
  .jpeg()
  .toBuffer();
fs.writeFileSync(at('photo.jpg'), photo);
fs.writeFileSync(
  at('drawing.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>',
);

function get(address: string, etag?: string) {
  const url = new URL(address, 'http://n/media/');
  return GET(
    new Request(url, { headers: etag ? { 'If-None-Match': etag } : {} }),
    { params: Promise.resolve({ path: [path.basename(url.pathname)] }) },
  );
}

void test('an image is sent without metadata, cacheable and sandboxed', async () => {
  for (const [name, type] of [
    ['photo.jpg', 'image/jpeg'],
    ['drawing.svg', 'image/svg+xml'],
  ] as const) {
    const { status, headers } = await get(name);
    assert.equal(status, 200, name);
    assert.equal(headers.get('content-type'), type);
    // As long as the optimizer keeps its own copy.
    assert.match(
      headers.get('cache-control') ?? '',
      new RegExp(`^public, .*s-maxage=${nextConfig.images?.minimumCacheTTL},`),
    );
    // An SVG opened on its own is a document that could run scripts.
    const policy = headers.get('content-security-policy') ?? '';
    assert.match(policy, /^default-src 'none';.*; sandbox$/);
    assert.doesNotMatch(policy, /script-src|allow-/);
  }
  assert.ok((await sharp(photo).metadata()).exif, 'the original has metadata');
  const sent = await (await get('photo.jpg')).bytes();
  assert.equal((await sharp(sent).metadata()).exif, undefined);
});

void test('a photo is sent again only after it changes', async () => {
  const first = await get('photo.jpg');
  const etag = first.headers.get('etag') ?? '';
  const same = await get('photo.jpg', etag);
  assert.equal(same.status, 304);
  assert.equal(same.body, null);
  // A cache updates its stored headers from these.
  for (const name of ['etag', 'cache-control', 'content-security-policy']) {
    assert.ok(same.headers.get(name), name);
    assert.equal(same.headers.get(name), first.headers.get(name), name);
  }
  // Caches may mark a label as weak, or send several.
  for (const labels of [`W/${etag}`, `"old", W/${etag}`]) {
    assert.equal((await get('photo.jpg', labels)).status, 304, labels);
  }
  const longer = `"1${etag.slice(1)}`;
  assert.equal((await get('photo.jpg', longer)).status, 200, longer);

  fs.utimesSync(at('photo.jpg'), 1, 1);
  const changed = await get('photo.jpg', etag);
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('etag'), etag);
});

for (const stored of [true, false]) {
  void test(`a photo replaced during a request has its own ETag, stored copy: ${stored}`, async (t) => {
    const name = `swap-${stored}.jpg`;
    fs.writeFileSync(at(name), photo);
    if (stored) await get(name);

    const { readdir } = fs.promises;
    t.mock.method(
      fs.promises,
      'readdir',
      async (dir: string) => {
        const names = await readdir(dir).catch((): string[] => []);
        // Another request stores the new photo, which removes the old copy.
        fs.writeFileSync(at(name), await sharp(photo).resize(30).toBuffer());
        for (const old of names) fs.rmSync(path.join(dir, old));
        return names;
      },
      { times: 1 },
    );
    const swapped = await get(name);
    assert.equal(swapped.status, 200);
    assert.equal((await sharp(await swapped.bytes()).metadata()).width, 30);
    const etag = swapped.headers.get('etag') ?? '';
    assert.equal((await get(name, etag)).status, 304);
  });
}

void test('a file that cannot be stripped is never sent', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  fs.writeFileSync(at('notes.jpg'), 'private notes');
  fs.writeFileSync(at('half.jpg'), photo.subarray(0, photo.length / 2));
  for (const name of ['notes.jpg', 'half.jpg']) {
    const response = await get(name);
    assert.equal(response.status, 404, name);
    assert.equal(response.body, null, name);
  }
  assert.equal(logged.mock.callCount(), 2);
});

void test('a query string, a folder and a missing file get a 404', async () => {
  for (const address of ['photo.jpg?v=2', 'folder', 'missing.jpg']) {
    assert.equal((await get(address)).status, 404, address);
  }
});
