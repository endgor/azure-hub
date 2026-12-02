import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import type { GetStaticProps } from 'next';
import Layout from '@/components/Layout';
import SearchInput from '@/components/shared/SearchInput';
import ErrorBox from '@/components/shared/ErrorBox';
import { copyToClipboard } from '@/lib/clipboard';

export const getStaticProps: GetStaticProps = async () => {
  return { props: {} };
};

interface UserRealmResult {
  nameSpaceType: 'Managed' | 'Federated' | 'Unknown';
  federationProtocol?: string;
  federationBrandName?: string;
  cloudInstanceName?: string;
}

interface TenantLookupResponse {
  input: { domain: string };
  tenant: {
    tenantId: string;
    defaultDomainName?: string;
    displayName?: string;
    federationBrandName?: string | null;
  };
  metadata?: {
    cloud_instance_name?: string;
    tenant_region_scope?: string;
    tenant_region_sub_scope?: string;
    authorization_endpoint?: string;
    issuer?: string;
    [key: string]: unknown;
  };
  userRealm?: UserRealmResult;
  derived: {
    azureAdInstance?: string;
    tenantScope?: string;
  };
  fetchedAt: string;
}

interface TenantHistoryEntry {
  domain: string;
  tenantId: string;
  timestamp: string;
}

const HISTORY_STORAGE_KEY = 'azurehub:tenantLookupHistory:v1';

function getTenantLookupEndpoint(): string {
  const rawTenantLookupBase = process.env.NEXT_PUBLIC_TENANT_LOOKUP_API_BASE?.trim();

  if (!rawTenantLookupBase) {
    return '/api/tenantLookup';
  }

  try {
    const normalizedBase = new URL(rawTenantLookupBase);
    normalizedBase.pathname = normalizedBase.pathname.replace(/\/+$/, '') + '/api/tenantLookup';
    normalizedBase.search = '';
    normalizedBase.hash = '';
    return normalizedBase.toString();
  } catch {
    return '/api/tenantLookup';
  }
}

const TENANT_LOOKUP_ENDPOINT = getTenantLookupEndpoint();

