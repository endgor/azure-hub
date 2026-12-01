import { GetStaticPaths, GetStaticProps } from 'next';
import Link from 'next/link';
import Layout from '@/components/Layout';
import GuideContent from '@/components/GuideContent';
import GuideTOC from '@/components/GuideTOC';
import type { Guide } from '@/types/guide';
import siteData from '@/generated/site-data.json';
import type { GeneratedSiteData } from '@/types/generatedSiteData';

interface GuidePageProps {
  guide: Guide;
}

export default function GuidePage({ guide }: GuidePageProps) {
  return (
    <Layout
      title={`${guide.meta.title} - Azure Hub Guides`}
      description={guide.meta.description}
      keywords={[...guide.meta.tags, guide.meta.category]}
      canonicalUrl={`https://azurehub.org/guides/${guide.category}/${guide.slug}/`}
      articleSchema={{
        headline: guide.meta.title,
        description: guide.meta.description,
        datePublished: guide.meta.date,
        dateModified: guide.meta.date
      }}
    >
      <div className="space-y-6">
        {/* Breadcrumb */}
        <nav className="flex min-w-0 items-center gap-2 text-sm">
          <Link
            href="/guides/"
            className="press inline-flex flex-shrink-0 items-center gap-1.5 rounded-full bg-[#0071e3]/[0.08] px-3 py-1 text-xs font-semibold text-[#0060c8] hover:bg-[#0071e3]/[0.14] dark:bg-[#0A84FF]/[0.14] dark:text-[#5aa9ff]"
          >
            <span aria-hidden="true">←</span> Guides
          </Link>
          <span className="truncate text-xs text-slate-500 dark:text-slate-400">{guide.meta.title}</span>
        </nav>

        {/* Header */}
        <div className="space-y-3">
          <h1 className="max-w-4xl text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 md:text-3xl lg:text-4xl">
            {guide.meta.title}
          </h1>
          <p className="max-w-3xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
            {guide.meta.description}
          </p>

          {/* Tags */}
          {guide.meta.tags && guide.meta.tags.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {guide.meta.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center rounded-full bg-[var(--surface-bg)] px-3 py-1 text-xs font-semibold text-slate-600 shadow-soft-sm dark:text-slate-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Content + TOC */}
        <div className="relative flex items-start gap-6">
          <div className="surface min-w-0 flex-1 px-5 py-6 md:px-10 md:py-10">
            <GuideContent html={guide.content || ''} />
          </div>
          {guide.headings && guide.headings.length >= 3 && (
            <div className="hidden w-64 flex-shrink-0 self-stretch xl:block">
              <GuideTOC headings={guide.headings} />
            </div>
          )}
        </div>

        {/* Back to Guides */}
        <div className="pt-2">
          <Link
            href="/guides/"
            className="press inline-flex items-center gap-2 rounded-full bg-[#0071e3]/[0.09] px-5 py-2.5 text-sm font-semibold text-[#0060c8] hover:-translate-y-px hover:bg-[#0071e3]/[0.15] dark:bg-[#0A84FF]/[0.16] dark:text-[#64b0ff]"
          >
            <span aria-hidden="true">←</span> Back to all guides
          </Link>
        </div>
      </div>
    </Layout>
  );
}

export const getStaticPaths: GetStaticPaths = async () => {
  const data = siteData as GeneratedSiteData;
  const slugs = data.guides.guides.map((guide) => ({
    category: guide.category,
    slug: guide.slug
  }));

  return {
    paths: slugs.map((item) => ({
      params: {
        category: item.category,
        slug: item.slug
      }
    })),
    fallback: false
  };
};

export const getStaticProps: GetStaticProps<GuidePageProps> = async ({ params }) => {
  const category = params?.category as string;
  const slug = params?.slug as string;
  const data = siteData as GeneratedSiteData;
  const guide = data.guides.guides.find((item) => item.category === category && item.slug === slug) ?? null;

  if (!guide) {
    return {
      notFound: true
    };
  }

  return {
    props: {
      guide
    }
  };
};
