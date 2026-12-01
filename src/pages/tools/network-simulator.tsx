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
    <div className="fixed inset-x-0 bottom-6 z-[100] flex justify-center px-4 md:bottom-10">
      <div className="flex w-full max-w-3xl animate-pop-in flex-col gap-4 rounded-[1.75rem] bg-white/95 p-5 shadow-soft-lg backdrop-blur-md sm:flex-row sm:items-center sm:gap-5 sm:p-6">
        <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-cyan-500/[0.12] text-cyan-600">
          <Waypoints aria-hidden="true" strokeWidth={1.9} className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-slate-900">Azure Network Simulator</h1>
            <span className="rounded-full bg-cyan-500/[0.12] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-cyan-700">
              Coming soon
            </span>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            Drag VNets, subnets, firewalls, NSGs and route tables onto a canvas, then trace packets to see effective
            routes, where traffic is blocked, and asymmetric routing.
          </p>
        </div>
        <Link
          href="/"
          className="press inline-flex flex-shrink-0 items-center justify-center rounded-full bg-[#0071e3] px-5 py-2.5 text-sm font-semibold text-white shadow-soft-accent hover:bg-[#0077ed]"
        >
          Back to dashboard
        </Link>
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
            <div inert aria-hidden="true" className="pointer-events-none fixed inset-0 select-none overflow-hidden opacity-75 blur-[1px] saturate-[0.7]">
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
