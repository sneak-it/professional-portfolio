import { isNode, LineCounter, parse, parseDocument } from 'yaml';

// Allows what an editor does not show: a byte-order mark and trailing spaces.
const FRONTMATTER_RE = /^\uFEFF?---[ \t]*\r?\n(.*?)\r?\n---\r?\n?/s;
// `---` right above a `key:` line, unlike a rule above prose.
const UNCLOSED_RE = /^\uFEFF?---[ \t]*\r?\n(?:#.*\n)*[\w-]+:\s/;

export function parseFrontmatter(src: string): {
  data: Record<string, unknown>;
  content: string;
} {
  const match = src.match(FRONTMATTER_RE);
  if (!match) {
    if (UNCLOSED_RE.test(src)) {
      throw new Error('frontmatter has no closing ---');
    }
    return { data: {}, content: src };
  }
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
