import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import type { GetStaticProps } from 'next';
import Layout from '@/components/Layout';
import { homeTour } from '@/components/tour/tours';
import LastUpdated from '@/components/shared/LastUpdated';
import SearchInput from '@/components/shared/SearchInput';
import { ICONS, type IconKey } from '@/components/layout/icons';
import { classifySearchInput } from '@/lib/utils/searchClassifier';
import siteData from '@/generated/site-data.json';
import type { GeneratedSiteData } from '@/types/generatedSiteData';

interface HomeProps {
  lastUpdated: string | null;
}

// Keep siteData referenced only inside getStaticProps so Next strips the
// generated JSON from the client bundle, as every other page does.
export const getStaticProps: GetStaticProps<HomeProps> = async () => {
  const { lastUpdated } = (siteData as GeneratedSiteData).home;
  return { props: { lastUpdated } };
};

interface Tool {
  badge?: string;
  title: string;
  description: string;
  href: string;
  icon: IconKey;
  accent: string;
}

interface ToolGroup {
  label: string;
  tools: Tool[];
}

const TOOL_GROUPS: ToolGroup[] = [
  {
    label: 'Networking',
    tools: [
      {
        title: 'Service Tags',
        description: 'Browse and search Azure service tags with IP ranges and diff tracking.',
        href: '/tools/service-tags/',
        icon: 'serviceTags',
        accent: 'bg-violet-500/10 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400',
      },
      {
        title: 'Private DNS Zones',
        description: 'Look up which private DNS zones are needed for Azure Private Endpoints.',
        href: '/tools/private-dns-zones/',
        icon: 'privateDns',
        accent: 'bg-indigo-500/10 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400',
      },
      {
        title: 'Subnet Calculator',
        description: 'Plan VNet address space, split subnets visually, and export for deployments.',
        href: '/tools/subnet-calculator/',
        icon: 'subnet',
        accent: 'bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
      },
      {
        title: 'Network Simulator',
        description: 'Design VNets on a canvas and trace packets through routes, NSGs and firewalls.',
        href: '/tools/network-simulator/',
        icon: 'networkSim',
        accent: 'bg-cyan-500/10 text-cyan-600 dark:bg-cyan-500/15 dark:text-cyan-400',
        badge: 'Soon',
      },
    ],
  },
  {
    label: 'Identity',
    tools: [
      {
        title: 'Tenant Lookup',
        description: 'Discover tenant IDs, default domains, and region scope from any domain.',
        href: '/tools/tenant-lookup/',
        icon: 'tenant',
        accent: 'bg-amber-500/10 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
      },
      {
        title: 'Azure RBAC Calculator',
        description: 'Find the least-privileged role for any set of Azure resource actions.',
        href: '/tools/azure-rbac-calculator/',
        icon: 'rbac',
        accent: 'bg-sky-500/10 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400',
      },
      {
        title: 'Entra ID Roles',
        description: 'Find the least-privileged Entra ID role for directory operations.',
        href: '/tools/entraid-roles-calculator/',
        icon: 'entraId',
        accent: 'bg-rose-500/10 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400',
      },
    ],
  },
  {
    label: 'Compute',
    tools: [
      {
        title: 'VM Pricing',
        description: 'Compare Azure VM prices and specs across regions, sizes, and commitment terms.',
        href: '/tools/vm-pricing/',
        icon: 'vmPricing',
        accent: 'bg-teal-500/10 text-teal-600 dark:bg-teal-500/15 dark:text-teal-400',
      },
    ],
  },
];

const QUICK_EXAMPLES = ['40.112.127.224', '74.7.51.32/29', 'management.azure.com', 'Storage', 'WestEurope'];

const ARROW = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
);

