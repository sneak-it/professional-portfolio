import {
  Children,
  cloneElement,
  isValidElement,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { compileMDX } from 'next-mdx-remote/rsc';
import { Info, Lightbulb, TriangleAlert } from 'lucide-react';
import BarChart, { Bar, Marker } from '@/components/BarChart';
import Card, { CardRow } from '@/components/Card';
import Container from '@/components/Container';
import CopyButton from '@/components/CopyButton';
import CoverCard from '@/components/CoverCard';
import CoverImage from '@/components/CoverImage';
import EmptyState from '@/components/EmptyState';
import IconBadge from '@/components/IconBadge';
import LightboxTrigger from '@/components/LightboxTrigger';
import Mermaid from '@/components/Mermaid';
import PostMeta from '@/components/PostMeta';
import Stats, { Stat } from '@/components/Stats';
import Surface from '@/components/Surface';
import Timeline, { Milestone } from '@/components/Timeline';
import { loadableCover, localImageDimensions } from '@/lib/image';
import { isLocalSrc } from '@/lib/image-src';
import { isExternalHref, isSafeHref } from '@/lib/href';
import { BLOCKED_TAGS, type ComponentName } from '@/lib/harden';
import { contentDir } from '@/lib/content';
import { mdxPlugins, mdxProblem } from '@/lib/mdx-plugins';
import { rehypePublicMedia } from '@/lib/public-media';

/**
 * Defense-in-depth allowlist for MDX rendering, over next-mdx-remote's
 * `blockJS`: no referrer or `window.opener` leak, hrefs limited to
 * http/https/mailto, image srcs to same-origin.
 *
 * Covers markdown-generated elements only; lib/harden.ts covers authored HTML, and
 * lib/public-media.ts has published the addresses. `CachedMDX` needs all three.
 */

const Blocked = () => null;

/** A linked image follows its link, so no image inside one is a lightbox link. */
function withoutLightbox(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return child;
    if (child.type === SafeImage || child.type === Figure) {
      return cloneElement(child as ReactElement<{ lightbox?: boolean }>, {
        lightbox: false,
      });
    }
    return child.props.children === undefined
      ? child
      : cloneElement(child, undefined, withoutLightbox(child.props.children));
  });
}

function SafeLink({ href, children, ...rest }: ComponentPropsWithoutRef<'a'>) {
  // A blocked scheme renders as the link text alone.
  if (!isSafeHref(href)) return <>{children}</>;

  const linked = withoutLightbox(children);

  // `rest` first: authored MDX attributes must not override the hardening below.
  if (isExternalHref(href)) {
    return (
      <a {...rest} href={href} rel="noopener" target="_blank">
        {linked}
      </a>
    );
  }
  if (href.startsWith('/')) {
    return (
      <Link {...rest} href={href} prefetch={false}>
        {linked}
      </Link>
    );
  }
  return (
    <a {...rest} href={href}>
      {linked}
    </a>
  );
}

async function SafeImage({
  src,
  alt = '',
  lightbox = true,
  ...rest
}: ComponentPropsWithoutRef<'img'> & { lightbox?: boolean }) {
  // Off-origin sources render nothing, so a bad src is visible while
  // authoring. The CSP (`img-src 'self'`) blocks them in the browser too.
  if (!isLocalSrc(src)) return null;

  // Dimensions come from disk to avoid layout shift. Measured rasters get a
  // srcset from the optimizer; SVG and unmeasured files stay a plain <img>.
  const dims = await localImageDimensions(src);
  if (dims && !dims.unoptimized) {
    const image = (
      <Image
        src={src}
        alt={alt}
        width={dims.width}
        height={dims.height}
        sizes="(max-width: 896px) 100vw, 800px"
        title={rest.title}
        className={rest.className}
        referrerPolicy="no-referrer"
      />
    );
    if (!lightbox) return image;
    return (
      // Prose zeroes a figure's own children; in <Figure> the image is one level down.
      <LightboxTrigger
        src={src}
        alt={alt}
        {...dims}
        className="block [figure>&>img]:my-0"
      >
        {image}
      </LightboxTrigger>
    );
  }
  // The size then `rest` so an explicit width/height in MDX still wins, then the
  // security attributes last so authored ones cannot override them.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      width={dims?.width}
      height={dims?.height}
      {...rest}
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
    />
  );
}

/**
 * Captioned image for MDX bodies: `<Figure src alt caption />`. The same
 * hardened <img>, wrapped in <figure>/<figcaption>. `caption` is optional, so
 * it also serves as a block-level image.
 */
