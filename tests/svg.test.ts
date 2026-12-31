import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import sharp from 'sharp';
import { cleanSvg } from '../lib/svg.ts';

// Over 64 KB, where XML readers often have a limit.
const noise = { type: 'gaussian', mean: 128, sigma: 60 } as const;
const jpeg = await sharp({
  create: { width: 300, height: 200, channels: 3, background: '#fff', noise },
})
  .jpeg({ quality: 100 })
  .toBuffer();
assert.ok(jpeg.length > 65_536);
const photo = `data:image/jpeg;base64,${jpeg.toString('base64')}`;

const SHAPE = '<rect width="50" height="50" fill="#0a0"/>';
const INKSCAPE =
  'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"';
const svg = (inner: string, attrs = '', before = '') =>
  `${before}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${INKSCAPE} width="200" height="100"${attrs}>\n  ${inner}\n  ${SHAPE}</svg>`;
const ADOBE = `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
  <!-- Illustrator's own names -->
  <!ENTITY ns_ai "http://ns.adobe.com/AdobeIllustrator/10.0/">
]>`;
const clean = (source: string) => cleanSvg(Buffer.from(source)).toString();
const pixels = (source: string) =>
  sharp(Buffer.from(source)).ensureAlpha().raw().toBuffer();

/** What is cut, between « and ». Everything else stays as it was typed. */
const CUT: Record<string, string> = {
  'a comment': svg('«<!-- a "b" <c> -->»<g>«<!--! legal -->»</g>'),
  'a comment around words': svg('<text y="70">one «<!-- a -->»two</text>'),
  'processing instructions': svg('', '', '«<?xpacket begin="x"?>»'),
  metadata: svg(
    '<metadata id="m">«<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><metadata>a</metadata><!-- b --></rdf:RDF>»</metadata>',
  ),
  'a title and a description': svg(
    '<title>«a»</title><g><desc>«<b xmlns="urn:x">c</b>»</desc></g>',
  ),
  'selector names outside styles': svg(
    '<title>«status:empty»</title>«<!-- :has( -->»<metadata>«private»</metadata>',
  ),
  'a script, which never runs': svg(
    '<script>«<![CDATA[ if (a</b/) "</script>" ]]>»</script>',
  ),
  'editor attributes': svg(
    `<text y="70">[ok | fail]</text><g id="a"« inkscape:label="b > c"»« inkscape:groupmode = 'layer'» class="d"/>`,
    '«\n  inkscape:export-filename="/home/a/b.png"»« sodipodi:docname="a.svg"» viewBox="0 0 200 100"',
  ),
  'editor elements': svg(
    '<sodipodi:namedview id="v"« inkscape:zoom="1"»>«<inkscape:grid/>»</sodipodi:namedview>',
  ),
  'the private data of Illustrator': svg(
    '<switch><foreignObject requiredExtensions="&ns_ai;" width="1" height="1"/><g« i:extraneous="self"»><path d="M60 9h9v9z"/></g></switch><i:pgf id="p">«<![CDATA[ eJz<>& ]]>»</i:pgf>',
    ' xmlns:i="&ns_ai;"',
    ADOBE,
  ),
  'the copy that draw.io keeps': svg(
    '',
    '« content="&lt;mxfile host=&quot;a&quot;>&lt;/mxfile>"»',
  ),
  'metadata of a drawing with prefixed tags': `<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="200" height="100"><svg:metadata>«a»</svg:metadata><svg:g>${SHAPE.replace('<', '<svg:')}</svg:g></svg:svg>`,
};

for (const [what, marked] of Object.entries(CUT)) {
  void test(`cuts ${what}, and nothing else`, async () => {
    const source = marked.replace(/[«»]/g, '');
    const out = clean(source);
    assert.equal(out, marked.replace(/«[^]*?»/g, ''));
    assert.notEqual(out, source);
    // Not deepEqual: printing the difference of two images takes minutes.
    assert.ok((await pixels(source)).equals(await pixels(out)));
  });
}

