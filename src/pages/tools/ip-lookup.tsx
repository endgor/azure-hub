import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import Link from 'next/link';
import Layout from '@/components/Layout';
import { ipLookupTour } from '@/components/tour/tours';
import LookupForm from '@/components/LookupForm';
import RecentChangesCard from '@/components/RecentChangesCard';
import IpLookupResults from '@/components/IpLookupResults';
import { classifySearchInput } from '@/lib/utils/searchClassifier';
import type { AzureIpAddress } from '@/types/azure';
import LoadingSpinner from '@/components/shared/LoadingSpinner';
import ErrorBox from '@/components/shared/ErrorBox';


interface LookupParams {
  ipOrDomain: string;
  region: string;
  service: string;
}

interface ApiResponse {
  results: AzureIpAddress[];
  query?: {
    ipOrDomain?: string;
    region?: string;
    service?: string;
  };
  total: number;
  error?: string;
  notFound?: boolean;
  message?: string;
}

/**
 * Fetches IP lookup data from the server-side API.
 * This eliminates the 4MB+ download of AzureCloud.json to the browser.
 * All CIDR matching and DNS resolution happens server-side.
 */
const fetchLookup = async ({ ipOrDomain, region, service }: LookupParams): Promise<ApiResponse> => {
  const params = new URLSearchParams();
  if (ipOrDomain) params.set('ipOrDomain', ipOrDomain);
  if (region) params.set('region', region);
  if (service) params.set('service', service);

  const response = await fetch(`/api/ipLookup?${params.toString()}`);
  if (!response.ok) {
    throw new Error(
      response.status === 429
        ? 'Too many lookups. Please try again in a minute.'
        : 'Failed to load data. Please check your input and try again.'
    );
  }

  return await response.json() as ApiResponse;
};


