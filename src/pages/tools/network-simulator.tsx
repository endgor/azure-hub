import dynamic from 'next/dynamic';
import type { GetStaticProps } from 'next';
import { Figtree } from 'next/font/google';
import Link from 'next/link';
import { Waypoints } from 'lucide-react';
import { SEOHead } from '@/components/layout/SEOHead';

const figtree = Figtree({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-netsim',
});

// React Flow measures the DOM, so the editor only renders in the browser.
const Simulator = dynamic(() => import('@/components/netsim/Simulator'), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 flex items-center justify-center bg-white">
      <div className="flex items-center gap-3 text-[14px] font-medium text-slate-400">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-200 border-t-sky-500" />
        Loading the network simulator…
      </div>
    </div>
  ),
});

const COMING_SOON = true;

function ComingSoonOverlay() {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#f2f4f7]/40 p-4">
      <div className="w-full max-w-md animate-pop-in rounded-[1.75rem] bg-white/95 p-8 text-center shadow-soft-lg backdrop-blur-md">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/[0.12] text-cyan-600">
          <Waypoints aria-hidden="true" strokeWidth={1.9} className="h-7 w-7" />
        </span>
        <span className="mt-5 inline-flex rounded-full bg-cyan-500/[0.12] px-3 py-1 text-xs font-bold uppercase tracking-wide text-cyan-700">
          Coming soon
        </span>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Azure Network Simulator</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Drag VNets, subnets, firewalls, NSGs and route tables onto a canvas, then trace packets to see effective
          routes, where traffic is blocked, and asymmetric routing.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Link
            href="/"
            className="press inline-flex items-center rounded-full bg-[#0071e3] px-5 py-2.5 text-sm font-semibold text-white shadow-soft-accent hover:bg-[#0077ed]"
          >
            Back to dashboard
          </Link>
          <Link
            href="/tools/subnet-calculator/"
            className="press inline-flex items-center rounded-full bg-[#0071e3]/[0.09] px-5 py-2.5 text-sm font-semibold text-[#0060c8] hover:bg-[#0071e3]/[0.15]"
          >
            Try the Subnet Calculator
          </Link>
        </div>
      </div>
    </div>
  );
}

export const getStaticProps: GetStaticProps = async () => ({ props: {} });

export default function NetworkSimulatorPage() {
  return (
    <>
      <SEOHead
        title="Azure Network Simulator - Design VNets and Trace Traffic | Azure Hub"
        description="Drag Azure VNets, subnets, firewalls, NSGs and route tables onto a canvas, then trace packets to see effective routes, where traffic is blocked, and asymmetric routing."
        url="https://azurehub.org/tools/network-simulator/"
        noIndex={COMING_SOON}
        keywords={[
          'azure network simulator',
          'azure effective routes',
          'nsg rule tester',
          'udr simulator',
          'hub and spoke',
          'azure firewall routing',
          'asymmetric routing azure',
        ]}
      />
      <div className={figtree.variable} style={{ fontFamily: 'var(--font-netsim), system-ui, sans-serif' }}>
        {COMING_SOON ? (
          <>
            <div inert aria-hidden="true" className="pointer-events-none fixed inset-0 select-none overflow-hidden opacity-60 blur-[1.5px] saturate-[0.6]">
              <Simulator teaser />
            </div>
            <ComingSoonOverlay />
          </>
        ) : (
          <Simulator />
        )}
      </div>
    </>
  );
}
