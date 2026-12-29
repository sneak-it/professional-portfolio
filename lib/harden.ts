/**
 * Remark-plugin half of the MDX allowlist, covering authored HTML. The
 * components half is components/MDXComponents.tsx; `mdxRenderProps` pairs them.
 *
 *   <script>alert(1)</script>      -> dropped with its subtree
 *   <div onclick="alert(1)">       -> onclick stripped
 *   <a href rel="opener">          -> <MdxRawLink href> (rel stripped)
 *   <div style="color:red">        -> style stripped
 *   <Stat>text</Stat>              -> text dropped, as Stat never shows it
 *   <Callot>, <br>x</br>           -> throw, as rendering them would
 */

/** Tags that should never render from content. */
export const BLOCKED_TAGS = [
  'script',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'link',
  'meta',
  'base',
  'style',
  'frame',
  'frameset',
  'applet',
] as const;

/** Components an author may use; components/MDXComponents.tsx supplies each one. */
const COMPONENT_NAMES = [
  'Figure',
  'FigureRow',
  'Callout',
  'Container',
  'CoverCard',
  'CoverImage',
  'EmptyState',
  'IconBadge',
  'PostMeta',
  'Surface',
  'Card',
  'CardRow',
  'Stats',
  'Stat',
  'BarChart',
  'Bar',
  'Marker',
  'Timeline',
  'Milestone',
  'Mermaid',
] as const;

export type ComponentName = (typeof COMPONENT_NAMES)[number];

// Components that ignore their children. Dropped here, so the text reaches no
// summary or contents list, and no <img> that would throw on it.
const CHILDLESS: ReadonlySet<string> = new Set<ComponentName>([
  'Figure',
  'CoverCard',
  'CoverImage',
  'PostMeta',
  'Stat',
  'Bar',
  'Marker',
  'Mermaid',
]);

// All that BarChart reads of its children.
const CHART_DATA: ReadonlySet<string> = new Set<ComponentName>([
  'Bar',
  'Marker',
]);

// Capitalised aliases for raw-HTML <a>/<img>, so `components` resolves them.
const RAW_HTML_ALIASES: Record<string, string> = {
  a: 'MdxRawLink',
  img: 'MdxRawImage',
};

// Set by the hardened components themselves. An authored copy survives in
// `...rest` under its own casing, which React emits as a duplicate attribute.
const OWNED_ATTRS: Record<string, ReadonlySet<string>> = {
  a: new Set(['rel', 'target']),
  img: new Set(['referrerpolicy', 'loading', 'decoding']),
};

// React throws on these as text, and content can only supply text.
const CRASHING_ATTRS: ReadonlySet<string> = new Set([
  'style',
  'ref',
  'dangerouslySetInnerHTML',
]);

// Tags React throws on when they hold content, less the blocked ones.
const VOID_TAGS: ReadonlySet<string> = new Set([
  'area',
  'br',
  'col',
  'hr',
  'img',
  'keygen',
  'param',
  'source',
  'track',
  'wbr',
]);

const BLOCKED_TAG_SET: ReadonlySet<string> = new Set(BLOCKED_TAGS);
const COMPONENT_SET: ReadonlySet<string> = new Set(COMPONENT_NAMES);

export interface MdxJsxNode {
  type?: string;
  name?: string | null;
  attributes?: Array<{ type?: string; name?: string }>;
  children?: MdxJsxNode[];
  position?: { start: { line: number } };
}

/** An error carrying the tag's line, as the parser's own errors do. */
const refusal = (node: MdxJsxNode, message: string) =>
  Object.assign(new Error(message), { line: node.position?.start.line });

export function hardenRawHtml() {
  return (tree: MdxJsxNode) => {
    const walk = (node: MdxJsxNode) => {
      if (!Array.isArray(node.children)) return;
      node.children = node.children.filter((child) => {
        if (
          child.type === 'mdxJsxFlowElement' ||
          child.type === 'mdxJsxTextElement'
        ) {
          const name = typeof child.name === 'string' ? child.name : '';
          if (BLOCKED_TAG_SET.has(name)) return false;
          // What MDX takes for a component: any name but a lowercase tag.
          if (/^[^a-z]|\./.test(name) && !COMPONENT_SET.has(name)) {
            throw refusal(child, `Unknown component \`<${name}>\``);
          }
          if (VOID_TAGS.has(name) && child.children?.length) {
            throw refusal(child, `\`<${name}>\` cannot hold content`);
          }
          if (Array.isArray(child.attributes)) {
            const owned = OWNED_ATTRS[name];
            child.attributes = child.attributes.filter((attr) => {
              if (attr.type !== 'mdxJsxAttribute') return true;
              if (typeof attr.name !== 'string') return true;
              if (CRASHING_ATTRS.has(attr.name)) return false;
              const lower = attr.name.toLowerCase();
              // Every tag, as defence in depth behind the CSP.
              return !lower.startsWith('on') && !owned?.has(lower);
            });
          }
          if (CHILDLESS.has(name)) child.children = [];
          if (name === 'BarChart') {
            child.children = child.children?.filter((c) =>
              CHART_DATA.has(c.name ?? ''),
            );
          }
          const alias = RAW_HTML_ALIASES[name];
          if (alias) child.name = alias;
        }
        walk(child);
        return true;
      });
    };
    walk(tree);
  };
}
