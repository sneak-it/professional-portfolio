import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { hardenRawHtml, type MdxJsxNode } from './harden.ts';
import { publicText } from './image-src.ts';
import { slugger } from './slug.ts';

/**
 * Text this project derives from an MDX body: summary, contents, word count.
 * Read from the parsed tree, so nothing the page hides (comments, dropped tags)
 * shows, and heading ids match the rendered ones.
 */

interface MdNode extends MdxJsxNode {
  type: string;
  depth?: number;
  value?: string;
  children?: MdNode[];
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMdx);
const harden = hardenRawHtml();

/** The body as the page shows it. Throws where the page would show its fallback. */
function parseBody(source: string): MdNode {
  const tree = parser.parse(source) as MdNode;
  harden(tree);
  return tree;
}

/** Why a body does not parse, and its line if known. Null if it does. */
export function bodyProblem(
  source: string,
): { reason: string; line: number | undefined } | null {
  try {
    parseBody(source);
    return null;
  } catch (e) {
    const { message, line } = e as Error & { line?: number };
    // Some parser errors give their position in the text alone.
    const at = / \((\d+):[\d:-]+\)/.exec(message);
    return {
      reason: message.replace(at?.[0] ?? '', ''),
      line: line ?? (at ? Number(at[1]) : undefined),
    };
  }
}

// Render as nothing, or not as prose.
const SILENT: ReadonlySet<string> = new Set([
  'mdxFlowExpression',
  'mdxTextExpression',
  'mdxjsEsm',
  'definition',
  'footnoteDefinition',
  'footnoteReference',
  'image',
  'code',
]);

// Prose inside these belongs to a structure, not to the opening paragraph.
const STRUCTURE: ReadonlySet<string> = new Set([
  ...SILENT,
  'blockquote',
  'list',
  'table',
  'heading',
]);

// Their children are pieces of one line; anywhere else they are separate blocks.
const INLINE_PARENTS: ReadonlySet<string> = new Set([
  'paragraph',
  'heading',
  'tableCell',
  'emphasis',
  'strong',
  'delete',
  'link',
  'linkReference',
  'mdxJsxTextElement',
]);

/** Visible text of a node, with a space between blocks. */
function textOf(node: MdNode): string {
  if (SILENT.has(node.type)) return '';
  if (node.type === 'break') return ' ';
  if (node.type === 'text') return publicText(node.value ?? '');
  const gap = INLINE_PARENTS.has(node.type) ? '' : ' ';
  return node.value ?? (node.children ?? []).map(textOf).join(gap);
}

const flatten = (text: string) => text.replace(/\s+/g, ' ').trim();

const WORDS_PER_MINUTE = 225;

/** `"4 min read"`, rounded up from one minute. */
export function readTime(words: number): string {
  return `${Math.max(1, Math.round(words / WORDS_PER_MINUTE))} min read`;
}

const EXCERPT_MAX = 200;

/** Truncated on a word boundary. */
function truncate(text: string): string {
  if (text.length <= EXCERPT_MAX) return text;
  const cut = text.lastIndexOf(' ', EXCERPT_MAX);
  return `${text.slice(0, cut > 0 ? cut : EXCERPT_MAX).trimEnd()}…`;
}

function firstParagraph(node: MdNode): string {
  if (STRUCTURE.has(node.type)) return '';
  if (node.type === 'paragraph') return flatten(textOf(node));
  for (const child of node.children ?? []) {
    const text = firstParagraph(child);
    if (text) return text;
  }
  return '';
}

export interface Heading {
  depth: 2 | 3;
  text: string;
  id: string;
}

/** Numbered as `rehypeHeadingIds` numbers the rendered ones. */
function headings(tree: MdNode): Heading[] {
  const found: Heading[] = [];
  const slug = slugger();
  const walk = (node: MdNode) => {
    if (node.type === 'heading' && (node.depth === 2 || node.depth === 3)) {
      const text = flatten(textOf(node));
      const id = slug(text);
      if (id) found.push({ depth: node.depth, text, id });
      return;
    }
    // Rendered after the body, where the contents list does not reach.
    if (node.type !== 'footnoteDefinition') node.children?.forEach(walk);
  };
  walk(tree);
  return found;
}

export interface BodyText {
  /** Visible words outside code blocks. */
  words: number;
  /** First prose paragraph as plain text, or `''` if the body has none. */
  excerpt: string;
  /** `##`/`###` headings, in source order. */
  headings: Heading[];
}

/** All empty for a body that does not parse: the page shows none of it either. */
export function readBody(source: string): BodyText {
  let tree: MdNode;
  try {
    tree = parseBody(source);
  } catch {
    return { words: 0, excerpt: '', headings: [] };
  }
  return {
    words: textOf(tree).match(/\S+/g)?.length ?? 0,
    excerpt: truncate(firstParagraph(tree)),
    headings: headings(tree),
  };
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

// A footnote's number is not part of the title.
const hastText = (node: HastNode): string =>
  node.type === 'text'
    ? (node.value ?? '')
    : node.properties?.dataFootnoteRef !== undefined
      ? ''
      : (node.children ?? []).map(hastText).join('');

/** Rehype plugin: an id on each h2/h3 without one, from its text, as `readBody` numbers it. */
export function rehypeHeadingIds() {
  return (tree: HastNode) => {
    const slug = slugger();
    const walk = (node: HastNode) => {
      if (
        (node.tagName === 'h2' || node.tagName === 'h3') &&
        node.properties?.id === undefined
      ) {
        const id = slug(hastText(node));
        if (id) node.properties = { ...node.properties, id };
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}
