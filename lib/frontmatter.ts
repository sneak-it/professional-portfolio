import { isNode, LineCounter, parse, parseDocument } from 'yaml';

const FRONTMATTER_RE = /^---\r?\n(.*?)\r?\n---\r?\n?/s;

export function parseFrontmatter(src: string): {
  data: Record<string, unknown>;
  content: string;
} {
  const match = src.match(FRONTMATTER_RE);
  if (!match) return { data: {}, content: src };
  const data = (parse(match[1] ?? '') ?? {}) as Record<string, unknown>;
  return { data, content: src.slice(match[0].length) };
}

/** The line of `src` a frontmatter value starts on, or null if it has none. */
export function frontmatterLine(src: string, path: string[]): number | null {
  const yaml = FRONTMATTER_RE.exec(src)?.[1];
  if (yaml === undefined) return null;
  const lineCounter = new LineCounter();
  const node = parseDocument(yaml, { lineCounter }).getIn(path, true);
  // One more for the opening `---`.
  return isNode(node) && node.range
    ? lineCounter.linePos(node.range[0]).line + 1
    : null;
}
