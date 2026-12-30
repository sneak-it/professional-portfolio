import './load-tsx.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import sharp from 'sharp';
import nextConfig from '../next.config.ts';
import { replaceKeepingTime } from './replace-file.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'route-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
const at = (name: string) => path.join(root, 'media', name);
fs.mkdirSync(at('folder'), { recursive: true });
process.env.MEDIA_DIR = path.join(root, 'media');
delete process.env.MEDIA_NAME_KEY;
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
    // Next splits the address, then decodes each part.
    {
      params: Promise.resolve({
        path: url.pathname.split('/').slice(2).map(decodeURIComponent),
      }),
    },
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

void test('an ETag is a hash, which hides the size and times of the original', async () => {
  const { headers } = await get('photo.jpg');
  assert.match(headers.get('etag') ?? '', /^"[\w-]{43}"$/);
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
  const lines = () => logged.mock.calls.map((c) => c.arguments.join(' '));
  fs.writeFileSync(at('notes.jpg'), 'private notes');
  fs.writeFileSync(at('half.jpg'), photo.subarray(0, photo.length / 2));
  for (const name of ['notes.jpg', 'half.jpg']) {
    const response = await get(name);
    assert.equal(response.status, 404, name);
    assert.equal(response.body, null, name);
  }
  assert.equal(lines().length, 2);
  assert.match(lines()[0] ?? '', /notes\.jpg": .*unsupported image format/);
  assert.match(lines()[1] ?? '', /half\.jpg": .*premature end/);
});

void test('a damaged photo is opened and logged once, until it changes', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const opened = t.mock.method(fs.promises, 'open');
  const half = photo.subarray(0, photo.length / 2);
  for (const together of [true, false]) {
    const name = `again-${together}.jpg`;
    fs.writeFileSync(at(name), half);
    logged.mock.resetCalls();
    opened.mock.resetCalls();
    if (together)
      await Promise.all(Array.from({ length: 10 }, () => get(name)));
    for (let i = 0; i < 10; i++) assert.equal((await get(name)).status, 404);
    assert.equal(opened.mock.callCount(), 1, name);
    assert.equal(logged.mock.callCount(), 1, name);

    replaceKeepingTime(at(name), photo);
    assert.equal((await get(name)).status, 200, name);
  }
});

void test('a photo the disk fails to give is a 503, and the log says why', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  fs.writeFileSync(at('unread.jpg'), photo);
  for (const step of ['stat', 'open'] as const) {
    for (const code of ['EIO', 'EACCES', 'ESTALE', 'EMFILE']) {
      const error = Object.assign(new Error(code), { code, syscall: step });
      const failing = t.mock.method(fs.promises, step, () =>
        Promise.reject(error),
      );
      const response = await get('unread.jpg');
      failing.mock.restore();
      assert.equal(response.status, 503, `${step} ${code}`);
      assert.equal(response.body, null);
      const line = logged.mock.calls.at(-1)?.arguments.join(' ') ?? '';
      assert.match(line, new RegExp(`unread\\.jpg": ${code}$`));
    }
  }
  assert.equal(logged.mock.callCount(), 8);
  assert.equal((await get('unread.jpg')).status, 200);
});

void test('a line break in an address cannot add a line to the log', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const error = Object.assign(new Error(), { code: 'EACCES', syscall: 'stat' });
  t.mock.method(fs.promises, 'stat', () => Promise.reject(error));
  await get('a%0A[site]%20fake.jpg');
  assert.equal(logged.mock.callCount(), 1);
  assert.doesNotMatch(logged.mock.calls[0]?.arguments.join(' ') ?? '\n', /\n/);
});

void test('an address with no file is a 404 that visitors cannot log', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  for (const address of [
    'photo.jpg?v=2',
    'folder',
    'missing.jpg',
    'photo.jpg/x',
    `${'a'.repeat(300)}.jpg`,
    'a%00.jpg',
  ]) {
    assert.equal((await get(address)).status, 404, address);
  }
  // Deleted after the first look at it.
  const error = Object.assign(new Error(), { code: 'ENOENT', syscall: 'open' });
  fs.writeFileSync(at('brief.jpg'), photo);
  t.mock.method(fs.promises, 'open', () => Promise.reject(error));
  assert.equal((await get('brief.jpg')).status, 404);
  assert.equal(logged.mock.callCount(), 0);
});
