import { cidrContainsCidr, cidrContainsIp, parseCidr, parseIp, type Cidr } from './ip';
import type { Topology, TRouteServer, TSubnet } from './topology';
import type { NextHopType } from './types';

export type EffectiveNextHop = NextHopType | 'VNetPeering' | 'VirtualHub';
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
  /** For Virtual WAN routes: the hub. */
  hubId?: string;
  /** For Route Server routes: the NVA that advertised it. */
  bgpPeerId?: string;
  /** Route name (user routes) or a description (system routes). */
  name: string;
  invalidReason?: string;
}

const SOURCE_RANK: Record<RouteSource, number> = { User: 0, VirtualNetworkGateway: 1, Default: 2 };
const DEFAULT_HOP_RANK: Partial<Record<EffectiveNextHop, number>> = { VnetLocal: 0, VNetPeering: 1, Internet: 2, None: 3 };

const DEFAULT_NONE_PREFIXES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10'];

/** ASNs Azure reserves; an NVA can't use them to peer with Route Server. */
export const RESERVED_ASNS = [65515, 65517, 65518, 65519, 65520, 8074, 8075, 12076];

export function isValidPeerAsn(asn: number | undefined): boolean {
  return asn !== undefined && Number.isInteger(asn) && asn > 0 && asn <= 4294967295 && !RESERVED_ASNS.includes(asn);
}

/** Route Servers whose routes reach this VNet: its own, or a peered one via "use remote gateway or Route Server". */
export function routeServersForVnet(topo: Topology, vnetId: string): TRouteServer[] {
  const vnet = topo.vnets.get(vnetId);
  if (!vnet) return [];
  const result: TRouteServer[] = [];
  const own = vnet.routeServerId ? topo.routeServers.get(vnet.routeServerId) : undefined;
  if (own) result.push(own);
  for (const peering of vnet.peerings) {
    if (!peering.usesRemoteGateway) continue;
    const remoteId = topo.vnets.get(peering.remoteVnetId)?.routeServerId;
    const remote = remoteId ? topo.routeServers.get(remoteId) : undefined;
    if (remote) result.push(remote);
  }
  return result;
}

/** Routes a Route Server learned from its BGP peers (NVAs with a valid ASN and IP). */
export function routeServerRoutes(topo: Topology, routeServer: TRouteServer): { prefix: Cidr; nvaId: string; nvaIp: number }[] {
  const result: { prefix: Cidr; nvaId: string; nvaIp: number }[] = [];
  for (const peerId of routeServer.peerIds) {
    const nva = topo.endpoints.get(peerId);
    if (!nva || nva.ip === null || !isValidPeerAsn(nva.bgpAsn)) continue;
    for (const prefix of nva.bgpPrefixes) result.push({ prefix, nvaId: nva.id, nvaIp: nva.ip });
  }
  return result;
}

const RFC1918 = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].map((text) => parseCidr(text) as Cidr);

