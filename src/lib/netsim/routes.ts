import { cidrContainsIp, parseCidr, parseIp, type Cidr } from './ip';
import type { Topology, TSubnet } from './topology';
import type { NextHopType } from './types';

export type EffectiveNextHop = NextHopType | 'VNetPeering';
export type RouteSource = 'Default' | 'User' | 'VirtualNetworkGateway';

export interface EffectiveRoute {
  source: RouteSource;
  state: 'Active' | 'Invalid';
  prefix: Cidr;
  nextHopType: EffectiveNextHop;
  nextHopIp?: number;
  /** For VNetPeering / VnetLocal routes: the VNet that owns the prefix. */
  vnetId?: string;
  /** For gateway routes: which gateway carries it. */
  gatewayId?: string;
  /** Route name (user routes) or a description (system routes). */
  name: string;
  invalidReason?: string;
}

const SOURCE_RANK: Record<RouteSource, number> = { User: 0, VirtualNetworkGateway: 1, Default: 2 };
const DEFAULT_HOP_RANK: Partial<Record<EffectiveNextHop, number>> = { VnetLocal: 0, VNetPeering: 1, Internet: 2, None: 3 };

const DEFAULT_NONE_PREFIXES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10'];

/** On-prem prefixes reachable through gateways that this VNet can use (own or via gateway transit). */
export function gatewayRoutesForVnet(topo: Topology, vnetId: string): { prefix: Cidr; gatewayId: string; siteId: string }[] {
  const vnet = topo.vnets.get(vnetId);
  if (!vnet) return [];
  const gatewayIds = [...vnet.gatewayIds];
  if (gatewayIds.length === 0) {
    for (const peering of vnet.peerings) {
      if (!peering.usesRemoteGateway) continue;
      const remote = topo.vnets.get(peering.remoteVnetId);
      if (remote) gatewayIds.push(...remote.gatewayIds);
    }
  }
  const result: { prefix: Cidr; gatewayId: string; siteId: string }[] = [];
  for (const gatewayId of gatewayIds) {
    const gateway = topo.endpoints.get(gatewayId);
    for (const siteId of gateway?.connections ?? []) {
      const site = topo.endpoints.get(siteId);
      for (const prefix of site?.prefixes ?? []) result.push({ prefix, gatewayId, siteId });
    }
  }
  return result;
}

/** Address spaces a gateway advertises to on-premises: its VNet plus peers that use it. */
export function prefixesAdvertisedByGateway(topo: Topology, gatewayId: string): { prefix: Cidr; vnetId: string }[] {
  const gateway = topo.endpoints.get(gatewayId);
  const vnet = gateway?.vnetId ? topo.vnets.get(gateway.vnetId) : undefined;
  if (!vnet) return [];
  const result = vnet.spaces.map((prefix) => ({ prefix, vnetId: vnet.id }));
  for (const peering of vnet.peerings) {
    if (!peering.providesGateway) continue;
    const remote = topo.vnets.get(peering.remoteVnetId);
    if (remote) result.push(...remote.spaces.map((prefix) => ({ prefix, vnetId: remote.id })));
  }
  return result;
}

