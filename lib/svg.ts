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

// Namespaces of drawing programs, and of the metadata they write.
const EDITORS =
  /inkscape|sodipodi|adobe|sketch|figma|serif|krita|visio|corel|boxy|vectornator|taptrix|evaxdesign|rdf-syntax|creativecommons|purl\.org/i;

/** The prefixes that stand for an editor wherever the file declares them. */
function editorPrefixes(source: string): Set<string> {
  // CSS can style by an editor's attribute: `[inkscape|label=…]`.
  if (/\[\s*[\w*-]+\|[\w-]/.test(source)) return new Set();
  // Illustrator declares its namespaces through entities.
  const entities = new Map(
    [
      ...source.matchAll(
        /<!ENTITY[ \t\r\n]+([^ \t\r\n]+)[ \t\r\n]+["']([^"']*)/g,
      ),
    ].map(([, name, value]) => [name, value]),
  );
  const editors = new Set<string>();
  const others = new Set<string>();
  for (const [, prefix = '', address = ''] of source.matchAll(
    /xmlns:([^ \t\r\n=]+)[ \t\r\n]*=[ \t\r\n]*["']([^"']*)/g,
  )) {
    const full = address.replace(
      /&(.+?);/g,
      (_, name: string) => entities.get(name) ?? '',
    );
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
  if (/:(?:empty|has\()/i.test(source)) {
    throw new Error('its styles can depend on what would be cut');
  }
  const editors = editorPrefixes(source);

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
  let end = 0;
  for (const { 0: part, index, groups = {} } of source.matchAll(PARTS)) {
    end = index + part.length;
    const { close, tag, attributes = '' } = groups;
    if (tag === undefined) {
      if (emptied) continue;
      const cut = /^<(?:!--|\?(?!xml[ \t\r\n-]))/.test(part);
      if (!cut) kept.push(part);
      // Text may not hold `]]>`, which the text on both sides could form.
      else if (kept.at(-1)?.endsWith(']')) kept.push('<!---->');
      continue;
    }
    if (close) {
      if (open.pop() !== tag) throw new Error(`</${tag}> does not match`);
      if (open.length < emptied) emptied = 0;
      if (open.length < label) label = 0;
      if (!emptied) kept.push(part);
      continue;
    }
    if (!emptied) {
      kept.push(label ? part : `<${tag}${cutAttributes(attributes)}>`);
    }
    if (attributes.endsWith('/')) continue;
    open.push(tag);
    if (emptied || label) continue;
    const { local, prefix } = split(tag);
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
