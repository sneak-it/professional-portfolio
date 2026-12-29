import assert from 'node:assert/strict';
import test from 'node:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { compileMDX } from 'next-mdx-remote/rsc';
import { activeHeading } from '../lib/active-heading.ts';
import { readBody, readTime as minutes } from '../lib/markdown.ts';
import { mdxPlugins } from '../lib/mdx-plugins.ts';

const wordCount = (source: string) => readBody(source).words;
const readTime = (source: string) => minutes(wordCount(source));
const firstParagraph = (source: string) => readBody(source).excerpt;
const headings = (source: string) => readBody(source).headings;

void test('wordCount ignores fenced code', () => {
  const body = 'one two three\n```\nlots of code words here indeed\n```\n';
  assert.equal(wordCount(body), 3);
  assert.equal(wordCount(''), 0);
});

void test('wordCount keeps inline text together and splits blocks', () => {
  assert.equal(wordCount('See [docs](/docs).'), 2);
  assert.equal(wordCount('A **bold**, `code`; *it*.'), 4);
  assert.equal(wordCount('one\n\ntwo\n\n- three\n- four'), 4);
  assert.equal(wordCount('| a | b |\n|---|---|\n| c | d |'), 4);
  assert.equal(wordCount('<Callout>\none\n\ntwo\n</Callout>'), 2);
});

void test('readTime rounds to a minimum of one minute', () => {
  assert.equal(readTime('a few words'), '1 min read');
  assert.equal(readTime(''), '1 min read');
  assert.equal(readTime('word '.repeat(900)), '4 min read');
});

void test('readTime is not inflated by a long code block', () => {
  const body = `short intro\n\n\`\`\`json\n${'"key": "value",\n'.repeat(400)}\`\`\`\n`;
  assert.equal(readTime(body), '1 min read');
});

void test('firstParagraph takes the first prose line', () => {
  assert.equal(
    firstParagraph('# Title\n\nThe first real sentence.\n\nMore.\n'),
    'The first real sentence.',
  );
});

void test('firstParagraph skips structure and fenced code', () => {
  const body = [
    '## Heading',
    '> a quote',
    '| a | b |',
    '- a list item',
    '![an image](/x.png)',
    '<Figure src="/x.png" />',
    '```',
    'code prose-looking line',
    '```',
    'Actual prose.',
  ].join('\n');
  assert.equal(firstParagraph(body), 'Actual prose.');
});

void test('firstParagraph flattens links and emphasis', () => {
  assert.equal(
    firstParagraph('See **the [docs](https://x.dev)** for `more` details.\n'),
    'See the docs for more details.',
  );
});

void test('firstParagraph truncates on a word boundary', () => {
  const long = `${'word '.repeat(60)}end.`;
  const out = firstParagraph(long);
  assert.ok(out.length <= 201, `length ${out.length}`);
  assert.ok(out.endsWith('…'));
  assert.ok(!out.includes('wor…'));
});

void test('firstParagraph returns empty for a body with no prose', () => {
  assert.equal(firstParagraph(''), '');
  assert.equal(firstParagraph('\n\n   \n'), '');
  assert.equal(firstParagraph('<Figure src="/x.png" />\n'), '');
  assert.equal(firstParagraph('```\nonly code\n```\n'), '');
});

void test('headings collects h2 and h3 only, in source order', () => {
  const items = headings(
    '# Title\n\n## One\n\ntext\n\n### Deep\n\n#### Ignored\n\n## Two\n',
  );
  assert.deepEqual(items, [
    { depth: 2, text: 'One', id: 'one' },
    { depth: 3, text: 'Deep', id: 'deep' },
    { depth: 2, text: 'Two', id: 'two' },
  ]);
});

void test('headings ignores hashes inside fenced code', () => {
  assert.deepEqual(headings('```sh\n## not a heading\n```\n\n## Real\n'), [
    { depth: 2, text: 'Real', id: 'real' },
  ]);
});

void test('headings flattens inline markdown the same way the anchor does', () => {
  assert.deepEqual(headings('## The `code` and **bold** bit\n'), [
    { depth: 2, text: 'The code and bold bit', id: 'the-code-and-bold-bit' },
  ]);
  assert.deepEqual(headings('## A [link](/somewhere) here\n'), [
    { depth: 2, text: 'A link here', id: 'a-link-here' },
  ]);
  assert.deepEqual(headings('## Raise __max_connections__ first\n'), [
    {
      depth: 2,
      text: 'Raise max_connections first',
      id: 'raise-max-connections-first',
    },
  ]);
});

void test('headings numbers repeated titles and drops unslugable ones', () => {
  const ids = headings('## Setup\n\n## Setup\n\n## Setup 1\n').map((h) => h.id);
  assert.deepEqual(ids, ['setup', 'setup-1', 'setup-1-1']);
  assert.deepEqual(headings('##Tight\n\n## ***\n'), []);
});

