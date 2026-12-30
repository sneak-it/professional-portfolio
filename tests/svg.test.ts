import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { cleanSvg } from '../lib/svg.ts';

// Over 64 KB, where XML readers often have a limit.
const noise = { type: 'gaussian', mean: 128, sigma: 60 } as const;
const jpeg = await sharp({
  create: { width: 300, height: 200, channels: 3, background: '#fff', noise },
})
  .jpeg({ quality: 100 })
  .toBuffer();
const base64 = jpeg.toString('base64');
const photo = `data:image/jpeg;base64,${base64}`;
const untyped = photo.replace('image/jpeg', '');

const SHAPE = '<rect width="50" height="50" fill="#0a0"/>';
const svg = (inner: string, attrs = '', before = '') =>
  `${before}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="200" height="100"${attrs}>${inner}${SHAPE}</svg>`;
const clean = (source: string) => cleanSvg(Buffer.from(source)).toString();

/** A mark in each place a name, a path or a photo can hide. */
const HIDDEN: Record<string, string> = {
  comment: svg('<!-- SECRET -->'),
  'legal comment': svg('<!--! SECRET -->'),
  'processing instruction': svg('', '', '<?xpacket SECRET?>'),
  entity: svg('', '', '<!DOCTYPE svg [<!ENTITY who "SECRET">]>'),
  metadata: svg('<metadata>SECRET</metadata>'),
  title: svg('<title>SECRET</title>'),
  description: svg('<desc>SECRET</desc>'),
  'loose text': svg('<g>SECRET</g>'),
  'unknown element': svg('<owner>SECRET</owner>'),
  'other namespace': svg('<x:a xmlns:x="urn:SECRET" who="SECRET"/>'),
  script: svg('<script>SECRET</script>'),
  'editor path': svg('', ' inkscape:export-filename="/home/SECRET/a.png"'),
  'layer name': svg('<g id="SECRET"><path d="M9 9h9"/></g>'),
  'name in use': svg(
    '<linearGradient id="SECRET"/><path d="M9 9h9" fill="url(#SECRET)"/>',
  ),
  'class name': svg('<path class="SECRET" d="M9 9h9"/>'),
  'data attribute': svg('<path data-name="SECRET" d="M9 9h9"/>'),
  'aria label': svg('', ' aria-label="SECRET"'),
  'unknown attribute': svg('<path owner="SECRET" d="M9 9h9"/>'),
  'event attribute': svg('<path onclick="SECRET" d="M9 9h9"/>'),
  'title attribute': svg('<path title="SECRET" d="M9 9h9"/>'),
  'base path': svg('', ' xml:base="file:///home/SECRET/"'),
  link: svg('<a href="https://SECRET.example"><path d="M9 9h9"/></a>'),
  'linked picture': svg('<image xlink:href="file:///home/SECRET/p.jpg"/>'),
  'linked paint': svg('<path d="M9 9h9" fill="url(file:///SECRET#a)"/>'),
  'CSS comment': svg('<style>/*! SECRET */.a{fill:red}</style>'),
  'CSS comment that stays': svg(
    '<style>/*! SECRET */@media print{.a{fill:red}}</style><path class="a" d="M9 9h9"/>',
  ),
  'layer name beside CSS that stays': svg(
    '<style>@media print{.a{fill:red}}</style><g id="SECRET"><path class="a" d="M9 9h9"/></g>',
  ),
  'CSS import': svg('<style>@import "file:///SECRET.css";</style>'),
  'CSS property': svg('<path style="--who:SECRET;fill:red" d="M9 9h9"/>'),
  'unused definition': svg('<defs><text id="z">SECRET</text></defs>'),
};

