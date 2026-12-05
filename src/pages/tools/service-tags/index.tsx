import { useState, useMemo, useEffect, useCallback } from 'react';
import type { GetStaticProps } from 'next';
import Link from 'next/link';
import Layout from '@/components/Layout';
import { serviceTagsTour } from '@/components/tour/tours';
import { loadServiceTagsIndex, ServiceTagIndex } from '@/lib/clientIpIndexService';
import { AzureCloudName } from '@/types/azure';
import { filterAndSortByQuery } from '@/lib/searchUtils';
import { CLOUD_LABELS_SHORT as CLOUD_LABELS, CLOUD_STYLES } from '@/lib/cloudConstants';
import SearchInput from '@/components/shared/SearchInput';
import ExportMenu from '@/components/shared/ExportMenu';
import type { ExportOption } from '@/components/shared/ExportMenu';
import { exportToCSV, exportToExcel, exportToMarkdown, type ExportRow } from '@/lib/exportUtils';
import { getDateTimestamp } from '@/lib/filenameUtils';
import LoadingSpinner from '@/components/shared/LoadingSpinner';
import ErrorBox from '@/components/shared/ErrorBox';
import FilterChip from '@/components/shared/FilterChip';
import LastUpdated from '@/components/shared/LastUpdated';
import { getServiceTagPath } from '@/lib/serviceTagUrl';
import siteData from '@/generated/site-data.json';
import type { GeneratedSiteData } from '@/types/generatedSiteData';

interface ServiceTagsPageProps {
  baseServiceTags: string[];
  lastUpdated: string | null;
}

export const getStaticProps: GetStaticProps<ServiceTagsPageProps> = async () => {
  const data = siteData as GeneratedSiteData;
  return {
    props: {
      baseServiceTags: data.serviceTags.baseServiceTags,
      lastUpdated: data.home.lastUpdated,
    },
  };
};

/** Cloud filter options */
type CloudFilter = 'all' | AzureCloudName;

/**
 * Fetcher function for service tags list.
 * Uses lightweight index (~400 KB) instead of full data (~3.9 MB) for 10x faster load.
 */
const clientServiceTagsFetcher = async () => {
  try {
    const serviceTags = await loadServiceTagsIndex();
    return { serviceTags };
  } catch (error) {
    throw error;
  }
};

interface ServiceTagsResponse {
  serviceTags: ServiceTagIndex[];
}

