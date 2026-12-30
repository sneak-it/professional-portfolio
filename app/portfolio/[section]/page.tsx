import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  getSection,
  getProjectItems,
  getPhotographyGalleries,
} from '@/lib/portfolio';
import { breadcrumbJsonLd } from '@/lib/jsonld';
import { pageMetadata } from '@/lib/metadata';
import JsonLd from '@/components/JsonLd';
import { CachedMDX } from '@/components/MDXComponents';
import SectionGalleryList from './SectionGalleryList';
import SectionProjectList from './SectionProjectList';

// Rendered per request: the bind-mounted content/ dir and the runtime site
// config both apply immediately.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ section: string }>;
}): Promise<Metadata> {
  const { section } = await params;
  const config = getSection(section);
  if (!config) return {};

  const url = `/portfolio/${config.slug}`;

  return pageMetadata({
    title: config.name,
    description: config.description,
    path: url,
  });
}

export default async function PortfolioSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  const config = getSection(section);
  if (!config) notFound();
  const note = config.note ? (
    <CachedMDX
      source={config.note}
      page={`/portfolio/${config.slug}`}
      file="portfolio.mdx"
      field={`sections.${config.slug}.note`}
    />
  ) : undefined;

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: 'Home', path: '/' },
          { name: 'Portfolio', path: '/portfolio' },
          { name: config.name, path: `/portfolio/${config.slug}` },
        ])}
      />
      {config.type === 'gallery' ? (
        <SectionGalleryList
          title={config.name}
          description={config.description}
          galleries={getPhotographyGalleries()}
          note={note}
        />
      ) : (
        <SectionProjectList
          title={config.name}
          description={config.description}
          projects={getProjectItems(config.slug)}
          note={note}
        />
      )}
    </>
  );
}