const domainRegex =
  /^(?=.{1,255}$)(?!-)(?:[a-z0-9-]{0,62}[a-z0-9]\.)+[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/i;

export default function TenantLookupPage() {
  const [domain, setDomain] = useState('');
  const [result, setResult] = useState<TenantLookupResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<TenantHistoryEntry[]>([]);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const stored = window.localStorage.getItem(HISTORY_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as TenantHistoryEntry[];
        setHistory(parsed);
      }
    } catch {
      // Ignore storage parsing issues
    }
  }, []);

  const persistHistory = useCallback((entry: TenantHistoryEntry) => {
    setHistory((prev) => {
      const existing = prev.filter((item) => item.domain !== entry.domain);
      const updated = [entry, ...existing].slice(0, 6);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(updated));
      }
      return updated;
    });
  }, []);

  const clearHistory = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(HISTORY_STORAGE_KEY);
    }
    setHistory([]);
  }, []);

  const handleCopy = useCallback(async (label: string, value: string) => {
    try {
      await copyToClipboard(value);
      setCopiedField(label);
      window.setTimeout(() => setCopiedField(null), 1500);
    } catch {
      // Both the Clipboard API and the execCommand fallback failed
    }
  }, []);

  const handleLookup = useCallback(
    async (lookupDomain: string) => {
      const normalized = lookupDomain.trim().toLowerCase();
      if (!normalized || !domainRegex.test(normalized)) {
        setError('Enter a valid domain such as contoso.com.');
        setResult(null);
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        const response = await fetch(TENANT_LOOKUP_ENDPOINT, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ domain: normalized }),
        });

        const payload = await response.json();

        if (!response.ok) {
          setResult(null);
          setError(payload?.message || payload?.error || 'Tenant lookup failed. Please try again.');
          return;
        }

        setResult(payload as TenantLookupResponse);
        persistHistory({
          domain: normalized,
          tenantId: payload?.tenant?.tenantId ?? '',
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error occurred.';
        setError(message);
        setResult(null);
      } finally {
        setIsLoading(false);
      }
    },
    [persistHistory]
  );

  const performLookup = useCallback(() => {
    void handleLookup(domain);
  }, [domain, handleLookup]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    performLookup();
  };

  const summaryFields = useMemo(() => {
    if (!result) return [];

    const fields: { label: string; value: string; wide?: boolean }[] = [];

    if (result.tenant.defaultDomainName) {
      fields.push({ label: 'Default domain', value: result.tenant.defaultDomainName });
    }
    fields.push({ label: 'Azure AD instance', value: result.derived.azureAdInstance ?? 'Unknown' });
    fields.push({
      label: 'Tenant scope',
      value: result.derived.tenantScope ?? 'Not applicable',
    });
    if (result.userRealm && result.userRealm.nameSpaceType !== 'Unknown') {
      fields.push({ label: 'Authentication type', value: result.userRealm.nameSpaceType });
      if (result.userRealm.federationProtocol) {
        fields.push({ label: 'Federation protocol', value: result.userRealm.federationProtocol });
      }
    }
    if (result.metadata?.issuer) {
      fields.push({ label: 'Issuer', value: result.metadata.issuer, wide: true });
    }

    return fields;
  }, [result]);

  return (
    <Layout
      title="Azure Tenant ID Lookup - Find Any Entra Tenant ID"
      description="Enter a domain and get its Microsoft Entra tenant ID, default domain, and cloud instance in seconds. Free, no sign-in and no Azure access needed."
      keywords={[
        'azure tenant lookup',
        'tenant id lookup',
        'azure id lookup',
        'tenant domain lookup',
        'tenant lookup microsoft',
        'entra tenant lookup',
        'azure ad tenant id',
        'microsoft tenant discovery',
        'azure tenant id finder',
        'entra id tenant lookup'
      ]}
      breadcrumbs={[
        { name: 'Home', url: 'https://azurehub.org/' },
        { name: 'Tenant Lookup', url: 'https://azurehub.org/tools/tenant-lookup/' }
      ]}
      toolSchema={{
        name: 'Azure Tenant Lookup Tool',
        applicationCategory: 'DeveloperApplication',
        offers: { price: '0' }
      }}
    >
      <section className="space-y-10">
        <div className="space-y-2 md:space-y-3">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3]/[0.08] px-3 py-1 text-xs font-semibold text-[#0060c8] dark:bg-[#0A84FF]/[0.14] dark:text-[#5aa9ff]">Identity</p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 md:text-3xl lg:text-4xl">Azure Tenant Lookup</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 max-w-3xl">
            Discover Azure AD tenant information from domain names. Retrieve tenant names, GUIDs, Azure AD instances, and tenant scope details.
          </p>
        </div>

        <form onSubmit={onSubmit} role="search" aria-label="Tenant lookup">
          <label className="sr-only" htmlFor="tenant-domain">
            Enter a tenant-verified domain name
          </label>
          <SearchInput
            id="tenant-domain"
            inputMode="email"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Enter tenant domain (contoso.com)"
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
            maxWidth="full"
            isLoading={isLoading}
            onIconClick={performLookup}
          />
        </form>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-6">
            {error && (
              <ErrorBox title="Lookup failed">
                {error}
              </ErrorBox>
            )}

            {result && !error && (
              <div className="surface space-y-5 p-5 md:p-6">
                <div className="flex items-start gap-4">
                  <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden="true">
                      <path d="M4 21V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v15M16 10h2a2 2 0 0 1 2 2v9M3 21h18M8 8h4M8 12h4M8 16h4" />
                    </svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      {result.tenant.displayName ?? result.input.domain}
                    </h2>
                    <p className="truncate text-sm text-slate-500 dark:text-slate-400">{result.input.domain}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {result.userRealm && result.userRealm.nameSpaceType !== 'Unknown' && (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                          {result.userRealm.nameSpaceType}
                        </span>
                      )}
                      {result.metadata?.cloud_instance_name && (
                        <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
                          {result.metadata.cloud_instance_name}
                        </span>
                      )}
                      <span className="rounded-full bg-slate-900/[0.05] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-slate-500 dark:bg-white/[0.07] dark:text-slate-400">
                        {new Date(result.fetchedAt).toLocaleTimeString()}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 rounded-2xl surface-well p-2 pl-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Tenant ID</p>
                    <p className="font-mono text-[15px] font-semibold text-slate-900 [overflow-wrap:anywhere] dark:text-slate-100 xl:text-lg">
                      {result.tenant.tenantId}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('Tenant ID', result.tenant.tenantId)}
                    className="press flex flex-shrink-0 items-center gap-2 rounded-full bg-[#0071e3] px-4 py-2 text-sm font-semibold text-white shadow-soft-accent hover:bg-[#0077ed] dark:bg-[#0A84FF]"
                  >
                    {copiedField === 'Tenant ID' ? CHECK_ICON : COPY_ICON}
                    {copiedField === 'Tenant ID' ? 'Copied' : 'Copy'}
                  </button>
                </div>

                <dl className="grid gap-2 sm:grid-cols-2">
                  {summaryFields.map((field) => (
                    <div
                      key={field.label}
                      className={`group relative rounded-2xl bg-slate-900/[0.025] px-4 py-3 pr-12 transition-colors hover:bg-slate-900/[0.045] dark:bg-white/[0.03] dark:hover:bg-white/[0.05] ${
                        field.wide ? 'sm:col-span-2' : ''
                      }`}
                    >
                      <dt className="text-xs font-semibold text-slate-500 dark:text-slate-400">{field.label}</dt>
                      <dd className="mt-0.5 text-sm font-semibold [overflow-wrap:anywhere] text-slate-900 dark:text-slate-100">{field.value}</dd>
                      <button
                        type="button"
                        onClick={() => void handleCopy(field.label, field.value)}
                        aria-label={copiedField === field.label ? `${field.label} copied` : `Copy ${field.label}`}
                        className="press absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--surface-bg)] text-slate-400 opacity-0 shadow-soft-sm hover:text-slate-700 focus-visible:opacity-100 group-hover:opacity-100 dark:hover:text-slate-200 max-sm:opacity-100"
                      >
                        {copiedField === field.label ? CHECK_ICON : COPY_ICON}
                      </button>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            {!error && !result && (
              <section className="surface p-2">
                <div className="px-4 pt-4 pb-2">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Try an example</h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    Click any domain to look up its tenant.
                  </p>
                </div>
                <ul className="space-y-1 p-1">
                  {EXAMPLE_DOMAINS.map((item) => (
                    <li key={item.domain}>
                      <button
                        type="button"
                        onClick={() => {
                          setDomain(item.domain);
                          void handleLookup(item.domain);
                        }}
                        className="group flex w-full items-center gap-4 rounded-2xl px-3 py-3 text-left transition-all duration-300 ease-soft hover:bg-[var(--surface-bg)] hover:shadow-soft active:scale-[0.99] dark:hover:bg-white/[0.04]"
                      >
                        <span className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl transition-transform duration-300 ease-soft group-hover:scale-105 group-hover:-rotate-3 ${item.accent}`}>
                          {item.icon}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            {item.label}
                          </span>
                          <span className="break-all font-mono text-sm font-semibold text-slate-900 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">
                            {item.domain}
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
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <aside className="space-y-4">
            <section className="surface p-2">
              <h3 className="px-3 pb-1 pt-3 text-base font-bold text-slate-900 dark:text-slate-100">What you&apos;ll see</h3>
              <ul className="space-y-1 p-1">
                {RESULT_FIELDS.map((field) => (
                  <li key={field.title} className="flex items-start gap-3 rounded-2xl px-2 py-2.5">
                    <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl ${field.accent}`}>
                      {field.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{field.title}</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {field.values.map((value) => (
                          <span
                            key={value}
                            className={`rounded-full bg-slate-900/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-white/[0.07] dark:text-slate-300 ${
                              value.startsWith('*.') ? 'font-mono' : ''
                            }`}
                          >
                            {value}
                          </span>
                        ))}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            {history.length > 0 && (
              <section className="surface p-1">
                <div className="flex items-center justify-between px-4 pt-4 pb-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Recent lookups</h3>
                  <button
                    type="button"
                    onClick={clearHistory}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    Clear
                  </button>
                </div>
                <ul className="space-y-0.5 px-1 pb-1">
                  {history.map((entry) => (
                    <li key={entry.domain}>
                      <button
                        type="button"
                        onClick={() => {
                          setDomain(entry.domain);
                          void handleLookup(entry.domain);
                        }}
                        className="group flex w-full flex-col gap-0.5 rounded-2xl px-3 py-2.5 text-left transition-all duration-300 ease-soft hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.04]"
                      >
                        <span className="truncate text-sm font-semibold text-slate-900 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">
                          {entry.domain}
                        </span>
                        <span className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {entry.tenantId || 'unknown'}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </div>
      </section>
    </Layout>
  );
}

const COPY_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
    <rect x="9" y="9" width="11" height="11" rx="2.5" />
    <path d="M5 15V6a2 2 0 0 1 2-2h9" />
  </svg>
);

const CHECK_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
    <path d="M5 13l4 4L19 7" />
  </svg>
);

const RESULT_FIELDS = [
  {
    title: 'Tenant identity',
    values: ['Tenant ID (GUID)', 'Display name'],
    accent: 'bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="3" />
        <circle cx="9" cy="11" r="2" />
        <path d="M6.5 16c.6-1.3 1.5-2 2.5-2s1.9.7 2.5 2M14 10h4M14 13.5h3" />
      </svg>
    )
  },
  {
    title: 'Default domain',
    values: ['*.onmicrosoft.com'],
    accent: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" />
      </svg>
    )
  },
  {
    title: 'Cloud instance',
    values: ['Public', 'Government', 'China'],
    accent: 'bg-sky-50 text-sky-600 dark:bg-sky-500/10 dark:text-sky-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]" aria-hidden="true">
        <path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4.25 4.25 0 0 1-.5 8.5z" />
      </svg>
    )
  },
  {
    title: 'Federation, if configured',
    values: ['Brand name', 'Protocol'],
    accent: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]" aria-hidden="true">
        <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
        <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
      </svg>
    )
  },
  {
    title: 'OIDC endpoints',
    values: ['Issuer', 'Authorization endpoint'],
    accent: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]" aria-hidden="true">
        <circle cx="8" cy="15" r="4" />
        <path d="M10.85 12.15 19 4M16 7l2.5 2.5M14 9l2 2" />
      </svg>
    )
  }
];

const EXAMPLE_DOMAINS = [
  {
    label: 'Microsoft Corp',
    domain: 'microsoft.com',
    description: 'Microsoft’s flagship Entra tenant — worldwide scope.',
    accent: 'bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        <path d="M3 21h18M5 21V7l7-4 7 4v14" />
        <path d="M9 10h.01M9 14h.01M9 18h.01M15 10h.01M15 14h.01M15 18h.01" />
      </svg>
    )
  },
  {
    label: 'GitHub',
    domain: 'github.com',
    description: 'Microsoft-owned developer platform with a distinct tenant.',
    accent: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        <path d="M8 6l-5 6 5 6M16 6l5 6-5 6M14 4l-4 16" />
      </svg>
    )
  },
  {
    label: 'NASA',
    domain: 'nasa.gov',
    description: 'Federal agency tenant — typically Azure Government scope.',
    accent: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        <path d="M12 21s8-4 8-10V5l-8-3-8 3v6c0 6 8 10 8 10z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    )
  }
];
