import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'posts-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
fs.mkdirSync(path.join(root, 'blog'));
const write = (slug: string, text: string) => {
  fs.writeFileSync(path.join(root, 'blog', `${slug}.mdx`), text);
};
process.env.CONTENT_DIR = root;
const { getAdjacentPosts, getAllPostMeta, getPostsByTag, getTags } =
  await import('../lib/mdx.ts');

write('a', "---\ntitle: A\ndate: '2024-01-01'\ntags: [ai, Zed]\n---\n");
write('b', "---\ntitle: B\ndate: '2024-01-02'\ntags: [AI, ai, '!!']\n---\n");
write(
  'wip',
  "---\ntitle: C\ndate: '2024-01-03'\ndraft: true\ntags: [Ai, Wip]\n---\n",
);

const slugs = (posts: Array<{ slug: string }>) => posts.map((p) => p.slug);

void test('tags are counted once per post, under the newest spelling', () => {
  assert.deepEqual(getTags(), [
    { name: 'AI', slug: 'ai', count: 2 },
    { name: 'Zed', slug: 'zed', count: 1 },
  ]);
  assert.deepEqual(slugs(getPostsByTag('ai')), ['b', 'a']);
});

void test('an unknown tag has no posts, and an unlisted post no neighbors', () => {
  for (const tag of ['none', 'wip']) assert.deepEqual(getPostsByTag(tag), []);
  for (const slug of ['none', 'wip'])
    assert.deepEqual(getAdjacentPosts(slug), {});
});

void test('a post whose frontmatter was not recognized is not published', (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  // No opening ---, so `draft: true` was never read.
  write('slip', "title: D\ndate: '2024-01-04'\ndraft: true\n---\nBody.\n");
  assert.deepEqual(slugs(getAllPostMeta()), ['b', 'a']);
  assert.match(String(logged.mock.calls[0]?.arguments[0]), /slip\.mdx/);
});