/** Parts of a drawing that a careless cleaner would break. */
const KEPT: Record<string, string> = {
  'the shipped demo': fs.readFileSync(
    'media/images/blog/inline-demo.svg',
    'utf8',
  ),
  'styles by attribute': svg(
    '<style>[data-region="sea"]{fill:red}[class="water"]{fill:blue}[id^="wat"]{fill:lime}</style><path data-region="sea" d="M60 9h9v9z"/><path class="water" d="M80 9h9v9z"/><path id="water" d="M99 9h9v9z"/>',
  ),
  'styles by editor attribute': svg(
    '<style>@namespace i url(http://www.inkscape.org/namespaces/inkscape);[i|label="sea"],[*|label="sky"]{fill:red}</style><path inkscape:label="sea" d="M60 9h9v9z"/>',
  ),
  'an encoded reference': svg(
    '<linearGradient id="g"><stop stop-color="red"/></linearGradient><path fill="url(&#35;g)" d="M60 9h9v9z"/>',
  ),
  'prefixed tags in a plain file': svg(
    '<svg:rect xmlns:svg="http://www.w3.org/2000/svg" x="60" width="9" height="9"/>',
  ),
  'dark mode': svg(
    '<style>.a{fill:#000}/* c */@media (prefers-color-scheme:dark){.a,[data-a]{fill:#fff}}</style><path class="a" d="M60 9h9v9z"/><path data-a="1" d="M80 9h9v9z"/>',
  ),
  'the target of an animation': svg(
    '<path id="p" d="M60 9h9v9z"/><animate href="&#35;p" xlink:href="#p" attributeName="opacity" values="0;1" dur="2s" begin="p.click"/>',
  ),
  'an icon font': svg(
    '<style>@font-face{font-family:F;src:url(data:font/woff2;base64,AAAA)}</style><text font-family="F" y="70">\uE000 &#xE000;</text>',
  ),
  'the spaces of text': svg(
    '<text y="70" xml:space="preserve"> one  <tspan>two</tspan>\n three </text>',
  ),
  // How diagram tools draw their labels.
  'HTML labels': svg(
    '<foreignObject width="90" height="20"><div xmlns="http://www.w3.org/1999/xhtml" title="a"><p>one <b>two</b> <i>three</i></p>&#160;<title>shown</title><svg xmlns="http://www.w3.org/2000/svg"><foreignObject><p xmlns="http://www.w3.org/1999/xhtml">a <b>b</b> </p></foreignObject></svg> <metadata>shown</metadata></div></foreignObject>',
  ),
  'a shape held in an entity': svg(
    '&shape;',
    '',
    `<!DOCTYPE svg [<!ENTITY shape "<path d='M60 9h9v9z' fill='red'/>"><!ENTITY more '<!-- "a" -->'>]>`,
  ),
  'a prefix with two meanings': svg(
    '<g xmlns:inkscape="http://www.w3.org/2000/svg"><inkscape:path d="M60 9h9v9z"/></g>',
  ),
  'markup inside quotes and CDATA': svg(
    `<g data-a=' inkscape:label="b"> &lt;!-- a -->'/><style><![CDATA[/* <!-- a --> <metadata>b</metadata> */ path>g{fill:red}]]></style>`,
  ),
  'a style sheet instruction': svg(
    '',
    '',
    '<?xml version="1.0"?>\n<?xml-stylesheet href="#s"?>\n',
  ),
  'ids, classes, links and events': svg(
    '<a href="https://a.example"><g id="Layer 1" class="b" data-name="c" onclick="d" style="--e:f"><path d="M60 9h9v9z"/></g></a>',
  ),
  'a linked picture': svg('<image xlink:href="file:///home/a/b.jpg"/>'),
  'an embedded photo': svg(
    `<image x="60" y="10" width="60" height="40" href="${photo.replace(/.{76}/g, '$&\n')}"/>`,
  ),
  'a photo in a style': svg(
    `<style>.b{background:url("${photo}")}</style><path class="b" d="M60 9h9v9z"/>`,
  ),
};

for (const [what, source] of Object.entries(KEPT)) {
  void test(`keeps ${what}`, async () => {
    // A file that sharp refuses is never sent, and would prove nothing.
    assert.equal((await sharp(Buffer.from(source)).metadata()).format, 'svg');
    assert.equal(clean(source), source);
  });
}

void test('a cut between brackets does not leave `]]>`, which breaks the file', async () => {
  for (const [typed, kept] of [
    [']]<!-- a -->>', ']]<!---->>'],
    [']<!-- a -->]<?b?>>', ']<!---->]<!---->>'],
  ] as const) {
    const source = svg(`<text y="70">${typed}</text>`);
    const out = clean(source);
    assert.equal(out, source.replace(typed, kept));
    assert.ok((await pixels(source)).equals(await pixels(out)));
  }
});

void test('letters stay as they are in any encoding', () => {
  const encoding = '<?xml version="1.0" encoding="iso-8859-1"?>';
  for (const inner of ['é', 'à la <tspan>carte</tspan>', '日本 📷']) {
    const text = (mark: string) => svg(`<text>${mark}${inner}</text>`);
    assert.equal(clean(text('<!-- é -->')), text(''));
  }
  const old = Buffer.from(svg('<text>é\u00a0</text>', '', encoding), 'latin1');
  assert.ok(cleanSvg(old).equals(old));
});

void test('a file it cannot follow throws, so that the caller keeps all of it', () => {
  for (const source of [
    '<svg><g SECRET</svg>',
    '<svg><g></svg>',
    '<svg><metadata></svg>',
    '<svg></g></svg>',
    '<svg><!-- a</svg>',
    // Valid, but rare enough to leave to the fallback.
    `<!DOCTYPE svg [<?note it's?>]>${svg('')}`,
    // Would draw something else once the title is emptied.
    svg('<style>title:empty+rect{fill:red}</style><title>a</title>'),
    svg(
      '<style>title&#58;em<![CDATA[pty]]>+rect{fill:red}</style><title>a</title>',
    ),
    svg(
      '<style><![CDATA[title:empty+rect{fill:red}]]></style><title>a</title>',
    ),
    svg('<style>svg:HAS(desc b) rect{fill:red}</style><desc><b/></desc>'),
  ]) {
    assert.throws(() => clean(source), source);
  }
});
