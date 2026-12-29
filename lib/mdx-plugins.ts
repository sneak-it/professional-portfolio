import fs from 'fs';
import remarkGfm from 'remark-gfm';
import { remarkCardWrap } from './cards.ts';
import { frontmatterLine } from './frontmatter.ts';
import { hardenRawHtml } from './harden.ts';
import { rehypeHighlight } from './highlight.ts';
import { bodyProblem, rehypeHeadingIds } from './markdown.ts';
import { remarkMermaid } from './mermaid.ts';

/** One list for the pages and `check:content`, so both accept the same bodies. */
export const mdxPlugins = (cards: boolean) => ({
  remarkPlugins: [
    remarkGfm,
    remarkMermaid,
    hardenRawHtml,
    ...(cards ? [remarkCardWrap] : []),
  ],
  rehypePlugins: [rehypeHeadingIds, rehypeHighlight],
});

/** Where the text is in `file`: `line` of the body, or the start of `field`. */
function place(
  file: string,
  source: string,
  line: number | undefined,
  field: string,
): string {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
  if (field) {
    // YAML can reflow a value, so only its first line is certain.
    const start = frontmatterLine(raw, field.split('.'));
    return start === null ? '' : ` (starts on line ${start})`;
  }
  if (line === undefined || !raw.endsWith(source)) return '';
  const above = raw.slice(0, raw.length - source.length).split('\n').length - 1;
  return ` (line ${above + line})`;
}

/**
 * Why `source` does not compile, and where it is: the body of `file`, or its
 * frontmatter `field` (`a.b.c`) if given. Never quotes the text, as `error` does: it may
 * hold comments the page hides.
 */
export function mdxProblem(
  error: unknown,
  source: string,
  file: string,
  field = '',
): string {
  const problem = bodyProblem(source);
  // If it parses, a later step failed; its first line only introduces it.
  const { message } = error as Error;
  const reason = problem?.reason ?? message.split('\n')[1] ?? message;
  return reason + place(file, source, problem?.line, field);
}
