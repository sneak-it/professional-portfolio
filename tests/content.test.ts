import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  contentDir,
  isDraft,
  list,
  listDir,
  listMdxFiles,
  readMdxFile,
  strings,
  text,
} from '../lib/content.ts';
import { NAME_RULE } from '../lib/slug.ts';
import { replaceKeepingTime } from './replace-file.ts';

// Passing undefined reads the variable, which a developer may have set.
delete process.env.CONTENT_DIR;

void test('list passes arrays through and rejects everything else', () => {
  assert.deepEqual(list([1, 2]), [1, 2]);
  assert.deepEqual(list('nope'), []);
  assert.deepEqual(list(undefined), []);
  assert.deepEqual(list({ 0: 'a' }), []);
});

// The hero's typewriter indexes words[0] unconditionally.
void test('strings drops non-string entries instead of coercing them', () => {
  assert.deepEqual(strings(['a', 2, null, 'b']), ['a', 'b']);
  assert.deepEqual(strings([{ x: 1 }]), []);
  assert.deepEqual(strings('nope'), []);
  assert.deepEqual(strings(undefined), []);
});

void test('text falls back for missing, blank, and non-string values', () => {
  assert.equal(text('hi', 'fb'), 'hi');
  assert.equal(text('', 'fb'), 'fb');
  assert.equal(text('   ', 'fb'), 'fb');
  assert.equal(text(undefined, 'fb'), 'fb');
  assert.equal(text(42, 'fb'), 'fb');
});

void test('listDir is quiet for a missing dir and loud for an unreadable one', () => {
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => errors.push(args);
  try {
    assert.deepEqual(listDir('/nonexistent-content-dir'), []);
    assert.equal(errors.length, 0, 'ENOENT is a designed state, not an error');

    // ENOTDIR stands in for the EACCES an unreadable bind mount produces.
    assert.deepEqual(listDir('lib/content.ts'), []);
    assert.equal(errors.length, 1);
  } finally {
    console.error = original;
  }
});

void test('listMdxFiles drops drafts while readMdxFile still returns them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdx-'));
  try {
    fs.writeFileSync(path.join(dir, 'live.mdx'), '---\ntitle: Live\n---\nbody');
    fs.writeFileSync(
      path.join(dir, 'wip.mdx'),
      '---\ntitle: WIP\ndraft: true\n---\nbody',
    );

    assert.deepEqual(
      listMdxFiles(dir).map((f) => f.slug),
      ['live.mdx'.replace('.mdx', '')],
      'the draft is not listed',
    );
    // Still reachable by slug: that is what makes preview-by-URL work.
    assert.equal(readMdxFile(dir, 'wip')?.data.draft, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

void test('a file whose name cannot be an address is left out and named', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdx-'));
  const dir = path.join(root, 'blog');
  const bad = ['two words', 'café', 'v1.2', 'good.mdx'];
  const logged = t.mock.method(console, 'error', () => undefined);
  try {
    fs.mkdirSync(dir);
    // macOS leaves `._` files on network shares.
    for (const slug of ['good', '._good', ...bad]) {
      fs.writeFileSync(
        path.join(dir, `${slug}.mdx`),
        "---\ntitle: T\ndate: '2026-01-01'\n---\nbody",
      );
    }
    const expected = bad.map((slug) => path.join(dir, `${slug}.mdx`)).sort();

    // Listed on every view, but logged once.
    for (let view = 0; view < 2; view++) {
      assert.deepEqual(
        listMdxFiles(dir).map((f) => f.slug),
        ['good'],
      );
    }
    assert.deepEqual(
      logged.mock.calls.map((call) => String(call.arguments[0])).sort(),
      expected.map((file) => `Skipping MDX file "${file}": ${NAME_RULE}`),
    );

    const { status, stderr } = spawnSync(
      process.execPath,
      ['scripts/check-content.ts'],
      { encoding: 'utf8', env: { ...process.env, CONTENT_DIR: root } },
    );
    assert.equal(status, 1);
    assert.deepEqual(
      stderr.trim().split('\n').slice(1).sort(),
      expected.map((file) => `  ${file}: ${NAME_RULE}`),
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

void test('check:content fails when there is no content folder', () => {
  const { status, stderr } = spawnSync(
    process.execPath,
    ['scripts/check-content.ts'],
    { encoding: 'utf8', env: { ...process.env, CONTENT_DIR: '/no/such' } },
  );
  assert.equal(status, 1);
  assert.match(stderr, /1 error\(s\):\n {2}\/no\/such: ENOENT/);
});

// The parse is cached per (path, mtime), and content/ is a bind mount that
// changes under a running container.
void test('readMdxFile re-reads a file after it changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdx-'));
  const file = path.join(dir, 'post.mdx');
  try {
    fs.writeFileSync(file, '---\ntitle: First\n---\nbody one');
    assert.equal(readMdxFile(dir, 'post')?.data.title, 'First');

    // Explicit mtime: a same-millisecond rewrite needs a distinct key.
    fs.writeFileSync(file, '---\ntitle: Second\n---\nbody two');
    const then = new Date(Date.now() + 2000);
    fs.utimesSync(file, then, then);

    const again = readMdxFile(dir, 'post');
    assert.equal(again?.data.title, 'Second');
    assert.equal(again?.content, 'body two');

    replaceKeepingTime(file, '---\ntitle: Third\n---\nbody three');
    assert.equal(readMdxFile(dir, 'post')?.data.title, 'Third');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A post hidden by mistake is easier to undo than one published by mistake.
void test('isDraft takes any draft value except false or nothing', () => {
  for (const draft of [true, 'true', 'yes', 'ture', 'false', 1, 0, [], {}]) {
    assert.equal(isDraft({ draft }), true, JSON.stringify(draft));
  }
  for (const draft of [false, null, undefined, '']) {
    assert.equal(isDraft({ draft }), false, JSON.stringify(draft));
  }
  assert.equal(isDraft({}), false);
});

void test('isDraft treats a future date as not yet published', () => {
  const year = new Date().getUTCFullYear();
  assert.equal(isDraft({ date: `${year + 5}-01-01` }), true);
  assert.equal(isDraft({ date: `${year - 5}-01-01` }), false);
  // A published post stays published; an explicit draft flag still wins.
  assert.equal(isDraft({ date: `${year - 5}-01-01`, draft: true }), true);
});

void test('isDraft ignores a missing or unparseable date', () => {
  assert.equal(isDraft({ date: 'not a date' }), false);
  assert.equal(isDraft({ date: '' }), false);
  assert.equal(isDraft({ date: 20991231 }), false);
  assert.equal(isDraft({ date: new Date(9e15) }), false);
});

void test('contentDir defaults to ./content and resolves CONTENT_DIR', () => {
  assert.equal(contentDir('', undefined), path.resolve('content'));
  assert.equal(contentDir('blog', ''), path.resolve('content/blog'));
  assert.equal(contentDir('blog', '   '), path.resolve('content/blog'));
  assert.equal(contentDir('blog', ' /srv/site '), '/srv/site/blog');
  assert.equal(contentDir('', '../private'), path.resolve('../private'));
});
