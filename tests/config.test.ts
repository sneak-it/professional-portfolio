import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import nextConfig from '../next.config.ts';
import { BACKGROUND } from '../lib/brand.ts';
import { MAX_EDGE } from '../lib/media.ts';

void test('a page size that is not a positive whole number is ignored', async () => {
  for (const [raw, size] of [
    ['5', 5],
    ['0', 3],
    ['-2', 3],
    ['2.5', 3],
    ['x', 3],
  ] as const) {
    process.env.BLOG_POSTS_PER_PAGE = raw;
    const config = (await import(`../lib/config.ts?${raw}`)) as {
      BLOG_POSTS_PER_PAGE: number;
    };
    assert.equal(config.BLOG_POSTS_PER_PAGE, size, raw);
  }
});

void test('the browser bar has the page background of globals.css', () => {
  const css = fs.readFileSync('app/globals.css', 'utf8');
  const colors = css.matchAll(/^ {2}--background: (#\w+);/gm);
  assert.deepEqual(
    [...colors].map((m) => m[1]),
    [BACKGROUND.light, BACKGROUND.dark],
  );
});

void test('photos are served as large as the largest optimized width', () => {
  assert.equal(MAX_EDGE, Math.max(...(nextConfig.images?.deviceSizes ?? [])));
});

void test('the optimizer takes only media/, which strips metadata', () => {
  assert.deepEqual(nextConfig.images?.localPatterns, [
    { pathname: '/media/**', search: '' },
  ]);
});
