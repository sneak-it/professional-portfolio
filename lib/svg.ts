import { gunzipSync } from 'zlib';
import {
  _collections,
  optimize,
  type CustomPlugin,
  type PluginConfig,
  type XastParent,
} from 'svgo';

/**
 * Drops what does not draw: comments, metadata, names and paths. Photos inside
 * an SVG are part of the drawing, so they stay, with any EXIF they carry.
 */

const words = (list: string) => list.trim().split(/\s+/);

const HOLDS_TEXT = new Set(words('text tspan textPath tref a'));
const ELEMENTS = new Set([
  ...HOLDS_TEXT,
  ...words(`
    svg g defs symbol use switch image foreignObject style
    path rect circle ellipse line polyline polygon
    linearGradient radialGradient stop clipPath mask pattern marker filter
    feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix
    feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood
    feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode
    feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile
    feTurbulence animate animateMotion animateTransform mpath set
  `),
]);

// SVGO's own list of SVG attributes, less those that hold names and addresses.
const ATTRIBUTES = new Set([
  ...Object.values(_collections.attrsGroups).flatMap((group) => [...group]),
  ...Object.values(_collections.elems).flatMap(({ attrs = [] }) => [...attrs]),
  'xmlns',
  'xmlns:xlink',
]);
for (const name of ATTRIBUTES) {
  const dropped = /^on|^xlink:(?!href)|^xml:(?!space)|^(?:title|name|local)$/;
  if (dropped.test(name)) ATTRIBUTES.delete(name);
}

/** What the file mentions, found once: a search per attribute is slow. */
interface Mentions {
  /** Its CSS, and every reference to an id. */
  names: string;
  variables: boolean;
}

function mentions(source: string): Mentions {
  const found = source.match(
    /<style[\s\S]*?<\/style>|\b(?:begin|end)=["'][^"']*|["'(;]\s*#[^"')&]*/g,
  );
  return {
    names: [...new Set(found)].join('\n'),
    variables: /var\(/i.test(source),
  };
}

/** Attribute text or CSS, without comments or addresses outside the file. */
function cleanValue(value: string, { variables }: Mentions): string {
  const kept = value
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import[^;]*;?/gi, '')
    // SVGO misses a reference with spaces around it.
    .replace(/url\(\s*(["']?#[^)]*?)\s*\)/gi, 'url($1)')
    // An address outside the file, which browsers do not load in an image.
    .replace(
      /url\((?!\s*["']?\s*(?:#|data:))\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)/gi,
      'none',
    );
  return variables
    ? kept
    : kept.replace(/(?<![\w.-])--[\w-]+\s*:[^;}]*;?/g, '');
}

/** The value to keep, or null to drop the attribute. */
function cleanAttribute(name: string, value: string, file: Mentions) {
  if (!ATTRIBUTES.has(name)) return null;
  // Ids and classes are often layer names, so only those in use stay.
  if (name === 'id') {
    const uses = [`#${value}`, `#${encodeURI(value)}`, `${value}.`];
    return uses.some((use) => file.names.includes(use)) ? value : null;
  }
  if (name === 'class') {
    const used = words(value).filter((word) => file.names.includes(`.${word}`));
    return used.join(' ') || null;
  }
  if (/href$/.test(name)) return /^\s*(?:#|data:)/i.test(value) ? value : null;
  const kept = cleanValue(value, file);
  return value && !kept ? null : kept;
}

const drawingOnly = (file: Mentions): CustomPlugin => ({
  name: 'drawingOnly',
  fn: () => {
    // Labels that diagram tools write as HTML are kept as they are.
    const html = new Set<object>();
    const isHtml = (parent: XastParent) =>
      html.has(parent) || ('name' in parent && parent.name === 'foreignObject');

    const drop = (node: object, parent: XastParent) => {
      parent.children = parent.children.filter((child) => child !== node);
    };
    const text = (node: { value: string }, parent: XastParent) => {
      const name = 'name' in parent ? parent.name : '';
      if (name === 'style') node.value = cleanValue(node.value, file);
      else if (!HOLDS_TEXT.has(name) && !isHtml(parent)) drop(node, parent);
    };
    return {
      doctype: { enter: drop },
      instruction: { enter: drop },
      comment: { enter: drop },
      cdata: { enter: text },
      text: { enter: text },
      element: {
        enter: (node, parent) => {
          if (isHtml(parent)) {
            html.add(node);
            return;
          }
          if (!ELEMENTS.has(node.name)) {
            drop(node, parent);
            return;
          }
          for (const [name, value] of Object.entries(node.attributes)) {
            const kept = cleanAttribute(name, value, file);
            if (kept !== null) node.attributes[name] = kept;
            else Reflect.deleteProperty(node.attributes, name);
          }
        },
      },
    };
  },
});

/** Unpacked, read in the encoding the file names, and with plain tag names. */
function decode(file: Buffer): string {
  const xml = file[0] === 0x1f ? gunzipSync(file) : file;
  const start = xml.toString('latin1', 0, 200);
  const encoding = /<\?xml[^>]*encoding=["']([\w-]+)/.exec(start)?.[1];
  const svg = new TextDecoder(encoding).decode(xml);
  // `<svg:rect>` means `<rect>`, but SVGO knows only the plain names.
  return svg.includes('<svg:svg')
    ? svg.replace(/(<\/?)svg:/g, '$1').replace('xmlns:svg=', 'xmlns=')
    : svg;
}

// SVGO trims HTML text; this private character keeps the spaces between words.
const HOLD = '\uE000';
const holdSpaces = (html: string) =>
  html.replace(/\s(?=<)/g, `$&${HOLD}`).replace(/(?<=>)\s/g, `${HOLD}$&`);

/** Throws on a file that SVGO cannot read. */
export function cleanSvg(file: Buffer): Buffer {
  const source = decode(file).replace(
    /<foreignObject[\s\S]*?<\/foreignObject>/g,
    holdSpaces,
  );
  const run = (...first: PluginConfig[]) =>
    optimize(source, {
      plugins: [
        drawingOnly(mentions(source)),
        ...first,
        'cleanupIds',
        'removeUselessDefs',
      ],
    }).data;

  // SVGO drops the id a rule names, even when other parts of the drawing use it.
  const namesAnId = /<style[\s\S]*?#[\w-]+[^;{}<]*\{/.test(source);
  let svg = namesAnId
    ? run()
    : run({ name: 'inlineStyles', params: { onlyMatchedOnce: false } });
  // Rules that cannot move, such as dark mode, need the others beside them.
  if (svg.includes('<style')) svg = run();
  return Buffer.from(svg.replaceAll(HOLD, ''));
}