export default function ServiceTags({ baseServiceTags, lastUpdated }: ServiceTagsPageProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [cloudFilter, setCloudFilter] = useState<CloudFilter>('all');
  const [data, setData] = useState<ServiceTagsResponse | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showAll, setShowAll] = useState(false);

  // Fetch service tags on component mount
  useEffect(() => {
    const fetchServiceTags = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const result = await clientServiceTagsFetcher();
        setData(result);
      } catch (err) {
        setError(err as Error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchServiceTags();
  }, []);

  // Filter service tags based on search term and cloud filter
  const cloudFilteredTags = useMemo(() => {
    if (!data?.serviceTags) return [];
    if (cloudFilter === 'all') return data.serviceTags;
    return data.serviceTags.filter(tag => tag.cloud === cloudFilter);
  }, [data?.serviceTags, cloudFilter]);

  const filteredServiceTags = useMemo(() => {
    if (!searchTerm.trim()) return cloudFilteredTags;
    return filterAndSortByQuery(cloudFilteredTags, searchTerm, (tag) => tag.id);
  }, [cloudFilteredTags, searchTerm]);

  // How many tags each service covers once its regional variants are counted.
  const tagsPerService = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tag of cloudFilteredTags) {
      const service = tag.id.split('.')[0];
      counts.set(service, (counts.get(service) ?? 0) + 1);
    }
    return counts;
  }, [cloudFilteredTags]);

  const visibleServices = useMemo(
    () => (tagsPerService.size > 0 ? baseServiceTags.filter((tag) => tagsPerService.has(tag)) : baseServiceTags),
    [baseServiceTags, tagsPerService]
  );

  // Reset "show all" when filters change
  useEffect(() => {
    setShowAll(false);
  }, [searchTerm, cloudFilter]);

  const [isExporting, setIsExporting] = useState(false);

  const cloudsToExport: AzureCloudName[] = cloudFilter === 'all'
    ? [AzureCloudName.AzureCloud, AzureCloudName.AzureChinaCloud, AzureCloudName.AzureUSGovernment]
    : [cloudFilter];

  const fetchAndFlattenIpData = useCallback(async (): Promise<ExportRow[]> => {
    const rows: ExportRow[] = [];
    for (const cloud of cloudsToExport) {
      const res = await fetch(`/data/${cloud}.json`);
      const data = await res.json();
      for (const tag of data.values) {
        for (const prefix of tag.properties.addressPrefixes) {
          rows.push({
            'Cloud': cloud,
            'Service Tag': tag.name,
            'IP Range': prefix,
            'Region': tag.properties.region || 'Global',
            'System Service': tag.properties.systemService,
          });
        }
      }
    }
    return rows;
  }, [cloudsToExport]);

  const cloudLabel = cloudFilter === 'all' ? 'all-clouds' : CLOUD_LABELS[cloudFilter].toLowerCase();

  const exportOptions: ExportOption[] = useMemo(
    () => [
      {
        label: 'Export as CSV',
        format: 'csv',
        extension: '.csv',
        onClick: async () => {
          setIsExporting(true);
          try {
            const rows = await fetchAndFlattenIpData();
            await exportToCSV(rows, `service-tags-ip-ranges_${cloudLabel}_${getDateTimestamp()}.csv`);
          } finally {
            setIsExporting(false);
          }
        },
      },
      {
        label: 'Export as Excel',
        format: 'xlsx',
        extension: '.xlsx',
        onClick: async () => {
          setIsExporting(true);
          try {
            const rows = await fetchAndFlattenIpData();
            await exportToExcel(rows, `service-tags-ip-ranges_${cloudLabel}_${getDateTimestamp()}.xlsx`, 'IP Ranges');
          } finally {
            setIsExporting(false);
          }
        },
      },
      {
        label: 'Export as Markdown',
        format: 'md',
        extension: '.md',
        onClick: async () => {
          setIsExporting(true);
          try {
            const rows = await fetchAndFlattenIpData();
            exportToMarkdown(rows, `service-tags-ip-ranges_${cloudLabel}_${getDateTimestamp()}.md`);
          } finally {
            setIsExporting(false);
          }
        },
      },
    ],
    [fetchAndFlattenIpData, cloudLabel]
  );

  const isSearching = searchTerm.trim().length > 0;
  const showEveryTag = isSearching || showAll;

  const exportMenu = (
    <ExportMenu
      options={exportOptions}
      itemCount={data?.serviceTags ? 1 : 0}
      isExporting={isExporting}
    />
  );

  return (
    <Layout
      tour={serviceTagsTour}
      title="Azure Service Tags - IP Ranges for Every Tag"
      description={`All ${baseServiceTags.length} Azure service tags with their current IP ranges, regional breakdowns and prefix counts. Refreshed daily from Microsoft's published data.`}
      breadcrumbs={[
        { name: 'Home', url: 'https://azurehub.org/' },
        { name: 'Service Tags', url: 'https://azurehub.org/tools/service-tags/' }
      ]}
      toolSchema={{
        name: 'Azure Service Tags Explorer',
        applicationCategory: 'DeveloperApplication',
        offers: { price: '0' }
      }}
    >
      <section className="space-y-10">
        <div className="space-y-2 md:space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-500/80 dark:text-blue-400 md:tracking-[0.3em]">Networking</p>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100 md:text-2xl lg:text-3xl">Azure Service Tags</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 max-w-3xl">
            Browse all Azure service tags with IP address ranges, regional endpoints, and network features. Essential for firewall rules, NSG configuration, and network security planning.
          </p>
          <LastUpdated date={lastUpdated} />
        </div>

        <div data-tour="service-tags-search" className="space-y-3">
          <SearchInput
            placeholder="Search service tags..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            maxWidth="full"
          />

          {/* Cloud filter buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {([
              { value: 'all' as CloudFilter, label: 'All clouds' },
              { value: AzureCloudName.AzureCloud, label: 'Public' },
              { value: AzureCloudName.AzureChinaCloud, label: 'China' },
              { value: AzureCloudName.AzureUSGovernment, label: 'Government' }
            ] as const).map((option) => (
              <FilterChip
                key={option.value}
                active={cloudFilter === option.value}
                onClick={() => setCloudFilter(option.value)}
              >
                {option.label}
              </FilterChip>
            ))}
          </div>
        </div>

        {error && (
          <ErrorBox title="Error loading service tags">
            {error.message}
          </ErrorBox>
        )}

        {!showEveryTag && !error && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="text-sm text-slate-600 dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-slate-100">{visibleServices.length}</span> Azure services
                {cloudFilteredTags.length > 0 && (
                  <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                    {cloudFilteredTags.length} tags including regional variants
                  </span>
                )}
              </div>
              {exportMenu}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visibleServices.map((service) => (
                <Link
                  key={service}
                  href={getServiceTagPath(service)}
                  className="surface group p-4 transition-all duration-300 ease-soft hover:-translate-y-0.5 hover:shadow-soft-lg"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="truncate text-sm font-semibold text-slate-900 transition group-hover:text-sky-700 dark:text-slate-100 dark:group-hover:text-sky-200">
                      {service}
                    </div>
                    {tagsPerService.has(service) && (
                      <span className="flex-shrink-0 text-[11px] text-slate-400 dark:text-slate-500">
                        {tagsPerService.get(service)} tags
                      </span>
                    )}
                  </div>
                </Link>
              ))}
            </div>

            {cloudFilteredTags.length > 0 && (
              <div className="flex justify-center">
                <button
                  onClick={() => setShowAll(true)}
                  className="rounded-lg bg-white px-5 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                >
                  Show all {cloudFilteredTags.length} service tags
                </button>
              </div>
            )}
          </div>
        )}

        {showEveryTag && isLoading && (
          <div className="flex flex-col items-center gap-4 rounded-xl bg-white p-8 dark:bg-slate-900">
            <LoadingSpinner size="lg" label="Loading service tags..." />
          </div>
        )}

        {showEveryTag && !isLoading && data && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
                <span>
                  Showing <span className="font-semibold text-slate-900 dark:text-slate-100">{filteredServiceTags.length}</span> of{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{data.serviceTags.length}</span> service tags
                </span>
                {searchTerm && (
                  <span className="rounded-full bg-[#0071e3]/[0.08] px-3 py-1 text-xs font-semibold text-[#0060c8] dark:bg-[#0A84FF]/[0.14] dark:text-[#5aa9ff]">
                    Match: “{searchTerm}”
                  </span>
                )}
                {!isSearching && (
                  <button
                    onClick={() => setShowAll(false)}
                    className="text-xs text-sky-600 underline decoration-dotted transition hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300"
                  >
                    Back to services
                  </button>
                )}
              </div>
              {exportMenu}
            </div>

            {filteredServiceTags.length > 0 ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredServiceTags.map((serviceTag) => (
                  <Link
                    key={`${serviceTag.id}-${serviceTag.cloud}`}
                    href={`${getServiceTagPath(serviceTag.id)}?cloud=${encodeURIComponent(serviceTag.cloud)}`}
                    className="surface group p-4 transition-all duration-300 ease-soft hover:-translate-y-0.5 hover:shadow-soft-lg"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="truncate text-sm font-semibold text-slate-900 transition group-hover:text-sky-700 dark:text-slate-100 dark:group-hover:text-sky-200">
                        {serviceTag.id}
                      </div>
                      <span className={`inline-block flex-shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${CLOUD_STYLES[serviceTag.cloud]}`}>
                        {CLOUD_LABELS[serviceTag.cloud]}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            ) : searchTerm ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-700 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200">
                <span>No service tags found matching “{searchTerm}”.</span>
                <button
                  onClick={() => setSearchTerm('')}
                  className="underline decoration-dotted text-amber-700 transition hover:text-amber-800 dark:text-amber-200 dark:hover:text-amber-100"
                >
                  Clear search
                </button>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                No service tags available at the moment.
              </div>
            )}
          </div>
        )}
      </section>
    </Layout>
  );
}