function QuickSearchForm({ size = 'lg', id = 'quick-lookup' }: { size?: 'md' | 'lg'; id?: string }) {
  const router = useRouter();
  const [query, setQuery] = useState('');

  const runLookup = (value: string) => {
    if (!value.trim()) return;
    void router.push({ pathname: '/tools/ip-lookup/', query: classifySearchInput(value) });
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    runLookup(query);
  };

  return (
    <form onSubmit={onSubmit} role="search" aria-label="Quick Azure IP lookup" className="w-full">
      <label htmlFor={id} className="sr-only">
        Search an IP, CIDR, hostname, service tag or region
      </label>
      <SearchInput
        id={id}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search an IP, CIDR, hostname, service tag or region…"
        maxWidth="full"
        size={size}
        onIconClick={() => runLookup(query)}
      />
    </form>
  );
}

function ExamplePills({ className = '' }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Try</span>
      {QUICK_EXAMPLES.map((example) => (
        <Link
          key={example}
          href={{ pathname: '/tools/ip-lookup/', query: classifySearchInput(example) }}
          className="press rounded-full bg-[var(--surface-bg)] px-3 py-1 font-mono text-xs text-slate-700 shadow-soft-sm hover:-translate-y-px hover:text-[#0060c8] hover:shadow-soft dark:text-slate-200 dark:hover:text-[#64b0ff]"
        >
          {example}
        </Link>
      ))}
    </div>
  );
}

interface Tile extends Tool {
  category: string;
}

const IP_LOOKUP_TILE: Tile = {
  title: 'IP Lookup',
  description: 'Check if an IP address, CIDR range, or hostname belongs to Azure and see which service tags and regions it maps to.',
  href: '/tools/ip-lookup/',
  icon: 'ipLookup',
  accent: 'bg-blue-500/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
  category: 'Networking',
};

const GUIDES_TILE: Tile = {
  title: 'Guides',
  description: 'Tips and things worth knowing from working in Azure',
  href: '/guides/',
  icon: 'guides',
  accent: 'bg-slate-900/[0.06] text-slate-700 dark:bg-white/[0.08] dark:text-slate-200',
  category: 'Resources',
};

const ALL_TILES: Tile[] = [
  IP_LOOKUP_TILE,
  ...TOOL_GROUPS.flatMap((group) => group.tools.map((tool) => ({ ...tool, category: group.label }))),
  GUIDES_TILE,
];

function SearchFirstLayout({ lastUpdated }: HomeProps) {
  return (
    <div className="space-y-14 pt-4 md:pt-10">
      <div className="mx-auto max-w-3xl space-y-6 text-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 md:text-5xl">
            Pick a tool and get to work.
          </h1>
          <div className="mt-3 flex justify-center">
            <LastUpdated date={lastUpdated} />
          </div>
        </div>
        <QuickSearchForm />
        <ExamplePills className="justify-center" />
      </div>

      <div className="space-y-4">
        <h2 className="text-center text-sm font-semibold text-slate-600 dark:text-slate-300">Or open a tool</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ALL_TILES.map((tile) => (
            <Link
              key={tile.href}
              href={tile.href}
              className="group flex items-center gap-4 rounded-3xl bg-[var(--surface-bg)]/70 p-3 pr-4 transition-all duration-300 ease-soft hover:bg-[var(--surface-bg)] hover:shadow-soft"
            >
              <span
                className={`flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl transition-transform duration-300 ease-soft group-hover:-rotate-3 group-hover:scale-105 ${tile.accent}`}
              >
                {ICONS[tile.icon](false)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tile.title}
                  {tile.badge && (
                    <span className="rounded-full bg-cyan-500/[0.12] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-cyan-700 dark:text-cyan-300">
                      {tile.badge}
                    </span>
                  )}
                </span>
                <span className="block truncate text-xs text-slate-600 dark:text-slate-300">{tile.description}</span>
              </span>
              <span className="text-slate-400 transition-transform duration-300 ease-soft group-hover:translate-x-0.5 group-hover:text-[#0071e3]">
                {ARROW}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Home({ lastUpdated }: HomeProps) {
  return (
    <Layout
      tour={homeTour}
      title="Azure Hub - Free Browser Tools for Azure Admins"
      description="A dozen free Azure tools that run in the browser: nothing to install, no sign-in, no account. Pick a tool and get to work."
    >
      <SearchFirstLayout lastUpdated={lastUpdated} />
    </Layout>
  );
}