const PICTURES: Record<string, string> = {
  image: `<image href="${photo}"/>`,
  'xlink image': `<image xlink:href="${photo}"/>`,
  'wrapped lines': `<image href="${photo.replace(/.{76}/g, '$&\n')}"/>`,
  'no type': `<image href="${untyped}"/>`,
  filter: `<filter id="f"><feImage href="${photo}"/></filter><path d="M9 9h9" filter="url(#f)"/>`,
  'style element': `<style>@media screen{.b{background:url("${photo}")}}</style><path class="b" d="M9 9h9"/>`,
  'style attribute': `<path style="background:url(${photo})" d="M9 9h9"/>`,
  'untyped style': `<path style="background:url('${untyped}')" d="M9 9h9"/>`,
  HTML: `<foreignObject><img xmlns="http://www.w3.org/1999/xhtml" src="${photo}"/></foreignObject>`,
  animation: `<path d="M9 9h9"><animate attributeName="href" values="${photo}"/></path>`,
};

for (const [place, source] of Object.entries(HIDDEN)) {
  void test(`an SVG loses its ${place} and keeps the drawing`, () => {
    assert.match(source, /SECRET/);
    const out = clean(source);
    assert.doesNotMatch(out, /SECRET/);
    assert.ok(out.includes(SHAPE), out);
  });
}

for (const [place, inner] of Object.entries(PICTURES)) {
  void test(`a photo inside an SVG stays: ${place}`, () => {
    assert.ok(jpeg.length > 65_536);
    const out = clean(svg(inner));
    assert.ok(out.replace(/\s/g, '').includes(base64));
    assert.ok(out.includes(SHAPE));
  });
}

async function pixels(source: string | Buffer) {
  return sharp(Buffer.from(source)).ensureAlpha().raw().toBuffer();
}

/** Drawing features that a careless cleaner would break. */
const DRAWN: Record<string, string> = {
  'the shipped demo': fs.readFileSync(
    'media/images/blog/inline-demo.svg',
    'utf8',
  ),
  'shared gradient and use': svg(
    '<defs><linearGradient id="base"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><linearGradient id="g" xlink:href="#base" x2="0" y2="1"/><g id="shape"><circle cx="90" cy="40" r="20" fill="url(#g)"/></g></defs><use href="#shape" x="40"/>',
  ),
  'class rules': svg(
    '<style>.a,.b{fill:#f80}.b{stroke:#00f;stroke-width:4}</style><path class="a" d="M60 10h20v20z"/><path class="a b" d="M100 10h20v20z"/>',
  ),
  'rules that stay in the style element': svg(
    '<style>@media all{#p{fill:#f80}.q{stroke:#00f}}</style><path id="p" class="q" d="M60 10h20v20z"/>',
  ),
  'a rule for a shape used twice': svg(
    '<style>#s{fill:#f80}</style><defs><path id="s" d="M60 10h20v20z"/></defs><use xlink:href="#s"/><use xlink:href="#s" x="40"/>',
  ),
  'spaces around an address': svg(
    '<linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><path d="M60 10h40v40z" fill="url(  #g  )"/>',
  ),
  'odd names in use': svg(
    '<linearGradient id="My fill.1"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><path d="M60 10h40v40z" fill="url(\'#My fill.1\')"/><g id="a:b.c"><path d="M110 10h9v9z"/></g><use xlink:href="#a:b.c" x="20"/>',
  ),
  'a reference saved by a browser': svg(
    '<linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><path d="M60 10h40v40z" style="fill:url(&quot;#g&quot;)"/>',
  ),
  'an empty attribute': svg(
    '<linearGradient id="a" gradientTransform="rotate(90)"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><linearGradient id="b" xlink:href="#a" gradientTransform=""/><path d="M60 10h40v40z" fill="url(#b)"/>',
  ),
  'an embedded photo': svg(
    `<image x="60" y="10" width="60" height="40" href="${photo}"/>`,
  ),
  'hidden parts that others use': svg(
    '<defs display="none"><linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><path d="M60 10h40v40z" fill="url(#g)"/>',
  ),
  'clip, mask and shadow': svg(
    '<clipPath id="c"><circle cx="90" cy="40" r="20"/></clipPath><filter id="s"><feDropShadow dx="2" dy="2" stdDeviation="2"/></filter><g clip-path="url(#c)"><rect x="70" y="10" width="90" height="60" fill="#808" filter="url(#s)"/></g>',
  ),
  'prefixed tags':
    '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="200" height="100"><svg:g><svg:rect width="50" height="50" fill="#0a0"/></svg:g></svg:svg>',
  'Illustrator fallback': svg(
    '<switch><foreignObject requiredExtensions="http://ns.adobe.com/AdobeIllustrator/10.0/" width="1" height="1"/><g><circle cx="90" cy="40" r="20"/></g></switch>',
  ),
  'Illustrator entities': svg(
    '',
    ' xmlns:i="&ns_ai;"',
    '<!DOCTYPE svg [<!ENTITY ns_ai "http://ns.adobe.com/AdobeIllustrator/10.0/">]>',
  ),
};

