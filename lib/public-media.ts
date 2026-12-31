import {
  hidesNames,
  publicSrc,
  publicText,
  showsFileName,
} from './image-src.ts';

/** Where each element or component of a body keeps its address. */
export const LINK_IN = new Map([
  ['a', 'href'],
  ['MdxRawLink', 'href'],
  ['CoverCard', 'href'],
]);
export const IMAGE_IN = new Map([
  ['img', 'src'],
  ['MdxRawImage', 'src'],
  ['Figure', 'src'],
  ['CoverImage', 'src'],
  ['CoverCard', 'coverImage'],
]);

// What copies attributes it does not know into the page.
const COPIES = /^(?:[a-z]|MdxRaw|Figure$)/;
// Attributes that can hold an address. Hiding names drops them, whatever they hold.
const ADDRESS =
  /^(?:data-|(?:src|srcset|imagesrcset|poster|href|xlink:?href|background|data|cite|ping|itemid)$)/i;

/** An element or component of a body, as its page builds it. */
export interface BodyNode {
  tagName?: string;
  name?: string | null;
  value?: string;
  properties?: Record<string, unknown>;
  attributes?: Array<{ name?: string; value?: unknown }>;
  children?: BodyNode[];
}

export const tagOf = (node: BodyNode) => node.tagName ?? node.name ?? '';

/** An attribute as the page at `page` may show it; undefined leaves it out. */
export function publicValue(
  tag: string,
  name: string,
  value: unknown,
  page: string,
): unknown {
  if (typeof value !== 'string' || value === '') return value;
  if (name === LINK_IN.get(tag) || name === IMAGE_IN.get(tag)) {
    return publicSrc(value, page) || undefined;
  }
  if (!COPIES.test(tag)) return value;
  return hidesNames() && (ADDRESS.test(name) || showsFileName(value))
    ? undefined
    : value;
}

/** Rehype plugin: publishes the addresses typed in the body of the page at `page`. */
export function rehypePublicMedia(page: string) {
  const visit = (node: BodyNode, inLink: boolean) => {
    const tag = tagOf(node);
    const { properties = {}, children = [] } = node;
    if (inLink && node.value) node.value = publicText(node.value);
    for (const [name, value] of Object.entries(properties)) {
      properties[name] = publicValue(tag, name, value, page);
    }
    node.attributes = node.attributes?.flatMap((attribute) => {
      const { name = '', value } = attribute;
      const shown = publicValue(tag, name, value, page);
      return shown === undefined && value !== undefined
        ? []
        : [{ ...attribute, value: shown }];
    });
    // Code shows what was typed, here and in the summary.
    const linked = tag !== 'code' && (inLink || LINK_IN.has(tag));
    for (const child of children) visit(child, linked);
  };
  return (tree: BodyNode) => {
    visit(tree, false);
  };
}
