/**
 * Starter subnet plans for common Azure topologies.
 *
 * Sizes follow Microsoft's required subnet names and minimum sizes (see the
 * Recommended sizes table in the calculator), with headroom on top so a plan
 * can grow without re-addressing. Every block is a power of two and blocks are
 * packed largest first, which keeps each one aligned to its own size.
 */

import type { ShareableSubnetPlan } from '@/lib/shareSubnetPlan';
import { subnetAddressCount } from './subnetMath';
import { createTreeFromLeafDefinitions } from './treeBuilder';
import { collectLeaves } from './treeTraversal';

export type SubnetTemplateId = 'hub-spoke' | 'single-vnet';

export interface HubSpokeOptions {
  hubPrefix: number;
  spokeCount: number;
  spokePrefix: number;
  bastion: boolean;
  firewallManagement: boolean;
  dnsResolver: boolean;
  routeServer: boolean;
  appGateway: boolean;
}

export interface SingleVnetOptions {
  vnetPrefix: number;
  gateway: boolean;
  bastion: boolean;
  appGateway: boolean;
}

export const DEFAULT_HUB_SPOKE_OPTIONS: HubSpokeOptions = {
  hubPrefix: 22,
  spokeCount: 2,
  spokePrefix: 24,
  bastion: true,
  firewallManagement: true,
  dnsResolver: true,
  routeServer: false,
  appGateway: false
};

export const DEFAULT_SINGLE_VNET_OPTIONS: SingleVnetOptions = {
  vnetPrefix: 22,
  gateway: true,
  bastion: true,
  appGateway: false
};

export const MIN_SPOKES = 1;
export const MAX_SPOKES = 50;

export const FREE_IN_VNET_COMMENT = 'Free · room for growth';
export const FREE_OUTSIDE_VNET_COMMENT = 'Free · space for more VNets';

interface SubnetSpec {
  prefix: number;
  /** Shown as the row comment: the Azure name first, then what it is for. */
  comment: string;
}

interface VnetSpec {
  prefix: number;
  comment: string;
  color: string;
  subnets: SubnetSpec[];
}

/** Light swatches from the calculator's colour picker, one per VNet. */
const HUB_COLOR = '#DDEBF7';
const SPOKE_COLORS = ['#E2EFDA', '#FFF2CC', '#E4DFEC', '#FCE4D6', '#F8D7E3', '#EDEDED'];

const SUBNETS = {
  gateway: { prefix: 26, comment: 'GatewaySubnet · VPN / ExpressRoute gateway' },
  firewall: { prefix: 26, comment: 'AzureFirewallSubnet · Azure Firewall' },
  firewallManagement: { prefix: 26, comment: 'AzureFirewallManagementSubnet · Firewall management NIC' },
  bastion: { prefix: 26, comment: 'AzureBastionSubnet · Azure Bastion' },
  routeServer: { prefix: 26, comment: 'RouteServerSubnet · Azure Route Server' },
  dnsInbound: { prefix: 28, comment: 'snet-dns-inbound · DNS Private Resolver inbound' },
  dnsOutbound: { prefix: 28, comment: 'snet-dns-outbound · DNS Private Resolver outbound' },
  appGateway: { prefix: 24, comment: 'snet-appgw · Application Gateway v2' }
} satisfies Record<string, SubnetSpec>;

function spokeSubnets(spokePrefix: number): SubnetSpec[] {
  // Half for workloads, a quarter for private endpoints, a quarter left free.
  return [
    { prefix: spokePrefix + 1, comment: 'snet-workload · VMs and app workloads' },
    { prefix: spokePrefix + 2, comment: 'snet-privateendpoints · Private endpoints' }
  ];
}

function hubSpokeVnets(options: HubSpokeOptions): VnetSpec[] {
  const hubSubnets: SubnetSpec[] = [SUBNETS.gateway, SUBNETS.firewall];
  if (options.firewallManagement) hubSubnets.push(SUBNETS.firewallManagement);
  if (options.bastion) hubSubnets.push(SUBNETS.bastion);
  if (options.routeServer) hubSubnets.push(SUBNETS.routeServer);
  if (options.dnsResolver) hubSubnets.push(SUBNETS.dnsInbound, SUBNETS.dnsOutbound);

  const vnets: VnetSpec[] = [
    {
      prefix: options.hubPrefix,
      comment: 'vnet-hub · Hub: firewall, gateway, shared services',
      color: HUB_COLOR,
      subnets: hubSubnets
    }
  ];

  for (let index = 0; index < options.spokeCount; index += 1) {
    const number = String(index + 1).padStart(2, '0');
    const withAppGateway = options.appGateway && index === 0;
    // Application Gateway wants its own /24, so the first spoke doubles in size to hold it.
    const prefix = withAppGateway ? options.spokePrefix - 1 : options.spokePrefix;
    const subnets = spokeSubnets(options.spokePrefix);
    if (withAppGateway) subnets.unshift(SUBNETS.appGateway);

    vnets.push({
      prefix,
      comment: `vnet-spoke-${number} · Spoke ${index + 1}, peered to the hub`,
      color: SPOKE_COLORS[index % SPOKE_COLORS.length],
      subnets
    });
  }

  return vnets;
}