/** Ids of the h2 and h3 the page renders, less the footnote list's own. */
async function renderedIds(source: string): Promise<Array<string | undefined>> {
  const { content } = await compileMDX({
    source,
    components: {
      Callout: ({ children }: { children?: ReactNode }) => children,
      BarChart: () => null,
      Bar: () => null,
    },
    options: { mdxOptions: mdxPlugins(false) },
  });
  return [
    ...renderToStaticMarkup(content).matchAll(/<h[23][^>]* id="([^"]*)"/g),
  ]
    .map((m) => m[1])
    .filter((id) => id !== 'footnote-label');
}

void test('every contents link has its anchor on the page', async () => {
  for (const source of [
    '## Setup\n\n### Notes\n\n## Setup\n\n### Notes\n\n## The `code` [bit](/x)\n\n## Tuning max_connections\n\nA note.[^1]\n\n[^1]: Footnote.\n',
    '## A {/* c */}\n\n## B',
    '## Foot[^1]\n\n[^1]: n',
    '## ![alt](/x.png) Pic',
    '> ## Quoted\n\n- ## In list',
    '<Callout>\n## In callout\n</Callout>',
    '## A &amp; B',
    'Title\n---\n\n## Next',
    '   ## Indented ##',
    '## <b>Bold</b> tag',
    '## a<br />b',
    '## H\\*x',
    '{/*\n## Gone\n*/}\n\n## Real',
    '<form>\n## Dropped\n</form>\n\n## Kept',
    '## Same\n\n> ## Same\n\n## Same',
    '<BarChart>\n<Bar label="a" value="1" />\n\n## Same\n\n</BarChart>\n\n## Same',
  ]) {
    const ids = headings(source).map((h) => h.id);
    assert.notEqual(ids.length, 0, source);
    assert.deepEqual(ids, await renderedIds(source), source);
  }
});

void test('text the page hides never reaches the summary or the contents', () => {
  for (const hidden of [
    '{/* note */}\n',
    '{/*\n## Hidden\nnote\n*/}\n',
    'export const note = "x"\n',
    '[note]:\n  /editorial/draft\n',
    '<button>\nEditorial note\n</button>\n',
    '<script>\nnote\n</script>\n',
    '<Stat label="Views" value="10">note</Stat>\n',
    '<Figure src="/x.png" alt="">\n\nnote\n\n## Hidden\n\n</Figure>\n',
    '<BarChart>\n<Bar label="a" value="1" />\n\nnote\n\n## Hidden\n\n</BarChart>\n',
  ]) {
    assert.deepEqual(
      readBody(`${hidden}\nWelcome.\n\n## Real\n`),
      {
        words: 2,
        excerpt: 'Welcome.',
        headings: [{ depth: 2, text: 'Real', id: 'real' }],
      },
      hidden,
    );
  }
  assert.equal(firstParagraph('Hello {/* note */} there.\n'), 'Hello there.');
});

void test('a body the page cannot show gives no summary and no contents', () => {
  for (const source of [
    '## A\n\nSecret {note\n',
    '## A\n\nn <5\n',
    '## A\n\nSecret\n\n<Callot>x</Callot>\n',
    '## A\n\nSecret\n\n<br>x</br>\n',
  ]) {
    assert.deepEqual(
      readBody(source),
      { words: 0, excerpt: '', headings: [] },
      source,
    );
  }
});

// Tops are px from the viewport top, in document order; the line is 104px.
void test('activeHeading is -1 above the first heading', () => {
  assert.equal(activeHeading([150, 900, 1600], 104, false), -1);
});

void test('activeHeading picks the last heading above the line', () => {
  assert.equal(activeHeading([-400, 40, 600], 104, false), 1);
});

void test('activeHeading counts a heading exactly on the line', () => {
  assert.equal(activeHeading([-300, 104, 700], 104, false), 1);
});

void test('activeHeading picks the last heading at the bottom of the page', () => {
  assert.equal(activeHeading([-1200, -500, 400], 104, true), 2);
});

void test('activeHeading is -1 with no headings', () => {
  assert.equal(activeHeading([], 104, false), -1);
  assert.equal(activeHeading([], 104, true), -1);
});

void test('every heading gets an id that nothing else on the page has', () => {
  const ids = (source: string) => headings(source).map((h) => h.id);
  assert.deepEqual(ids('## 日本語\n\n## 🎉\n\n## Section\n'), [
    'section',
    'section-1',
    'section-2',
  ]);
  // The skip link's target, the phone menu, and the footnotes' own heading.
  assert.deepEqual(
    ids('## Main Content\n\n## Mobile menu\n\n## Footnote label\n'),
    ['main-content-1', 'mobile-menu-1', 'footnote-label-1'],
  );
});
