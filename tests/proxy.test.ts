import './load-tsx.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server.js';
import { NextRequest } from 'next/server.js';
import nextConfig from '../next.config.ts';

const { config, proxy } = await import('../proxy.ts');

const get = (path: string) => proxy(new NextRequest(`https://n${path}`));
const image = (src: string) =>
  `/_next/image?w=640&q=75&url=${encodeURIComponent(src)}`;

void test('a page gets a policy whose nonce is new on every response', () => {
  const nonces = ['/', '/blog/x', '/'].map((path) => {
    const { headers } = get(path);
    const policy = headers.get('content-security-policy') ?? '';
    const nonce = /script-src 'self' 'nonce-([^']+)'/.exec(policy)?.[1];
    assert.ok(nonce, policy);
    // Next nonces its own scripts from the request's copy.
    assert.equal(headers.get('x-middleware-request-x-nonce'), nonce);
    for (const rule of ["default-src 'self'", "frame-ancestors 'none'"]) {
      assert.ok(policy.includes(rule), rule);
    }
    return nonce;
  });
  assert.equal(new Set(nonces).size, nonces.length);
});

void test('an image is optimized under its normal address only', () => {
  const passed = get(image('/media/a.jpg'));
  assert.equal(passed.headers.get('x-middleware-next'), '1');
  for (const src of ['/media/%61.jpg', '/media//a.jpg', '/media/a.jpg#1', '']) {
    assert.equal(get(image(src)).status, 404, src);
  }
  assert.equal(get('/_next/image').status, 404);
});

void test('the proxy runs on pages and optimized images, not on other files', () => {
  const runs = (url: string) =>
    unstable_doesMiddlewareMatch({ config, nextConfig, url });
  for (const url of ['/', '/blog/x', '/no-such-page', image('/media/a.jpg')]) {
    assert.equal(runs(url), true, url);
  }
  for (const url of ['/_next/static/a.js', '/media/a.jpg', '/api/health']) {
    assert.equal(runs(url), false, url);
  }
});

void test('request bodies are not held in memory', () => {
  // Next's default is 10 MB each, for every request the proxy runs on.
  assert.equal(nextConfig.experimental?.proxyClientMaxBodySize, '1kb');
});