/** Routes a Virtual WAN hub programs into a connected VNet. */
export function hubRoutesForVnet(topo: Topology, vnetId: string): { prefix: Cidr; hubId: string; name: string }[] {
  const vnet = topo.vnets.get(vnetId);
  const hub = vnet?.hubId ? topo.hubs.get(vnet.hubId) : undefined;
  if (!vnet || !hub) return [];
  const result: { prefix: Cidr; hubId: string; name: string }[] = [];
  const add = (prefix: Cidr, name: string) => {
    if (!result.some((route) => route.prefix.text === prefix.text)) result.push({ prefix, hubId: hub.id, name });
  };
  if (hub.privateIntent) {
    for (const prefix of RFC1918) add(prefix, `Routing intent (private) via ${hub.name}`);
  } else {
    if (hub.prefix) add(hub.prefix, `${hub.name} address space`);
    for (const other of topo.hubs.values()) {
      const via = other.id === hub.id ? hub.name : `${hub.name} → ${other.name}`;
      if (other.id !== hub.id && other.prefix) add(other.prefix, `${other.name} address space`);
      for (const id of other.vnetIds) {
        if (id === vnetId) continue;
        for (const space of topo.vnets.get(id)?.spaces ?? []) add(space, `${topo.vnets.get(id)?.name} via ${via}`);
      }
      for (const siteId of other.siteIds) {
        for (const prefix of topo.endpoints.get(siteId)?.prefixes ?? []) add(prefix, `${topo.endpoints.get(siteId)?.name} via ${via}`);
      }
    }
  }
  if (hub.internetIntent) add(parseCidr('0.0.0.0/0') as Cidr, `Routing intent (internet) via ${hub.name}`);
  return result;
}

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
  // With branch-to-branch, Route Server shares the NVAs' routes with the gateway.
  const routeServer = vnet.routeServerId ? topo.routeServers.get(vnet.routeServerId) : undefined;
  if (routeServer?.branchToBranch) {
    for (const route of routeServerRoutes(topo, routeServer)) {
      const nvaVnet = topo.endpoints.get(route.nvaId)?.vnetId;
      if (route.prefix.prefix > 0 && nvaVnet) result.push({ prefix: route.prefix, vnetId: nvaVnet });
    }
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

  const bgpSuppressed = Boolean(routeTable && !routeTable.propagateGatewayRoutes);
  const suppressedReason = routeTable ? `Gateway (BGP) route propagation is disabled on ${routeTable.name}` : undefined;
  for (const routeServer of routeServersForVnet(topo, vnet.id)) {
    for (const route of routeServerRoutes(topo, routeServer)) {
      routes.push({
        source: 'VirtualNetworkGateway',
        state: bgpSuppressed ? 'Invalid' : 'Active',
        prefix: route.prefix,
        nextHopType: 'VirtualAppliance',
        nextHopIp: route.nvaIp,
        bgpPeerId: route.nvaId,
        name: `${routeServer.name}: learned from ${topo.endpoints.get(route.nvaId)?.name}`,
        invalidReason: bgpSuppressed ? suppressedReason : undefined,
      });
    }
  }
  for (const route of hubRoutesForVnet(topo, vnet.id)) {
    routes.push({
      source: 'VirtualNetworkGateway',
      state: bgpSuppressed ? 'Invalid' : 'Active',
      prefix: route.prefix,
      nextHopType: 'VirtualHub',
      hubId: route.hubId,
      name: route.name,
      invalidReason: bgpSuppressed ? suppressedReason : undefined,
    });
  }

  // System routes for the VNet and its peerings win over BGP routes inside them, even more specific ones.
  const systemSpaces = routes.filter((route) => route.source === 'Default' && (route.nextHopType === 'VnetLocal' || route.nextHopType === 'VNetPeering'));
  for (const route of routes) {
    if (route.source !== 'VirtualNetworkGateway' || route.state !== 'Active') continue;
    const covering = systemSpaces.find((system) => cidrContainsCidr(system.prefix, route.prefix));
    if (covering) {
      route.state = 'Invalid';
      route.invalidReason = `Inside ${covering.prefix.text}: VNet and peering system routes take precedence over BGP routes`;
    }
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
    const [winner, ...rest] = list;
    // Route Server routes for the same prefix from several NVAs are kept as an ECMP set.
    const ecmp = (route: EffectiveRoute) => route.source === 'VirtualNetworkGateway' && route.bgpPeerId !== undefined;
    const losers = ecmp(winner) ? rest.filter((route) => !ecmp(route)) : rest;
    for (const loser of losers) {
      loser.state = 'Invalid';
      loser.invalidReason = `Overridden by ${winner.source === 'User' ? 'user route' : winner.source === 'VirtualNetworkGateway' ? 'gateway route' : 'system route'} ${winner.name}`;
    }
  }

  return routes.sort((a, b) => a.prefix.prefix - b.prefix.prefix || a.prefix.base - b.prefix.base);
}

/** Active routes that share the winning route's prefix (ECMP set). */
export function ecmpSet(routes: EffectiveRoute[], winner: EffectiveRoute): EffectiveRoute[] {
  return routes.filter((route) => route.state === 'Active' && route.prefix.text === winner.prefix.text && route.nextHopType === winner.nextHopType);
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
