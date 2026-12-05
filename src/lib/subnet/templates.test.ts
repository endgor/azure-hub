import { describe, expect, it } from 'vitest';
import { inetAtov } from './ipUtils';
import { subnetAddressCount } from './subnetMath';
import { reconstructTreeFromSharePlan } from './treeReconstruction';
import {
  DEFAULT_HUB_SPOKE_OPTIONS,
  DEFAULT_SINGLE_VNET_OPTIONS,
  buildTemplatePlan,
  requiredBasePrefix
} from './templates';

const BASE = inetAtov('10.0.0.0')!;

type Leaf = { n: number; p: number; t?: 'v' | 's'; m?: string };

function range(leaf: Leaf): [number, number] {
  return [leaf.n, leaf.n + subnetAddressCount(leaf.p) - 1];
}

function overlaps(a: Leaf, b: Leaf): boolean {
  const [aStart, aEnd] = range(a);
  const [bStart, bEnd] = range(b);
  return aStart <= bEnd && bStart <= aEnd;
}

function names(leaves: Leaf[]): string[] {
  return leaves.map((leaf) => leaf.m?.split(' · ')[0] ?? '');
}

describe('buildTemplatePlan: hub and spoke', () => {
  const result = buildTemplatePlan('hub-spoke', DEFAULT_HUB_SPOKE_OPTIONS, BASE, 16);
  if (!result.ok) throw new Error(result.error);
  const leaves = result.plan.leaves as Leaf[];
  const vnets = leaves.filter((leaf) => leaf.t === 'v');
  const subnets = leaves.filter((leaf) => leaf.t === 's');

  it('creates a /22 hub and /24 spokes by default', () => {
    expect(vnets.map((vnet) => [names([vnet])[0], vnet.p])).toEqual([
      ['vnet-hub', 22],
      ['vnet-spoke-01', 24],
      ['vnet-spoke-02', 24]
    ]);
  });

  it('uses the names Azure requires for platform subnets', () => {
    expect(names(subnets)).toEqual(
      expect.arrayContaining([
        'GatewaySubnet',
        'AzureFirewallSubnet',
        'AzureFirewallManagementSubnet',
        'AzureBastionSubnet',
        'snet-dns-inbound',
        'snet-dns-outbound'
      ])
    );
    expect(names(subnets)).not.toContain('RouteServerSubnet');
  });

  it('keeps every block aligned, inside the base and free of overlaps', () => {
    for (const leaf of leaves) {
      expect(leaf.n % subnetAddressCount(leaf.p)).toBe(0);
      expect(leaf.n).toBeGreaterThanOrEqual(BASE);
      expect(range(leaf)[1]).toBeLessThan(BASE + subnetAddressCount(16));
    }
    for (let i = 0; i < vnets.length; i += 1) {
      for (let j = i + 1; j < vnets.length; j += 1) expect(overlaps(vnets[i], vnets[j])).toBe(false);
    }
    for (let i = 0; i < subnets.length; i += 1) {
      for (let j = i + 1; j < subnets.length; j += 1) expect(overlaps(subnets[i], subnets[j])).toBe(false);
    }
  });

  it('places every subnet inside exactly one VNet', () => {
    for (const subnet of subnets) {
      const parents = vnets.filter((vnet) => range(vnet)[0] <= subnet.n && range(subnet)[1] <= range(vnet)[1]);
      expect(parents).toHaveLength(1);
    }
  });

  it('loads into the calculator tree with types and comments intact', () => {
    const state = reconstructTreeFromSharePlan(result.plan);
    const typed = Object.values(state.tree).filter((node) => node.networkType);
    expect(typed).toHaveLength(leaves.filter((leaf) => leaf.t).length);
    expect(Object.values(state.comments)).toEqual(expect.arrayContaining(leaves.map((leaf) => leaf.m)));
    expect(state.useAzureReservations).toBe(true);
  });

  it('labels leftover space inside and outside VNets as free', () => {
    const free = leaves.filter((leaf) => !leaf.t);
    expect(free.length).toBeGreaterThan(0);
    expect(free.some((leaf) => leaf.m === 'Free · room for growth')).toBe(true);
    expect(free.some((leaf) => leaf.m === 'Free · space for more VNets')).toBe(true);
    const covered = leaves
      .filter((leaf) => leaf.t !== 'v')
      .reduce((sum, leaf) => sum + subnetAddressCount(leaf.p), 0);
    expect(covered).toBe(subnetAddressCount(16));
  });

  it('doubles the first spoke to fit a /24 Application Gateway subnet', () => {
    const withAppGw = buildTemplatePlan('hub-spoke', { ...DEFAULT_HUB_SPOKE_OPTIONS, appGateway: true }, BASE, 16);
    if (!withAppGw.ok) throw new Error(withAppGw.error);
    const spoke = withAppGw.plan.leaves.find((leaf) => leaf.m?.startsWith('vnet-spoke-01'));
    const appGw = withAppGw.plan.leaves.find((leaf) => leaf.m?.startsWith('snet-appgw'));
    expect(spoke?.p).toBe(23);
    expect(appGw?.p).toBe(24);
  });

  it('explains when the base range is too small', () => {
    const tooSmall = buildTemplatePlan('hub-spoke', DEFAULT_HUB_SPOKE_OPTIONS, BASE, 22);
    expect(tooSmall.ok).toBe(false);
    if (!tooSmall.ok) expect(tooSmall.error).toContain('/21');
    expect(requiredBasePrefix('hub-spoke', DEFAULT_HUB_SPOKE_OPTIONS)).toBe(21);
  });

  it('explains when the hub is too small for the selected subnets', () => {
    const smallHub = buildTemplatePlan('hub-spoke', { ...DEFAULT_HUB_SPOKE_OPTIONS, hubPrefix: 24 }, BASE, 16);
    expect(smallHub.ok).toBe(false);
    if (!smallHub.ok) expect(smallHub.error).toMatch(/vnet-hub needs at least a \/23/);
  });
});

describe('buildTemplatePlan: single VNet', () => {
  it('fits the default layout in a /22 with room left over', () => {
    const result = buildTemplatePlan('single-vnet', DEFAULT_SINGLE_VNET_OPTIONS, BASE, 22);
    if (!result.ok) throw new Error(result.error);
    const subnets = result.plan.leaves.filter((leaf) => leaf.t === 's');
    const used = subnets.reduce((sum, leaf) => sum + subnetAddressCount(leaf.p), 0);
    expect(names(subnets as Leaf[])).toEqual(
      expect.arrayContaining(['snet-workload', 'snet-privateendpoints', 'GatewaySubnet', 'AzureBastionSubnet'])
    );
    expect(used).toBeLessThan(subnetAddressCount(22));
  });
});
