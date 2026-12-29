import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFrontmatter } from '../lib/frontmatter.ts';

void test('parseFrontmatter splits data from content', () => {
  assert.deepEqual(parseFrontmatter('---\ntitle: A\n---\nbody'), {
    data: { title: 'A' },
    content: 'body',
  });
});

void test('parseFrontmatter handles CRLF and a missing trailing newline', () => {
  assert.deepEqual(parseFrontmatter('---\r\ntitle: A\r\n---\r\nbody'), {
    data: { title: 'A' },
    content: 'body',
  });
  assert.deepEqual(parseFrontmatter('---\ntitle: A\n---'), {
    data: { title: 'A' },
    content: '',
  });
});

// No delimiters, or not at the start of the file: it's all content.
void test('parseFrontmatter passes through when there is no frontmatter', () => {
  for (const src of ['', 'just body', 'text\n---\ntitle: A\n---\n']) {
    assert.deepEqual(
      parseFrontmatter(src),
      { data: {}, content: src },
      JSON.stringify(src),
    );
  }
});

// An empty block doesn't match the regex, so the delimiters stay in content.
void test('parseFrontmatter leaves an empty block alone', () => {
  const src = '---\n---\nbody';
  assert.deepEqual(parseFrontmatter(src), { data: {}, content: src });
});

// Scalar YAML parses to a string, so `data[key]` is undefined and the
// required-field check treats it as missing.
void test('parseFrontmatter does not throw on non-object frontmatter', () => {
  const { content } = parseFrontmatter('---\nfoo\n---\nbody');
  assert.equal(content, 'body');
  assert.equal(parseFrontmatter('---\nfoo\n---\nbody').data, 'foo');
});

// Malformed YAML throws; readMdxFile catches and skips the file.
void test('parseFrontmatter throws on malformed YAML', () => {
  assert.throws(() => parseFrontmatter('---\na: [\n---\nbody'));
});

// Both slips are invisible in an editor, so the file looks correct.
void test('parseFrontmatter ignores a byte-order mark and spaces after ---', () => {
  for (const src of [
    '\uFEFF---\ndraft: true\n---\nbody',
    '\uFEFF---\r\ndraft: true\r\n---\r\nbody',
    '--- \ndraft: true\n---\nbody',
    '---\t\r\ndraft: true\r\n---\r\nbody',
  ]) {
    assert.deepEqual(
      parseFrontmatter(src),
      { data: { draft: true }, content: 'body' },
      JSON.stringify(src),
    );
  }
});

void test('parseFrontmatter throws when the closing --- is missing', () => {
  for (const src of [
    '---\ndraft: true\n\nbody\n',
    '\uFEFF--- \r\ndraft: true\r\n\r\nbody\r\n',
    '---\n# note\ntitle: A\n\nbody\n',
    '---\nskills:\n  - A\n',
  ]) {
    assert.throws(() => parseFrontmatter(src), /no closing ---/, src);
  }
});

void test('parseFrontmatter leaves a body that opens with a rule alone', () => {
  for (const src of [
    '---\n\nProse under a rule.\n',
    '---\n\nNote: prose with a colon.\n',
    '---\nProse with no blank line.\n',
    '---\nhttps://example.com\n',
    '---',
  ]) {
    assert.deepEqual(parseFrontmatter(src), { data: {}, content: src }, src);
  }
});