export default function IpLookupPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ApiResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [queryParams, setQueryParams] = useState({
    initialQuery: '',
    initialRegion: '',
    initialService: ''
  });

  useEffect(() => {
    if (router.isReady) {
      setQueryParams({
        initialQuery: (router.query.ipOrDomain as string) || '',
        initialRegion: (router.query.region as string) || '',
        initialService: (router.query.service as string) || ''
      });
    }
  }, [router.isReady, router.query]);

  const { initialQuery, initialRegion, initialService } = queryParams;

  useEffect(() => {
    setError(null);
  }, [initialQuery, initialRegion, initialService]);

  const lookupParams = useMemo<LookupParams | null>(() => {
    if (!router.isReady) return null;

    // Don't fetch if there are no search parameters
    if (!initialQuery && !initialRegion && !initialService) {
      return null;
    }

    return { ipOrDomain: initialQuery, region: initialRegion, service: initialService };
  }, [router.isReady, initialQuery, initialRegion, initialService]);

  useEffect(() => {
    if (!lookupParams) {
      setData(null);
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    const fetchData = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const result = await fetchLookup(lookupParams);
        if (!cancelled) setData(result);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load data. Please check your input and try again.');
        setData(null);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchData();

    return () => {
      cancelled = true;
    };
  }, [lookupParams]);

  const isError = error || (data && 'error' in data && !data.notFound);
  const isNotFound = data?.notFound === true;
  const errorMessage = error || (isError && data && 'error' in data ? data.error : null);
  const notFoundMessage = isNotFound && data?.message ? data.message : null;
  const results = data && !isError && data.results ? data.results : [];

  const pageTitle = useMemo(() => {
    const parts = [];
    if (initialQuery) parts.push(`IP/Domain: ${initialQuery}`);
    if (initialService) parts.push(`Service: ${initialService}`);
    if (initialRegion) parts.push(`Region: ${initialRegion}`);
    return parts.join(', ') || 'All Results';
  }, [initialQuery, initialService, initialRegion]);

  return (
    <Layout
      tour={ipLookupTour}
      title="Azure IP Lookup - Verify IP Addresses & Service Tags"
      description="Check if an IP address, CIDR range, or hostname belongs to Microsoft Azure. Search across all public, government, and China cloud regions with service tag filtering."
      keywords={[
        'azure ip lookup',
        'azure ip checker',
        'azure ip ranges',
        'azure ip address lookup',
        'azure service tags',
        'azure cidr lookup',
        'microsoft azure ip',
        'azure networking tools',
        'verify azure ip',
        'azure ip verification'
      ]}
      breadcrumbs={[
        { name: 'Home', url: 'https://azurehub.org/' },
        { name: 'IP Lookup', url: 'https://azurehub.org/tools/ip-lookup/' }
      ]}
      toolSchema={{
        name: 'Azure IP Lookup Tool',
        applicationCategory: 'DeveloperApplication',
        offers: { price: '0' }
      }}
    >
      <section className="space-y-10">
        <div className="space-y-2 md:space-y-3">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3]/[0.08] px-3 py-1 text-xs font-semibold text-[#0060c8] dark:bg-[#0A84FF]/[0.14] dark:text-[#5aa9ff]">
            Networking
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 md:text-3xl lg:text-4xl">Azure IP Lookup</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 max-w-3xl">
            Search Azure public IP ranges across all service tags and regions. Look up an IP address, CIDR block, or FQDN such as mystorage.file.core.windows.net to identify the Azure service and network boundary behind it.
          </p>
        </div>


        <div data-tour="ip-lookup-search">
          <LookupForm
            initialValue={initialQuery}
            initialRegion={initialRegion}
            initialService={initialService}
            variant="full-width"
          />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-6">
            {isLoading && (
              <div className="surface flex flex-col items-center gap-4 p-8">
                <LoadingSpinner size="lg" label="Looking up Azure IP information..." />
              </div>
            )}

            {isError && errorMessage && (
              <ErrorBox>
                {errorMessage}
              </ErrorBox>
            )}

            {isNotFound && notFoundMessage && (
              <ErrorBox variant="warning">
                {notFoundMessage}
              </ErrorBox>
            )}

            {!isLoading && !isError && results.length > 0 && (
              <IpLookupResults
                results={results}
                query={pageTitle}
              />
            )}

            {!initialQuery && !initialRegion && !initialService && (
              <section className="surface p-2">
                <div className="px-4 pt-4 pb-2">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Try an example</h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    Click any value to run the lookup — IPs, CIDRs, hostnames, service tags, or Azure regions.
                  </p>
                </div>
                <ul className="space-y-1 p-1">
                  {SAMPLE_QUERIES.map((item) => (
                    <li key={item.label}>
                      <Link
                        href={{ pathname: '/tools/ip-lookup', query: classifySearchInput(item.example) }}
                        className="group flex items-center gap-4 rounded-2xl px-3 py-3 transition-all duration-300 ease-soft hover:bg-[var(--surface-bg)] hover:shadow-soft active:scale-[0.99] dark:hover:bg-white/[0.04]"
                      >
                        <span className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl transition-transform duration-300 ease-soft group-hover:scale-105 group-hover:-rotate-3 ${item.accent}`}>
                          {item.icon}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            {item.label}
                          </span>
                          <span className="break-all font-mono text-sm font-semibold text-slate-900 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">
                            {item.example}
                          </span>
                          <span className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                            {item.description}
                          </span>
                        </div>
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={1.8}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-8 w-8 flex-shrink-0 -translate-x-2 rounded-full bg-[#0071e3] p-2 text-white opacity-0 shadow-soft-accent transition-all duration-300 ease-soft group-hover:translate-x-0 group-hover:opacity-100 dark:bg-[#0A84FF]"
                          aria-hidden="true"
                        >
                          <path d="M9 6l6 6-6 6" />
                        </svg>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <aside data-tour="ip-lookup-changes">
            <RecentChangesCard />
          </aside>
        </div>
      </section>
    </Layout>
  );
}

const SAMPLE_QUERIES = [
  {
    label: 'IP Address',
    example: '40.112.127.224',
    description: 'Verify if an IPv4 address belongs to Azure.',
    accent: 'bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
        <circle cx="12" cy="12" r="2.5" />
      </svg>
    )
  },
  {
    label: 'CIDR Range',
    example: '74.7.51.32/29',
    description: 'Find Azure service tags covering a CIDR block.',
    accent: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        <path d="M15 4 9 20" />
        <path d="M5 8.5h3M5 15.5h3M16 8.5h3M16 15.5h3" />
      </svg>
    )
  },
  {
    label: 'Hostname (DNS)',
    example: 'management.azure.com',
    description: 'Resolve hostname to IP and find matching service tags.',
    accent: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <ellipse cx="12" cy="12" rx="9" ry="4" />
        <path d="M3 12h18M12 3v18" />
      </svg>
    )
  },
  {
    label: 'Service Tag',
    example: 'Storage',
    description: 'Explore addresses assigned to a specific service tag.',
    accent: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
        <circle cx="7.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
      </svg>
    )
  },
  {
    label: 'Region',
    example: 'WestEurope',
    description: 'List ranges available in an Azure region.',
    accent: 'bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        <path d="M12 21s-7-7.5-7-12a7 7 0 1 1 14 0c0 4.5-7 12-7 12z" />
        <circle cx="12" cy="9" r="2.5" />
      </svg>
    )
  }
];
