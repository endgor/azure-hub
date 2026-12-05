import type { RbacMode } from '@/hooks/rbac/useRbacMode';
import type { TourConfig } from './PageTour';

/**
 * Tour content per page. Targets refer to `data-tour="..."` attributes in the page markup;
 * a missing target falls back to a centred card, so steps never break the page.
 */

export const homeTour: TourConfig = {
  id: 'home-v1',
  steps: [
    {
      title: 'Welcome to Azure Hub',
      body: (
        <p>
          Free tools for Azure networking, compute and identity. Here&apos;s a short tour.
        </p>
      ),
    },
    {
      target: 'sidebar-nav',
      title: 'All tools live here',
      body: (
        <p>
          Use the sidebar (the menu button on phones) to switch between tools. The first time you open a tool, a short tour explains how it works.
        </p>
      ),
    },
    {
      target: 'tour-replay',
      title: 'Replay a tour any time',
      body: <p>Skipped a tour, or want to see it again? Click the compass on any tool page.</p>,
    },
  ],
};

export const ipLookupTour: TourConfig = {
  id: 'ip-lookup-v1',
  steps: [
    {
      target: 'ip-lookup-search',
      title: 'Search anything Azure-related',
      body: (
        <p>
          Enter an <strong>IP address</strong>, <strong>CIDR range</strong> or <strong>hostname</strong> to see which
          Azure service, region and service tag it belongs to. Service names and regions work too.
        </p>
      ),
    },
    {
      target: 'ip-lookup-changes',
      title: 'Keep an eye on changes',
      body: <p>This card lists recently added and removed Azure IP ranges, so you can see what changed in your firewall rules.</p>,
    },
  ],
};

export const serviceTagsTour: TourConfig = {
  id: 'service-tags-v1',
  steps: [
    {
      target: 'service-tags-search',
      title: 'Find a service tag',
      body: (
        <>
          <p>
            Search for a tag such as <code>Storage</code> or <code>AzureMonitor.WestEurope</code>, and filter by cloud
            (Public, China or Government).
          </p>
          <p>Open a tag to see every IP prefix in it, ready to export for NSG or firewall rules.</p>
        </>
      ),
    },
  ],
};

export const subnetCalculatorTour: TourConfig = {
  id: 'subnet-calculator-v1',
  steps: [
    {
      target: 'subnet-network',
      title: 'Start with an address space',
      body: (
        <p>
          Enter a network address and size (for example <code>10.0.0.0</code> / <code>16</code>) and click{' '}
          <strong>Go</strong>. This becomes the root of your plan.
        </p>
      ),
    },
    {
      target: 'subnet-template',
      title: 'Or start from a template',
      body: (
        <p>
          Choose <strong>Hub-and-spoke</strong> or <strong>Single VNet</strong> to get a ready-made plan with
          GatewaySubnet, AzureFirewallSubnet, Bastion and the other subnets you need. You can edit everything
          afterwards.
        </p>
      ),
    },
    {
      target: 'subnet-split',
      title: 'Split and join',
      body: (
        <>
          <p>
            Click a <strong>green /prefix cell</strong> to split that range into two equal halves. For example, a /16
            becomes two /17s. Keep splitting until each subnet is the size you need.
          </p>
          <p>
            Click a <strong>blue parent cell</strong> further right to join its halves back together.
          </p>
        </>
      ),
    },
    {
      target: 'subnet-type',
      title: 'Mark VNets and subnets',
      body: (
        <>
          <p>Click the TYPE badge to cycle through:</p>
          <ul>
            <li>
              <strong>Unassigned</strong>: plain address space
            </li>
            <li>
              <strong>VNet</strong>: everything split below it becomes its subnets
            </li>
            <li>
              <strong>VNet + full subnet</strong>: one subnet that uses the whole VNet range
            </li>
          </ul>
          <p>Usable IPs follow the type. Azure reserves 5 addresses in every subnet.</p>
        </>
      ),
    },
    {
      target: 'subnet-address-map',
      title: 'See how full the space is',
      body: <p>The address map shows how much of the range is allocated. Click a segment to jump to its row.</p>,
    },
    {
      target: 'subnet-toolbar',
      title: 'Colour, export and share',
      body: (
        <ul>
          <li>
            <strong>Highlight</strong>: pick a colour, then click rows to tag them (by environment or team, for
            example).
          </li>
          <li>
            <strong>Azure reserved IPs</strong>: switch between Azure and plain CIDR maths.
          </li>
          <li>
            <strong>Export</strong> to CSV, Excel or Markdown.
          </li>
          <li>
            <strong>Share</strong> copies a link with the whole plan, colours and comments included.
          </li>
        </ul>
      ),
    },
  ],
};

