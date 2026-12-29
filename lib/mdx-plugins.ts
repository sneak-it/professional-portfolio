import fs from 'fs';
import remarkGfm from 'remark-gfm';
import { remarkCardWrap } from './cards.ts';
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

/** Lines of `file` above `source`, or null if it is not there as written. */
function linesAbove(file: string, source: string): number | null {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const at = raw.lastIndexOf(source);
    return at < 0 ? null : raw.slice(0, at).split('\n').length - 1;
  } catch {
    return null;
  }
}

/**
 * Why `source`, from `file`, does not compile, and its line there. Never quotes
 * the text, as `error` does: it may hold comments the page hides.
 */
export function mdxProblem(
  error: unknown,
  source: string,
  file: string,
): string {
  const problem = bodyProblem(source);
  if (!problem) {
    // It parses, so a later step failed. The first line only introduces it.
    const { message } = error as Error;
    return message.split('\n')[1] ?? message;
  }
  const above = linesAbove(file, source);
  return problem.line === undefined || above === null
    ? problem.reason
    : `${problem.reason} (line ${above + problem.line})`;
}
