import { GetStaticProps } from 'next';
import Link from 'next/link';
import Layout from '@/components/Layout';
import type { GuideCategory } from '@/types/guide';
import siteData from '@/generated/site-data.json';
import type { GeneratedSiteData } from '@/types/generatedSiteData';

interface GuidesPageProps {
  categories: GuideCategory[];
}

export default function GuidesPage({ categories }: GuidesPageProps) {
  return (
    <Layout
      title="Azure Guides - Quick Reference & Best Practices"
      description="Quick reference guides and best practices for Azure administrators covering VM sizing, networking, private endpoints, RBAC, and Azure Policy automation."
    >
      <div className="space-y-8">
        {/* Header */}
        <div className="space-y-3">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 md:text-3xl lg:text-4xl">
            Azure Guides
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 md:text-base">
            Quick reference guides and best practices for Azure services.
          </p>
        </div>

        {/* Guides List */}
        <div className="space-y-3">
          {categories
            .flatMap((category) => category.guides)
            .sort((a, b) => new Date(b.meta.date).getTime() - new Date(a.meta.date).getTime())
            .map((guide) => (
              <Link
                key={`${guide.category}-${guide.slug}`}
                href={`/guides/${guide.category}/${guide.slug}`}
                className="surface group block p-5 transition-all duration-300 ease-soft hover:-translate-y-0.5 hover:shadow-soft-lg md:p-6"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-3">
                      <h3 className="text-base font-bold text-slate-900 group-hover:text-[#0060c8] dark:text-slate-100 dark:group-hover:text-[#64b0ff]">
                        {guide.meta.title}
                      </h3>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {new Date(guide.meta.date).toLocaleDateString('en-US', {
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric'
                        })}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {guide.meta.description}
                    </p>
                    {guide.meta.tags && guide.meta.tags.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {guide.meta.tags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center rounded-full bg-slate-900/[0.05] px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:bg-white/[0.07] dark:text-slate-300"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <svg
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="h-9 w-9 flex-shrink-0 rounded-full p-2 text-slate-400 transition-all duration-300 ease-soft group-hover:translate-x-1 group-hover:bg-[#0071e3] group-hover:text-white group-hover:shadow-soft-accent dark:group-hover:bg-[#0A84FF]"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
                      clipRule="evenodd"
                    />
                  </svg>
                </div>
              </Link>
            ))}

          {categories.length === 0 && (
            <div className="surface p-8 text-center">
              <p className="text-slate-600 dark:text-slate-300">
                No guides available yet. Check back soon!
              </p>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}

export const getStaticProps: GetStaticProps<GuidesPageProps> = async () => {
  const data = siteData as GeneratedSiteData;

  return {
    props: {
      categories: data.guides.categories
    }
  };
};
