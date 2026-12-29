import remarkGfm from 'remark-gfm';
import { remarkCardWrap } from './cards.ts';
import { hardenRawHtml } from './harden.ts';
import { rehypeHighlight } from './highlight.ts';
import { rehypeHeadingIds } from './markdown.ts';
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

/** Why a body did not compile. The full message quotes the body, hidden comments too. */
export function mdxErrorReason(error: unknown): string {
  const { message } = error as Error;
  return message.split('\n')[1] ?? message;
}
