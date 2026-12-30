import './load-tsx.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import {
  getRewrittenUrl,
  unstable_doesMiddlewareMatch,
  unstable_getResponseFromNextConfig,
} from 'next/experimental/testing/server.js';
import { NextRequest } from 'next/server.js';
import nextConfig from '../next.config.ts';

const { config, proxy } = await import('../proxy.ts');

const media = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-'));
process.env.MEDIA_DIR = media;
delete process.env.MEDIA_NAME_KEY;
after(() => {
  fs.rmSync(media, { recursive: true, force: true });
});
fs.writeFileSync(path.join(media, 'a.jpg'), '');

const get = (path: string) => proxy(new NextRequest(`https://n${path}`));
const image = (src: string) =>
  `/_next/image?w=640&q=75&url=${encodeURIComponent(src)}`;

void test('a page gets a policy whose nonce is new on every response', async () => {
  const responses = await Promise.all(['/', '/blog/x', '/'].map(get));
  const nonces = responses.map(({ headers }) => {
    const policy = headers.get('content-security-policy') ?? '';
    const nonce = /script-src 'self' 'nonce-([^']+)'/.exec(policy)?.[1];
    assert.ok(nonce, policy);
    // Next nonces its own scripts from the request's copies.
    assert.equal(headers.get('x-middleware-request-x-nonce'), nonce);
    assert.equal(
      headers.get('x-middleware-request-content-security-policy'),
      policy,
    );
    assert.deepEqual(policy.split('; '), [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self'",
      "font-src 'self'",
      "connect-src 'self'",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ]);
    return nonce;
  });
  assert.equal(new Set(nonces).size, nonces.length);
});

const passes = async (src: string) => {
  const { headers, status } = await get(image(src));
  const passed = headers.get('x-middleware-next') === '1';
  assert.equal(status, passed ? 200 : 404, src);
  return passed;
};

void test('an image is optimized under its normal address only', async () => {
  assert.equal(await passes('/media/a.jpg'), true);
  for (const src of ['/media/%61.jpg', '/media//a.jpg', '/media/a.jpg#1', '']) {
    assert.equal(await passes(src), false, src);
  }
  assert.equal((await get('/_next/image')).status, 404);
});

void test('a deleted photo is refused, so its stored copy is not served', async () => {
  for (const name of ['gone.jpg', 'été & #1 100%.jpg']) {
    const src = `/media/trip/${encodeURIComponent(name)}`;
    const file = path.join(media, 'trip', name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    assert.equal(await passes(src), true, name);
    fs.rmSync(file);
    assert.equal(await passes(src), false, name);
    fs.rmdirSync(path.dirname(file));
    assert.equal(await passes(src), false, `${name}, folder gone too`);
  }
});

void test('a photo that cannot be checked keeps its stored copy', async (t) => {
  for (const code of ['EIO', 'EACCES', 'ESTALE']) {
    const error = Object.assign(new Error(code), { code });
    const failing = t.mock.method(fs.promises, 'access', () =>
      Promise.reject(error),
    );
    assert.equal(await passes('/media/a.jpg'), true, code);
    // Before the next one: the runner would put this fake back, not the original.
    failing.mock.restore();
  }
});

void test('an address outside media/ is left for Next to refuse', async () => {
  assert.equal(await passes('/no-such-page'), true);
});

void test('the proxy runs on every address that can show a page', () => {
  const runs = (url: string) =>
    unstable_doesMiddlewareMatch({ config, nextConfig, url });
  for (const url of [
    '/',
    '/blog/x',
    '/no-such-page',
    image('/media/a.jpg'),
    // A 404 page, though each looks like the address of a file.
    '/media',
    '/media-kit',
    '/brand/none',
    '/api/none',
    '/favicon.ico/x',
    '/_next/static',
  ]) {
    assert.equal(runs(url), true, url);
  }
  // Neither folder answers with a page, even for a file it does not have.
  for (const url of ['/_next/static/a.js', '/media/a.jpg']) {
    assert.equal(runs(url), false, url);
  }
});

void test('every address carries the fixed security headers', async () => {
  const expected = {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'strict-transport-security': 'max-age=63072000',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'cross-origin-opener-policy': 'same-origin',
  };
  for (const url of ['/', '/no-such-page', '/media/a.jpg', '/api/health']) {
    const { headers } = await unstable_getResponseFromNextConfig({
      url,
      nextConfig,
    });
    for (const [name, value] of Object.entries(expected)) {
      assert.equal(headers.get(name), value, `${name} on ${url}`);
    }
  }
});

void test('request bodies are not held in memory', () => {
  // Next's default is 10 MB each, for every request the proxy runs on.
  assert.equal(nextConfig.experimental?.proxyClientMaxBodySize, '1kb');
});

void test('icon addresses lead to the brand images, which may be cached', async () => {
  for (const [url, to] of [
    ['/favicon.ico', '/brand/icon'],
    ['/apple-touch-icon.png', '/brand/apple-icon'],
  ] as const) {
    const response = await unstable_getResponseFromNextConfig({
      url,
      nextConfig,
    });
    assert.equal(
      new URL(getRewrittenUrl(response) ?? '', 'http://n').pathname,
      to,
    );
    assert.match(response.headers.get('cache-control') ?? '', /s-maxage=86400/);
  }
});
