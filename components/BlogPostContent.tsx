import Image from 'next/image';
import Link from 'next/link';
import { ArrowUp } from 'lucide-react';
import Container from '@/components/Container';
import CoverImage from '@/components/CoverImage';
import LightboxTrigger from '@/components/LightboxTrigger';
import Surface from '@/components/Surface';
import BackButton from '@/components/BackButton';
import ShareButton from '@/components/ShareButton';
import PostMeta from '@/components/PostMeta';
import TagList from '@/components/TagList';
import PostNav from '@/components/PostNav';
import TableOfContents from '@/components/TableOfContents';
import { coverFit, localImageDimensions } from '@/lib/image';
import { PROSE, PROSE_CODE } from '@/lib/prose';
import { avatarSrc, siteConfig } from '@/lib/site';
import type { BlogPost, PostLink } from '@/lib/mdx';

const HEADER_COVER =
  'relative photo-edge aspect-video rounded-3xl overflow-hidden mb-10';

export default async function BlogPostContent({
  post,
  prev,
  next,
  children,
}: {
  post: BlogPost;
  prev?: PostLink;
  next?: PostLink;
  children: React.ReactNode;
}) {
  const avatar = avatarSrc() ?? '';
  const avatarDims = await localImageDimensions(avatar);
  const coverDims = post.meta.image
    ? await localImageDimensions(post.meta.image)
    : null;
  const cover = (
    <CoverImage
      src={post.meta.image}
      alt=""
      priority
      sizes="(max-width: 896px) 100vw, 736px"
      fit={await coverFit(post.meta.image, 16 / 9)}
      unoptimized={coverDims?.unoptimized}
    />
  );
  const toc = post.headings;
  // Fewer than four sections is shorter than the list describing them.
  const showToc = toc.length > 0 && (post.meta.toc ?? toc.length >= 4);
  // w-full: auto margins would size the grid item to its widest diagram.
  // The back link stays outside <article> so read-aloud features skip it.
  const article = (
    <Container size="md" className="lg:col-start-2 lg:row-start-1 lg:w-full">
      <BackButton href="/blog" label="Back to Blog" />

      <Surface as="article" padding="lg" className="surface-opaque mt-6">
        <header className="mb-10">
          <div className="mx-auto max-w-measure">
            <TagList tags={post.meta.tags} link className="mb-6" />

            <h1 className="text-4xl md:text-5xl lg:text-6xl font-display font-bold tracking-tight mb-4">
              {post.meta.title}
            </h1>

            <div className="mb-10 flex items-center justify-between gap-4">
              <PostMeta
                date={post.meta.date}
                readTime={post.meta.readTime}
                updated={post.meta.updated}
              />
              <ShareButton title={post.meta.title} />
            </div>
          </div>

          {post.meta.image && coverDims ? (
            <LightboxTrigger
              src={post.meta.image}
              alt={post.meta.title}
              {...coverDims}
              className={`${HEADER_COVER} block w-full`}
            >
              {cover}
            </LightboxTrigger>
          ) : (
            <div className={HEADER_COVER}>{cover}</div>
          )}
        </header>

        {showToc && (
          <nav aria-label="Table of contents" className="lg:hidden">
            <details className="mx-auto mb-10 max-w-measure card-surface p-5">
              <summary className="cursor-pointer font-mono text-xs uppercase tracking-wider text-gray-500 dark:text-gray-400">
                Contents
              </summary>
              <ol className="mt-3">
                {toc.map((item, i) => (
                  <li
                    key={`${item.id}-${i}`}
                    className={item.depth === 3 ? 'ml-5' : ''}
                  >
                    <a
                      href={`#${item.id}`}
                      className="block py-0.5 text-sm text-gray-700 hover:text-accent-text dark:text-gray-300 transition-colors"
                    >
                      {item.text}
                    </a>
                  </li>
                ))}
              </ol>
            </details>
          </nav>
        )}

        <div className={`${PROSE} ${PROSE_CODE} measure`}>{children}</div>

        <footer className="mt-16 pt-8 border-t border-gray-200 dark:border-gray-800">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-4">
              {avatarDims ? (
                <Image
                  src={avatar}
                  alt=""
                  width={48}
                  height={48}
                  unoptimized={avatarDims.unoptimized}
                  className="rounded-full"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-12 h-12 rounded-full bg-gradient-to-br from-accent/30 to-accent-2/30" />
              )}
              <div>
                <Link
                  prefetch={false}
                  href="/about"
                  rel="author"
                  className="font-bold hover:text-accent-text transition-colors"
                >
                  {siteConfig.author}
                </Link>
              </div>
            </div>

            <ShareButton title={post.meta.title} />
          </div>

          <PostNav prev={prev} next={next} />
        </footer>
      </Surface>

      {/* The skip link's target: focus restarts at the top, not just the scroll. */}
      <a
        href="#main-content"
        className="mt-8 inline-flex items-center gap-2 text-gray-600 dark:text-gray-400 hover:text-accent-text transition-colors"
      >
        <ArrowUp size={16} aria-hidden /> Back to top
      </a>
    </Container>
  );
  if (!showToc) return article;

  // The rail's column never narrows below 13rem: narrow windows shift the
  // article right instead of dropping the rail.
  return (
    <div className="lg:grid lg:grid-cols-[minmax(13rem,1fr)_minmax(0,56rem)_minmax(0,1fr)]">
      <TableOfContents items={toc}>{article}</TableOfContents>
    </div>
  );
}
