import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

// Own content tree, so the walk does not depend on how many posts content/ ships.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adjacent-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
fs.mkdirSync(path.join(root, 'blog'));
const posts: Array<[string, string, boolean]> = [
  ['oldest', '2024-01-01', false],
  ['middle', '2024-02-01', false],
  ['unlisted', '2024-02-15', true],
  ['newest', '2024-03-01', false],
];
for (const [slug, date, draft] of posts) {
  fs.writeFileSync(
    path.join(root, 'blog', `${slug}.mdx`),
    `---\ntitle: '${slug}'\ndate: '${date}'\ndraft: ${draft}\ntags: ['T']\nclient: 'PRIVATE'\nnested:\n  note: 'PRIVATE'\ntoc: 'PRIVATE'\n---\n\nBody.\n`,
  );
}
process.env.CONTENT_DIR = root;
const { getAdjacentPosts, getAllPostMeta, getPostBySlug, getPostsByTag } =
  await import('../lib/mdx.ts');

void test('getAdjacentPosts walks the published list in both directions', () => {
  const newest = getAdjacentPosts('newest');
  assert.equal(newest.next, undefined, 'newest post has no newer neighbour');
  assert.equal(newest.prev?.slug, 'middle', 'drafts are skipped');

  const middle = getAdjacentPosts('middle');
  assert.equal(middle.prev?.slug, 'oldest');
  assert.equal(middle.next?.slug, 'newest');

  const oldest = getAdjacentPosts('oldest');
  assert.equal(oldest.prev, undefined, 'oldest post has no older neighbour');
  assert.equal(oldest.next?.slug, 'middle');
});

// The blog list and post links run in the browser, which gets all of `meta`.
void test('post data holds only the fields the site uses', () => {
  const sent = {
    list: getAllPostMeta(),
    tag: getPostsByTag('t'),
    neighbours: getAdjacentPosts('middle'),
    post: getPostBySlug('middle'),
  };
  assert.equal(sent.list.length, 3);
  assert.equal(sent.tag.length, 3);
  assert.doesNotMatch(JSON.stringify(sent), /PRIVATE/);
});

void test('a neighbor is a title and an address, without its cover', () => {
  assert.deepEqual(getAdjacentPosts('middle'), {
    prev: { slug: 'oldest', title: 'oldest' },
    next: { slug: 'newest', title: 'newest' },
  });
});

void test('a post keeps its draft mark and contents setting', () => {
  const write = (slug: string, yaml: string) => {
    fs.writeFileSync(
      path.join(root, 'blog', `${slug}.mdx`),
      `---\ntitle: 'T'\n${yaml}\n---\n`,
    );
    return getPostBySlug(slug)?.meta;
  };
  assert.equal(getPostBySlug('unlisted')?.meta.draft, true);
  assert.equal(write('later', "date: '2999-01-01'")?.draft, true);
  assert.equal(getPostBySlug('middle')?.meta.draft, undefined);

  assert.equal(write('on', "date: '2999-01-01'\ntoc: true")?.toc, true);
  assert.equal(write('off', "date: '2999-01-01'\ntoc: false")?.toc, false);
  assert.equal(getPostBySlug('middle')?.meta.toc, undefined);
});