for (const [feature, source] of Object.entries(DRAWN)) {
  void test(`a cleaned SVG looks the same: ${feature}`, async () => {
    // Not deepEqual: printing the difference of two images takes minutes.
    const [before, after] = [await pixels(source), await pixels(clean(source))];
    assert.ok(before.equals(after));
  });
}

void test('a CSS variable stays when an attribute uses it', () => {
  const out = clean(
    svg('<g style="--c:#f80"><path fill="var(--c)" d="M9 9h9"/></g>'),
  );
  assert.match(out, /--c:#f80/);
});

void test('dark mode rules still win over the plain ones', () => {
  const out = clean(
    svg(
      '<style>.a{fill:#000}@media (prefers-color-scheme:dark){.a{fill:#fff}}</style><path class="a" d="M9 9h9"/>',
    ),
  );
  assert.match(out, /<path class="a" d="M9 9h9"\/>/);
  assert.match(out, /\.a\{fill:#000\}@media/);
});

void test('text keeps its words and spaces', () => {
  const words = (inner: string) =>
    clean(svg(inner)).replace(/<style.*?<\/style>|<[^>]+>/g, '');
  assert.equal(
    words('<text x="9">one <tspan>two</tspan> three</text>'),
    'one two three',
  );
  // How diagram tools draw their labels.
  assert.equal(
    words(
      '<foreignObject width="90" height="20"><div xmlns="http://www.w3.org/1999/xhtml"><p>one <b>two</b> three</p></div></foreignObject>',
    ),
    'one two three',
  );
});

void test('HTML labels keep their markup', () => {
  const html =
    '<table xmlns="http://www.w3.org/1999/xhtml" cellpadding="4"><tr><td colspan="2"><h1>one</h1><math><mi>x</mi></math></td></tr></table>';
  const label = `<foreignObject width="90" height="20">${html}</foreignObject>`;
  assert.ok(clean(svg(label)).includes(html));
});

void test('animations and embedded fonts still work', () => {
  const out = clean(
    svg(
      '<style>@font-face{font-family:F;src:url(data:font/woff2;base64,AAAA)}</style><path d="M9 9h9"><animate attributeName="opacity" values="0;1" dur="2s" repeatCount="indefinite"/></path>',
    ),
  );
  assert.match(out, /data:font\/woff2;base64,AAAA/);
  assert.match(out, /<animate attributeName="opacity" values="0;1" dur="2s"/);
});

void test('a compressed SVG is sent unpacked', () => {
  const source = svg('<!-- SECRET -->');
  assert.equal(cleanSvg(gzipSync(source)).toString(), clean(source));
});

void test('an SVG in an older text encoding keeps its letters', () => {
  const source = svg(
    '<text x="9">é</text>',
    '',
    '<?xml version="1.0" encoding="iso-8859-1"?>',
  );
  assert.match(cleanSvg(Buffer.from(source, 'latin1')).toString(), /é/);
});

void test('a broken SVG throws instead of returning the original', () => {
  assert.throws(() => clean('<svg><g SECRET</svg>'));
});