function singleVnetVnets(options: SingleVnetOptions): VnetSpec[] {
  const subnets: SubnetSpec[] = [
    { prefix: 24, comment: 'snet-workload · VMs and app workloads' },
    { prefix: 26, comment: 'snet-privateendpoints · Private endpoints' }
  ];
  if (options.appGateway) subnets.unshift(SUBNETS.appGateway);
  if (options.gateway) subnets.push(SUBNETS.gateway);
  if (options.bastion) subnets.push(SUBNETS.bastion);

  return [
    {
      prefix: options.vnetPrefix,
      comment: 'vnet-main · Single VNet for the workload',
      color: HUB_COLOR,
      subnets
    }
  ];
}

/** Prefix of the smallest power-of-two block that holds `addresses`. */
function prefixFor(addresses: number): number {
  return 32 - Math.ceil(Math.log2(Math.max(addresses, 1)));
}

function totalAddresses(prefixes: number[]): number {
  return prefixes.reduce((sum, prefix) => sum + subnetAddressCount(prefix), 0);
}

/**
 * Places blocks inside a container, largest first. Because every block is a
 * power of two and sizes only shrink, the cursor is always aligned to the next
 * block, so no gaps or misaligned ranges appear.
 */
function packBlocks<T extends { prefix: number }>(start: number, items: T[]): Array<T & { network: number }> {
  const ordered = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.prefix - b.item.prefix || a.index - b.index);

  let cursor = start;
  return ordered.map(({ item }) => {
    const placed = { ...item, network: cursor >>> 0 };
    cursor += subnetAddressCount(item.prefix);
    return placed;
  });
}

export type TemplatePlanResult =
  | { ok: true; plan: ShareableSubnetPlan; vnetCount: number; subnetCount: number }
  | { ok: false; error: string };

/** Smallest base prefix that can hold every VNet of the template. */
export function requiredBasePrefix(templateId: SubnetTemplateId, options: HubSpokeOptions | SingleVnetOptions): number {
  const vnets = templateId === 'hub-spoke' ? hubSpokeVnets(options as HubSpokeOptions) : singleVnetVnets(options as SingleVnetOptions);
  return prefixFor(totalAddresses(vnets.map((vnet) => vnet.prefix)));
}

/**
 * Builds a subnet plan for a template inside `baseNetwork/basePrefix`.
 * The result uses the share-link format, so the calculator loads it the same
 * way it restores a shared plan.
 */
export function buildTemplatePlan(
  templateId: SubnetTemplateId,
  options: HubSpokeOptions | SingleVnetOptions,
  baseNetwork: number,
  basePrefix: number
): TemplatePlanResult {
  const vnets = templateId === 'hub-spoke' ? hubSpokeVnets(options as HubSpokeOptions) : singleVnetVnets(options as SingleVnetOptions);

  for (const vnet of vnets) {
    const needed = totalAddresses(vnet.subnets.map((subnet) => subnet.prefix));
    if (needed > subnetAddressCount(vnet.prefix)) {
      const name = vnet.comment.split(' · ')[0];
      return {
        ok: false,
        error: `${name} needs at least a /${prefixFor(needed)} for the selected subnets, but is set to /${vnet.prefix}.`
      };
    }
  }

  const needed = totalAddresses(vnets.map((vnet) => vnet.prefix));
  if (needed > subnetAddressCount(basePrefix)) {
    return {
      ok: false,
      error: `This layout needs at least a /${prefixFor(needed)} (${needed.toLocaleString('en-US')} addresses), but /${basePrefix} only has ${subnetAddressCount(basePrefix).toLocaleString('en-US')}.`
    };
  }

  const leaves: ShareableSubnetPlan['leaves'] = [];
  let subnetCount = 0;

  for (const vnet of packBlocks(baseNetwork, vnets)) {
    leaves.push({ n: vnet.network, p: vnet.prefix, t: 'v', m: vnet.comment, c: vnet.color });
    for (const subnet of packBlocks(vnet.network, vnet.subnets)) {
      leaves.push({ n: subnet.network, p: subnet.prefix, t: 's', m: subnet.comment, c: vnet.color });
      subnetCount += 1;
    }
  }

  // Label the gaps the calculator will show, so leftover space reads as deliberate headroom.
  const { rootId, tree } = createTreeFromLeafDefinitions(
    baseNetwork,
    basePrefix,
    leaves.map((leaf) => ({ network: leaf.n, prefix: leaf.p }))
  );
  const planned = new Set(leaves.map((leaf) => `${leaf.n}/${leaf.p}`));
  const vnetLeaves = leaves.filter((leaf) => leaf.t === 'v');
  for (const free of collectLeaves(tree, rootId)) {
    if (planned.has(`${free.network}/${free.prefix}`)) continue;
    const insideVnet = vnetLeaves.some(
      (vnet) => free.network >= vnet.n && free.network < vnet.n + subnetAddressCount(vnet.p)
    );
    leaves.push({ n: free.network, p: free.prefix, m: insideVnet ? FREE_IN_VNET_COMMENT : FREE_OUTSIDE_VNET_COMMENT });
  }

  leaves.sort((a, b) => a.n - b.n || a.p - b.p);

  return {
    ok: true,
    plan: { v: 1, net: baseNetwork >>> 0, pre: basePrefix, az: 1, leaves },
    vnetCount: vnets.length,
    subnetCount
  };
}