export const vmPricingTour: TourConfig = {
  id: 'vm-pricing-v1',
  steps: [
    {
      target: 'vm-controls',
      title: 'Choose region and pricing',
      body: (
        <p>
          Pick a region, OS and pricing model (pay as you go, savings plan, reserved instance, spot and more), and show the price
          per hour or per month.
        </p>
      ),
    },
    {
      target: 'vm-filters',
      title: 'Narrow it down',
      body: <p>Filter by vCPUs, memory, category, series or features, or search for a size directly.</p>,
    },
    {
      target: 'vm-compare',
      title: 'Compare sizes side by side',
      body: (
        <p>
          Tick two or more sizes and a compare tray appears at the bottom. Open it to see specs and prices side by side,
          with an option to show only the differences.
        </p>
      ),
    },
  ],
};

interface RbacTourOptions {
  id: string;
  setMode: (mode: RbacMode) => void;
  includeRoleCreator: boolean;
  systemLabel: string;
  advancedExample: string;
  explorerExample: string;
}

function rbacTour({
  id,
  setMode,
  includeRoleCreator,
  systemLabel,
  advancedExample,
  explorerExample,
}: RbacTourOptions): TourConfig {
  const steps: TourConfig['steps'] = [
    {
      target: 'rbac-modes',
      before: () => setMode('simple'),
      title: `What this calculator does`,
      body: (
        <>
          <p>
            Tell it which permissions you need, and it finds the <strong>least privileged built-in {systemLabel}</strong>{' '}
            role that grants them, so you don&apos;t hand out more access than needed.
          </p>
          <p>Each tab is a different way to work. Here&apos;s what each one does.</p>
        </>
      ),
    },
    {
      target: 'rbac-workspace',
      before: () => setMode('simple'),
      title: 'Simple Mode: pick from lists',
      body: (
        <p>
          Choose a {includeRoleCreator ? 'service' : 'namespace'}, tick the actions you need and click{' '}
          <strong>Find Roles</strong>. Roles are ranked with the tightest fit first.
        </p>
      ),
    },
    {
      target: 'rbac-workspace',
      before: () => setMode('advanced'),
      title: 'Advanced Mode: paste permissions',
      body: (
        <p>
          Already know the exact permissions? Paste them one per line. Wildcards work too, for example{' '}
          <code>{advancedExample}</code>.
        </p>
      ),
    },
    {
      target: 'rbac-workspace',
      before: () => setMode('roleExplorer'),
      title: 'Role Explorer: look up roles',
      body: (
        <p>
          Search built-in roles by name (like <code>{explorerExample}</code>), add a few, and compare their
          permissions side by side. You can export the result.
        </p>
      ),
    },
  ];

  if (includeRoleCreator) {
    steps.push({
      target: 'rbac-workspace',
      before: () => setMode('roleCreator'),
      title: 'Role Creator: build a custom role',
      body: (
        <p>
          Start from a template or import permissions from built-in roles, add or remove actions, set assignable
          scopes, then <strong>export the role as JSON</strong> to deploy with the Azure CLI, PowerShell or Bicep.
        </p>
      ),
    });
  }

  steps.push({
    target: 'rbac-examples',
    before: () => setMode('simple'),
    title: 'Not sure where to start?',
    body: <p>Load one of the example scenarios to see a real result straight away.</p>,
  });

  return { id, steps, onEnd: () => setMode('simple') };
}

export function azureRbacTour(setMode: (mode: RbacMode) => void): TourConfig {
  return rbacTour({
    id: 'azure-rbac-v1',
    setMode,
    includeRoleCreator: true,
    systemLabel: 'Azure',
    advancedExample: 'Microsoft.Storage/*',
    explorerExample: 'Contributor',
  });
}

export function entraIdTour(setMode: (mode: RbacMode) => void): TourConfig {
  return rbacTour({
    id: 'entraid-roles-v1',
    setMode,
    includeRoleCreator: false,
    systemLabel: 'Entra ID',
    advancedExample: 'microsoft.directory/users/*',
    explorerExample: 'User Administrator',
  });
}
