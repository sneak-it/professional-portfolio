import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { serialize } from 'next-mdx-remote/serialize';
import { mdxPlugins, mdxProblem } from '../lib/mdx-plugins.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bodies-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Why `source` does not compile, or null if it does. */
async function reason(source: string): Promise<string | null> {
  try {
    await serialize(source, { mdxOptions: mdxPlugins(false) });
    return null;
  } catch (e) {
    return mdxProblem(e, source, '');
  }
}

void test('a typo is refused, with the reason and none of the text around it', async () => {
  for (const [source, why] of [
    ['I <3 photography', /^Unexpected character `3`/],
    ['Set {a: b} here', /^Could not parse expression/],
    ['{/* SECRET */}\n\n<Callout>\nopen', /^Expected a closing tag/],
    ['{/* SECRET */}\n\n<Callot>x</Callot>', /^Unknown component `<Callot>`$/],
    ['<Card.Title>x</Card.Title>', /^Unknown component `<Card.Title>`$/],
    ['export const Note = 1\n\n<Note />', /^Unknown component `<Note>`$/],
    ['<BR />', /^Unknown component `<BR>`$/],
    ['<br>x</br>', /^`<br>` cannot hold content$/],
  ] as const) {
    const got = await reason(source);
    assert.match(got ?? 'compiled', why);
    assert.doesNotMatch(got ?? '', /SECRET/);
  }
});

void test('valid bodies compile', async () => {
  for (const source of [
    '',
    'I \\<3 \\{braces\\} and `<Callot>` in code',
    '<Callout>x</Callout>\n\n<details><summary>s</summary>x</details>',
    '<>x</>',
    '```mermaid\nflowchart LR\n  A --> B\n```',
    // Dropped with everything inside, so nothing is left to render.
    '<form><Callot /></form>',
  ]) {
    assert.equal(await reason(source), null, source);
  }
});

void test('check:content names each body and note that does not compile', () => {
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const meta = "---\ntitle: 'T'\ndescription: 'x'\n---\n";
  write('home.mdx', 'I <3 this');
  write('contact.mdx', '---\nheading: x\n---\n<Callot />');
  write('about.mdx', 'Hi {oops');
  write('blog/good.mdx', "---\ntitle: 'T'\ndate: '2026-01-01'\n---\nFine.\n");
  write('blog/bad.mdx', "---\ntitle: 'T'\ndate: '2026-01-01'\n---\n\n<Card>\n");
  write('portfolio/open-source/bad.mdx', `${meta}a <b>x</i>`);
  // No page shows a gallery's body.
  write('portfolio/photography/ignored.mdx', `${meta}I <3 this`);
  write(
    'portfolio.mdx',
    [
      '---',
      'sections:',
      '  open-source:',
      "    note: 'It''s <3 it'",
      '  photography:',
      "    note: 'It''s <3 it'",
      '  technology-consulting:',
      '    note: |',
      '      Fine.',
      '      I <3 it.',
      "# It's <3 it",
      '---',
      '',
    ].join('\n'),
  );
  const run = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../scripts/check-content.ts', import.meta.url))],
    { env: { ...process.env, CONTENT_DIR: root }, encoding: 'utf8' },
  );
  assert.equal(run.status, 1);
  // The line in the file, not in the body.
  for (const message of [
    /home\.mdx: body does not compile: Unexpected character `3`.* \(line 1\)$/m,
    /contact\.mdx: body does not compile: Unknown component `<Callot>` \(line 4\)$/m,
    /about\.mdx: body does not compile: Unexpected end of file.* \(line 1\)$/m,
    /bad\.mdx: body does not compile: Expected a closing tag for `<Card>` \(line 6\)$/m,
    /bad\.mdx: body does not compile: Unexpected closing tag `<\/i>`.* \(line 5\)$/m,
    /portfolio\.mdx: sections\.open-source\.note does not compile: Unexpected.* \(starts on line 4\)$/m,
    /portfolio\.mdx: sections\.photography\.note does not compile: Unexpected.* \(starts on line 6\)$/m,
    /portfolio\.mdx: sections\.technology-consulting\.note does not compile: Unexpected.* \(starts on line 8\)$/m,
  ]) {
    assert.match(run.stderr, message);
  }
  assert.match(run.stderr, /^8 error\(s\):$/m);
});