function Figure({
  caption,
  ...img
}: ComponentPropsWithoutRef<'img'> & { caption?: React.ReactNode }) {
  return (
    <figure className="my-8">
      <SafeImage {...img} />
      {caption ? (
        <figcaption className="mt-3 text-center text-sm text-gray-500 dark:text-gray-400">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

// Stacked below 36rem; `cols` 3 shows two columns until 42rem, 4 until 48rem.
const FIGURE_COLUMNS: Record<number, string> = {
  2: '@xl:grid-cols-2',
  3: '@xl:grid-cols-2 @2xl:grid-cols-3',
  4: '@xl:grid-cols-2 @3xl:grid-cols-4',
};

/** `<FigureRow cols="2">`: figures side by side, in rows of `cols`; without it, all in one row. */
function FigureRow({
  cols,
  children,
}: {
  cols?: string;
  children?: ReactNode;
}) {
  const columns =
    FIGURE_COLUMNS[Number(cols)] ?? '@xl:grid-flow-col @xl:auto-cols-fr';
  return (
    <div className="figure-row @container my-8">
      <div className={`grid gap-8 ${columns} [&>figure]:my-0`}>{children}</div>
    </div>
  );
}

// Semantic colors rather than the brand accents: a theme's accents sit close in
// hue, so a "note" and a "warning" drawn in them would be indistinguishable.
const CALLOUTS = {
  note: {
    Icon: Info,
    label: 'Note',
    tone: 'border-sky-500 bg-sky-500/10',
    text: 'text-sky-700 dark:text-sky-300',
  },
  tip: {
    Icon: Lightbulb,
    label: 'Tip',
    tone: 'border-emerald-500 bg-emerald-500/10',
    text: 'text-emerald-700 dark:text-emerald-300',
  },
  warn: {
    Icon: TriangleAlert,
    label: 'Warning',
    tone: 'border-amber-500 bg-amber-500/10',
    text: 'text-amber-700 dark:text-amber-300',
  },
} as const;

/**
 * Aside for MDX bodies: `<Callout type="tip">…</Callout>`. An unknown `type`
 * falls back to `note`, so a typo still renders the post.
 */
function Callout({
  type = 'note',
  title,
  children,
}: {
  type?: string;
  title?: string;
  children?: React.ReactNode;
}) {
  const { Icon, label, tone, text } =
    CALLOUTS[type as keyof typeof CALLOUTS] ?? CALLOUTS.note;
  return (
    <div className={`my-6 rounded-r-2xl border-l-4 px-5 py-4 ${tone}`}>
      <div
        className={`flex items-center gap-2 font-mono text-xs uppercase tracking-wider ${text}`}
      >
        <Icon size={16} aria-hidden /> {title ?? label}
      </div>
      <div className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
        {children}
      </div>
    </div>
  );
}

/**
 * Anchorable heading with a `#` link to the id `rehypeHeadingIds` gave it. GFM's
 * footnote heading keeps its own id for its backrefs, and is hidden: unlinked.
 */
function heading(Tag: 'h2' | 'h3') {
  return function Heading({
    children,
    id,
    className,
    ...rest
  }: ComponentPropsWithoutRef<'h2'>) {
    const anchor = className?.split(' ').includes('sr-only') ? undefined : id;
    return (
      <Tag
        {...rest}
        id={id}
        className={`group/heading ${className ?? ''}`.trim()}
      >
        {children}
        {anchor && (
          <a
            href={`#${anchor}`}
            aria-label="Link to this section"
            className="not-prose ms-2 font-normal text-gray-500 opacity-0 transition-opacity hover:text-accent-text focus-visible:opacity-100 group-hover/heading:opacity-100 dark:text-gray-400"
          >
            #
          </a>
        )}
      </Tag>
    );
  };
}

/** Code block with a copy button over its top-right corner. */
function CodeBlock(props: ComponentPropsWithoutRef<'pre'>) {
  return (
    <div className="group/code relative">
      <pre {...props} />
      <CopyButton />
    </div>
  );
}

/**
 * Scrolls a wide table instead of widening the page; focusable like Shiki's <pre>.
 * `my-7 md:my-8` is Typography's table margin under `prose md:prose-lg`.
 */
function ScrollTable(props: ComponentPropsWithoutRef<'table'>) {
  return (
    <div tabIndex={0} className="my-7 overflow-x-auto md:my-8 [&>table]:my-0">
      <table {...props} />
    </div>
  );
}

// GFM task lists compile to <input type="checkbox">, and `input` is blocked.
// This re-admits just that checkbox; lib/harden.ts drops authored <input>.
function TaskCheckbox({ type, ...rest }: ComponentPropsWithoutRef<'input'>) {
  if (type !== 'checkbox') return null;
  return <input {...rest} type="checkbox" disabled aria-label="Done" />;
}

/** next/link throws without an href, so a card missing one renders nothing. */
function SafeCoverCard(props: ComponentPropsWithoutRef<typeof CoverCard>) {
  return isSafeHref(props.href) ? <CoverCard {...props} /> : null;
}

async function SafeCoverImage(
  props: ComponentPropsWithoutRef<typeof CoverImage>,
) {
  const src = await loadableCover(props.src);
  const unoptimized = (await localImageDimensions(src))?.unoptimized;
  return <CoverImage {...props} src={src} unoptimized={unoptimized} />;
}

export const mdxComponents = {
  a: SafeLink,
  img: SafeImage,
  MdxRawLink: SafeLink,
  MdxRawImage: SafeImage,
  Figure,
  FigureRow,
  Callout,
  h2: heading('h2'),
  h3: heading('h3'),
  // One client piece in a post body, the copy button
  pre: CodeBlock,
  table: ScrollTable,
  // Server components only
  Container,
  CoverCard: SafeCoverCard,
  CoverImage: SafeCoverImage,
  EmptyState,
  IconBadge,
  PostMeta,
  Surface,
  // Project pages; the page passes `cards` so loose content gets a card too.
  Card,
  CardRow,
  // `Bar`, `Marker`, and `Stat` only mean something inside their parent.
  Stats,
  Stat,
  BarChart,
  Bar,
  Marker,
  Timeline,
  Milestone,
  // What a ```mermaid fence becomes (lib/mermaid.ts); also usable directly.
  Mermaid,
  ...Object.fromEntries(BLOCKED_TAGS.map((tag) => [tag, Blocked])),
  // After the spread: the one blocked tag with a safe narrow case.
  input: TaskCheckbox,
} as const satisfies Record<ComponentName, unknown> & Record<string, unknown>;

/** All sanitization, kept together. `CachedMDX` is the only consumer. */
const mdxRenderProps = (cards: boolean, page: string) => {
  const { remarkPlugins, rehypePlugins } = mdxPlugins(cards);
  return {
    components: mdxComponents,
    options: {
      mdxOptions: {
        remarkPlugins,
        // First, since a heading's id comes from its text.
        rehypePlugins: [() => rehypePublicMedia(page), ...rehypePlugins],
      },
    },
  };
};

// Keyed by origin, page and text: an edit lands on a new key, and each broken file
// is logged. Capped, since a superseded entry is never read again.
const compileCache = new Map<string, ReactElement>();
const COMPILE_CACHE_MAX = 64;

/**
 * Renders MDX, compiling each distinct body once per container: the element
 * `compileMDX` returns is an immutable descriptor. A body that does not compile
 * becomes one neutral line, so a typo costs that text and not the page.
 */
export async function CachedMDX({
  source,
  page,
  file,
  field = '',
  cards = false,
}: {
  source: string;
  /** Path of the page that shows it, where its relative addresses start. */
  page: string;
  /** Where `source` comes from, under content/. Names it in the log. */
  file: string;
  /** The frontmatter key (`a.b.c`) holding `source`, if not the body. */
  field?: string;
  cards?: boolean;
}) {
  const key = `${page}\n${file}\n${field}\n${source}`;
  const cached = compileCache.get(key);
  if (cached) {
    // Moved to the end, so the first entry is the least recently used.
    compileCache.delete(key);
    compileCache.set(key, cached);
    return cached;
  }

  let content: ReactElement;
  try {
    ({ content } = await compileMDX({
      source,
      ...mdxRenderProps(cards, page),
    }));
  } catch (error) {
    const from = contentDir(file);
    console.error(
      `Cannot render ${field || 'body'} of "${from}": ${mdxProblem(error, source, from, field)}`,
    );
    content = <p>This text could not be displayed.</p>;
  }

  if (compileCache.size >= COMPILE_CACHE_MAX) {
    const oldest = compileCache.keys().next().value;
    if (oldest !== undefined) compileCache.delete(oldest);
  }
  compileCache.set(key, content);
  return content;
}