export function effectiveRoutes(topo: Topology, subnet: TSubnet): EffectiveRoute[] {
  const vnet = topo.vnets.get(subnet.vnetId);
  if (!vnet) return [];
  const routes: EffectiveRoute[] = [];

  for (const prefix of vnet.spaces) {
    routes.push({ source: 'Default', state: 'Active', prefix, nextHopType: 'VnetLocal', vnetId: vnet.id, name: `${vnet.name} address space` });
  }
  for (const peering of vnet.peerings) {
    const remote = topo.vnets.get(peering.remoteVnetId);
    if (!remote) continue;
    for (const prefix of remote.spaces) {
      routes.push({
        source: 'Default',
        state: 'Active',
        prefix,
        nextHopType: 'VNetPeering',
        vnetId: remote.id,
        name: `Peering to ${remote.name}`,
      });
    }
  }

  const routeTable = subnet.routeTableId ? topo.routeTables.get(subnet.routeTableId) : undefined;
  const gatewayRoutes = gatewayRoutesForVnet(topo, vnet.id);
  for (const route of gatewayRoutes) {
    const site = topo.endpoints.get(route.siteId);
    const suppressed = routeTable && !routeTable.propagateGatewayRoutes;
    routes.push({
      source: 'VirtualNetworkGateway',
      state: suppressed ? 'Invalid' : 'Active',
      prefix: route.prefix,
      nextHopType: 'VirtualNetworkGateway',
      gatewayId: route.gatewayId,
      name: `Learned from ${site?.name ?? 'on-premises'}`,
      invalidReason: suppressed ? `Gateway route propagation is disabled on ${routeTable.name}` : undefined,
    });
  }

  routes.push({ source: 'Default', state: 'Active', prefix: parseCidr('0.0.0.0/0') as Cidr, nextHopType: 'Internet', name: 'Default internet route' });

  // Azure removes the private-range "None" routes when a custom (UDR or gateway) 0.0.0.0/0 exists.
  const overridesDefault =
    (routeTable?.routes ?? []).some((route) => parseCidr(route.prefix)?.prefix === 0) ||
    routes.some((route) => route.source === 'VirtualNetworkGateway' && route.state === 'Active' && route.prefix.prefix === 0);
  if (!overridesDefault) {
    for (const text of DEFAULT_NONE_PREFIXES) {
      routes.push({ source: 'Default', state: 'Active', prefix: parseCidr(text) as Cidr, nextHopType: 'None', name: 'Private range (dropped unless more specific)' });
    }
  }

  for (const userRoute of routeTable?.routes ?? []) {
    const prefix = parseCidr(userRoute.prefix);
    if (!prefix) continue;
    routes.push({
      source: 'User',
      state: 'Active',
      prefix,
      nextHopType: userRoute.nextHopType,
      nextHopIp: userRoute.nextHopType === 'VirtualAppliance' ? parseIp(userRoute.nextHopIp ?? '') ?? undefined : undefined,
      name: `${routeTable?.name}/${userRoute.name}`,
    });
  }

  // For identical prefixes only one route is active: User > gateway (BGP) > system.
  const byPrefix = new Map<string, EffectiveRoute[]>();
  for (const route of routes) {
    if (route.state === 'Invalid') continue;
    const list = byPrefix.get(route.prefix.text) ?? [];
    list.push(route);
    byPrefix.set(route.prefix.text, list);
  }
  for (const list of byPrefix.values()) {
    if (list.length < 2) continue;
    list.sort(
      (a, b) =>
        SOURCE_RANK[a.source] - SOURCE_RANK[b.source] ||
        (DEFAULT_HOP_RANK[a.nextHopType] ?? 9) - (DEFAULT_HOP_RANK[b.nextHopType] ?? 9)
    );
    const [winner, ...losers] = list;
    for (const loser of losers) {
      loser.state = 'Invalid';
      loser.invalidReason = `Overridden by ${winner.source === 'User' ? 'user route' : winner.source === 'VirtualNetworkGateway' ? 'gateway route' : 'system route'} ${winner.name}`;
    }
  }

  return routes.sort((a, b) => a.prefix.prefix - b.prefix.prefix || a.prefix.base - b.prefix.base);
}

/** Longest-prefix match among active routes. */
export function lookupRoute(routes: EffectiveRoute[], ip: number): EffectiveRoute | undefined {
  let best: EffectiveRoute | undefined;
  for (const route of routes) {
    if (route.state !== 'Active' || !cidrContainsIp(route.prefix, ip)) continue;
    if (!best || route.prefix.prefix > best.prefix.prefix) best = route;
  }
  return best;
}
