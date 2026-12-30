import type { ReactNode } from 'react';
import Link from 'next/link';
import CoverImage from '@/components/CoverImage';
import {
  coverFit,
  coverSizes,
  loadableCover,
  localImageDimensions,
} from '@/lib/image';

// Width over height of an `aspect-*` class; Infinity (never widened) if unknown.
function boxAspect(aspect: string): number {
  if (aspect === 'aspect-square') return 1;
  if (aspect === 'aspect-video') return 16 / 9;
  const m = /^aspect-\[?(\d+)\/(\d+)\]?$/.exec(aspect);
  return m ? Number(m[1]) / Number(m[2]) : Infinity;
}

/**
 * Overlay cover card: full-bleed image under a darkening gradient, with a
 * bottom title block and optional description, meta row, and badge. Shared by
 * the portfolio hub and the photography grid.
 */
export default async function CoverCard({
  href,
  coverImage,
  title,
  description,
  sizes,
  aspect = 'aspect-[4/5]',
  priority = false,
  meta,
  badge,
}: {
  href: string;
  coverImage: string | null;
  title: string;
  description?: string;
  sizes: string;
  aspect?: string;
  priority?: boolean;
  meta?: ReactNode;
  badge?: ReactNode;
}) {
  const box = boxAspect(aspect);
  const src = await loadableCover(coverImage);
  // Photo-led: a photo survives a deeper crop than a screenshot.
  const fit = await coverFit(src, box, 0.5);
  return (
    <Link
      prefetch={false}
      href={href}
      className={`not-prose group block relative photo-edge rounded-3xl overflow-hidden ${aspect} bg-gray-100 dark:bg-gray-900`}
    >
      <CoverImage
        src={src}
        alt=""
        priority={priority}
        sizes={fit ? sizes : await coverSizes(src, sizes, box)}
        fit={fit}
        unoptimized={(await localImageDimensions(src))?.unoptimized}
        className="transition-transform duration-700 group-hover:scale-105"
      />
      {badge && (
        <div className="absolute top-6 right-6 w-10 h-10 rounded-full bg-white/15 backdrop-blur flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity duration-300">
          {badge}
        </div>
      )}

      {/* Scrim on the text block, so it is 60% black up to the first line. */}
      <div className="absolute bottom-0 left-0 right-0 p-8 pt-16 cover-scrim transform translate-y-2 group-hover:translate-y-0 transition-transform duration-300">
        {meta}
        <h2 className="text-2xl font-bold text-white">{title}</h2>
        {description && (
          <p className="mt-2 text-white/90 text-sm line-clamp-2">
            {description}
          </p>
        )}
      </div>
    </Link>
  );
}
