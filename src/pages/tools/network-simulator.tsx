import dynamic from 'next/dynamic';
import type { GetStaticProps } from 'next';
import { Figtree } from 'next/font/google';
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

export const getStaticProps: GetStaticProps = async () => ({ props: {} });

export default function NetworkSimulatorPage() {
  return (
    <>
      <SEOHead
        title="Azure Network Simulator - Design VNets and Trace Traffic | Azure Hub"
        description="Drag Azure VNets, subnets, firewalls, NSGs and route tables onto a canvas, then trace packets to see effective routes, where traffic is blocked, and asymmetric routing."
        url="https://azurehub.org/tools/network-simulator/"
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
        <Simulator />
      </div>
    </>
  );
}
