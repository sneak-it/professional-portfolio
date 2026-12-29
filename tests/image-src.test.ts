import assert from 'node:assert/strict';
import test from 'node:test';
import { isCanonicalSrc } from '../lib/image-src.ts';

void test('accepts each spelling a page can emit', () => {
  for (const src of [
    '/media/a.jpg',
    '/media/my photo, v2.jpg',
    '/media/my%20photo,%20v2.jpg',
    '/media/my%20photo%2C%20v2.jpg',
    '/media/a & b [1].jpg',
    '/media/a%20&%20b%20%5B1%5D.jpg',
    '/media/über uns.jpg',
    '/media/%C3%BCber%20uns.jpg',
    '/media/c%20%231.jpg',
    '/media/100%25.jpg',
  ]) {
    assert.equal(isCanonicalSrc(src), true, src);
  }
});

void test('refuses every other spelling of the same photo', () => {
  for (const src of [
    '',
    '/media/a.jpg#1',
    '/media/a.jpg?',
    '/media/a.jpg/',
    '/media/a.jpg ',
    ' /media/a.jpg',
    '/media//a.jpg',
    '/media/./a.jpg',
    '/media/x/../a.jpg',
    '/media/x/%2e%2e/a.jpg',
    '/media/x%2F..%2Fa.jpg',
    '/media%2Fa.jpg',
    '/media/%61.jpg',
    '/media/a%2Ejpg',
    '/media/%c3%bcber.jpg',
    '/me\tdia/a.jpg',
    '/media\\a.jpg',
    '/media/%',
    '//n/media/a.jpg',
    'http://n/media/a.jpg',
  ]) {
    assert.equal(isCanonicalSrc(src), false, JSON.stringify(src));
  }
});
