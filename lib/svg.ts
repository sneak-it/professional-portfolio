import { decodeXML } from 'entities/decode';

/**
 * Cuts from an SVG what cannot draw: comments, metadata, scripts and what drawing
 * programs keep for themselves. Every other byte stays, names and paths included.
 */

// All a well-formed file is made of, in turn: text, comments, CDATA, instructions,
// the doctype and tags.
const PARTS =
  /[^<]+|<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\?[^]*?\?>|<!DOCTYPE(?:"[^"]*"|'[^']*'|[^"'<>[])*(?:\[(?:"[^"]*"|'[^']*'|<!--(?:[^-]|-(?!->))*-->|<(?!!--)|[^"'\]<])*\][ \t\r\n]*)?>|<(?<close>\/?)(?<tag>[^ \t\r\n/<>!?]+)(?<attributes>(?:"[^"]*"|'[^']*'|[^"'<>])*)>/gy;
const ATTRIBUTE =
  /[ \t\r\n]+([^ \t\r\n=]+)[ \t\r\n]*=[ \t\r\n]*("[^"]*"|'[^']*')/g;
const ENTITY = /<!ENTITY\s+([^\s%]+)\s+("[^"]*"|'[^']*')\s*>/g;
const CUSTOM = /&(?!(?:amp|apos|gt|lt|quot);|#)[^;\s&]+;/;

// Namespaces of drawing programs, and of the metadata they write.
const EDITORS =
  /inkscape|sodipodi|adobe|sketch|figma|serif|krita|visio|corel|boxy|vectornator|taptrix|evaxdesign|rdf-syntax|creativecommons|purl\.org/i;

/** The prefixes that stand for an editor wherever the file declares them. */
function editorPrefixes(
  source: string,
  entities: Map<string, string>,
): Set<string> {
  // CSS can style by an editor's attribute: `[inkscape|label=…]`.
  if (/\[\s*[\w*-]+\|[\w-]/.test(source)) return new Set();
  const editors = new Set<string>();
  const others = new Set<string>();
  for (const [, prefix = '', address = ''] of source.matchAll(
    /xmlns:([^ \t\r\n=]+)[ \t\r\n]*=[ \t\r\n]*["']([^"']*)/g,
  )) {
    const full = address.replace(/&(.+?);/g, (ref) => entities.get(ref) ?? '');
    (EDITORS.test(full) ? editors : others).add(prefix);
  }
  for (const prefix of others) editors.delete(prefix);
  return editors;
}

const split = (name: string) => {
  const [local = '', prefix = ''] = name.split(':').reverse();
  return { local, prefix };
};

/** Throws on a file it cannot follow from start to end. */
export function cleanSvg(file: Buffer): Buffer {
  // One character for each byte, so that the text can be in any encoding.
  const source = file.toString('latin1');
  const entities = new Map<string, string>();
  let editors: Set<string>;

  const cutAttributes = (attributes: string) =>
    attributes.replace(ATTRIBUTE, (all, name: string, value: string) =>
      editors.has(split(name).prefix) ||
      // draw.io puts a copy of the whole diagram, with its author, in one.
      (name === 'content' && value.startsWith('&lt;mxfile', 1))
        ? ''
        : all,
    );

  const kept: string[] = [];
  const open: string[] = [];
  // How deep the element being emptied is, and the HTML label; 0 outside one.
  let emptied = 0;
  let label = 0;
  let css: string | undefined;
  let end = 0;
  for (const { 0: part, index, groups = {} } of source.matchAll(PARTS)) {
    end = index + part.length;
    const { close, tag, attributes = '' } = groups;
    if (tag === undefined) {
      if (emptied) continue;
      if (part.startsWith('<!DOCTYPE')) {
        // Read literal declarations once. Never load an external entity or
        // expand nested references. Illustrator uses these for namespaces.
        for (const [, name = '', quoted = ''] of part.matchAll(ENTITY)) {
          const value = quoted.slice(1, -1);
          entities.set(`&${name};`, value);
          // An entity can hold a whole element.
          const literal = decodeXML(value);
          if (/<(?:[\w.-]+:)?style[\s>]/.test(literal)) {
            throw new Error('an XML entity contains a style sheet');
          }
        }
      }
      if (css !== undefined) {
        // XML joins text and literal CDATA before CSS sees the selector.
        if (part.startsWith('<![CDATA[')) css += part.slice(9, -3);
        else if (!part.startsWith('<')) {
          if (CUSTOM.test(part)) {
            throw new Error('its styles use a custom XML entity');
          }
          css += decodeXML(part);
        }
      }
      const cut = /^<(?:!--|\?(?!xml[ \t\r\n-]))/.test(part);
      if (!cut) kept.push(part);
      // Text may not hold `]]>`, which the text on both sides could form.
      else if (kept.at(-1)?.endsWith(']')) kept.push('<!---->');
      continue;
    }
    if (close) {
      if (open.pop() !== tag) throw new Error(`</${tag}> does not match`);
      if (css !== undefined && split(tag).local === 'style') {
        if (/:(?:empty\b|has\()/i.test(css)) {
          throw new Error('its styles can depend on what would be cut');
        }
        css = undefined;
      }
      if (open.length < emptied) emptied = 0;
      if (open.length < label) label = 0;
      if (!emptied) kept.push(part);
      continue;
    }
    editors ??= editorPrefixes(source, entities);
    if (!emptied) {
      kept.push(label ? part : `<${tag}${cutAttributes(attributes)}>`);
    }
    if (attributes.endsWith('/')) continue;
    open.push(tag);
    if (emptied) continue;
    const { local, prefix } = split(tag);
    if (local === 'style') css = '';
    if (label) continue;
    if (local === 'foreignObject') label = open.length;
    // Emptied, not removed: CSS can count elements.
    else if (
      /^(?:metadata|title|desc|script)$/.test(local) ||
      editors.has(prefix)
    )
      emptied = open.length;
  }
  if (end < source.length || open.length > 0) {
    throw new Error(`cannot be read past character ${end}`);
  }
  return Buffer.from(kept.join(''), 'latin1');
}
