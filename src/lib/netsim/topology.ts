import { parseCidr, parseIp, type Cidr } from './ip';
import type {
  Design,
  DesignNode,
  FirewallRule,
  LbRule,
  Listener,
  NsgRule,
  PeeringData,
  ResourceKind,
  UserRoute,
} from './types';

/**
 * Normalised, engine-friendly view of a design. Invalid values (bad CIDRs,
 * unparseable IPs) are dropped here; validation reports them separately.
 */

export interface TVnet {
  id: string;
  name: string;
  spaces: Cidr[];
  subnetIds: string[];
  peerings: TPeering[];
  /** Gateways living in this VNet's GatewaySubnet (or anywhere in it). */
  gatewayIds: string[];
  routeServerId?: string;
  /** Virtual WAN hub this VNet is connected to. */
  hubId?: string;
  dnsLinks: { zoneId: string; autoRegistration: boolean }[];
  /** Custom DNS servers; empty means Azure-provided DNS. Invalid entries are dropped. */
  dnsServers: number[];
}

export interface TRouteServer {
  id: string;
  name: string;
  vnetId?: string;
  subnetId?: string;
  branchToBranch: boolean;
  /** BGP-peered NVAs. */
  peerIds: string[];
}

export interface TDnsZone {
  id: string;
  name: string;
  zoneName: string;
  records: { name: string; ip: number | null }[];
  fallbackToInternet: boolean;
  links: { vnetId: string; autoRegistration: boolean }[];
  /** Private endpoints that register their A record through a zone group. */
  endpointIds: string[];
}

export interface THub {
  id: string;
  name: string;
  prefix: Cidr | null;
  secured: boolean;
  firewallRules: FirewallRule[];
  privateIntent: boolean;
  internetIntent: boolean;
  branchToBranch: boolean;
  vnetIds: string[];
  siteIds: string[];
}

export interface TPeering {
  edgeId: string;
  remoteVnetId: string;
  allowForwardedTraffic: boolean;
  /** This VNet uses the remote VNet's gateway. */
  usesRemoteGateway: boolean;
  /** The remote VNet uses this VNet's gateway. */
  providesGateway: boolean;
}

export interface TSubnet {
  id: string;
  name: string;
  vnetId: string;
  cidr: Cidr | null;
  privateSubnet: boolean;
  nsgId?: string;
  routeTableId?: string;
  natGatewayId?: string;
  endpointIds: string[];
}

export interface TEndpoint {
  id: string;
  kind: ResourceKind;
  name: string;
  subnetId?: string;
  vnetId?: string;
  ip: number | null;
  publicIp: boolean;
  nicNsgId?: string;
  /** Appliance properties. */
  forwards: boolean;
  stateful: boolean;
  firewallRules?: FirewallRule[];
  /** Private endpoint network policies. */
  networkPolicies: boolean;
  /** On-premises only. */
  prefixes: Cidr[];
  /** Gateways only: connected on-prem site ids. On-prem only: connected gateway ids. */
  connections: string[];
  /** Load balancers and application gateways: backend pool members. */
  backendIds: string[];
  lbRules?: LbRule[];
  listeners?: Listener[];
  backendPort?: number;
  /** Public load balancer that gives this backend outbound SNAT (outbound rule). */
  outboundLbId?: string;
  /** NVA BGP settings. */
  bgpAsn?: number;
  bgpPrefixes: Cidr[];
  /** Private endpoint public FQDN. */
  fqdn?: string;
  /** On-premises sites: Virtual WAN hubs they connect to. */
  hubIds: string[];
}

export interface TNsg {
  id: string;
  name: string;
  rules: NsgRule[];
}

export interface TRouteTable {
  id: string;
  name: string;
  routes: UserRoute[];
  propagateGatewayRoutes: boolean;
}

export interface Topology {
  vnets: Map<string, TVnet>;
  subnets: Map<string, TSubnet>;
  endpoints: Map<string, TEndpoint>;
  nsgs: Map<string, TNsg>;
  routeTables: Map<string, TRouteTable>;
  natGateways: Map<string, { id: string; name: string }>;
  routeServers: Map<string, TRouteServer>;
  dnsZones: Map<string, TDnsZone>;
  hubs: Map<string, THub>;
  nodesById: Map<string, DesignNode>;
}

const cidrs = (values: string[]): Cidr[] =>
  values.map((value) => parseCidr(value)).filter((value): value is Cidr => value !== null);

export function buildTopology(design: Design): Topology {
  const nodesById = new Map(design.nodes.map((node) => [node.id, node]));
  const topo: Topology = {
    vnets: new Map(),
    subnets: new Map(),
    endpoints: new Map(),
    nsgs: new Map(),
    routeTables: new Map(),
    natGateways: new Map(),
    routeServers: new Map(),
    dnsZones: new Map(),
    hubs: new Map(),
    nodesById,
  };

  for (const node of design.nodes) {
    switch (node.type) {
      case 'vnet': {
        const data = node.data as DesignNode<'vnet'>['data'];
        topo.vnets.set(node.id, {
          id: node.id,
          name: data.name,
          spaces: cidrs(data.addressSpaces),
          subnetIds: [],
          peerings: [],
          gatewayIds: [],
          dnsLinks: [],
          dnsServers: (data.dnsServers ?? []).map((ip) => parseIp(ip.trim())).filter((ip): ip is number => ip !== null),
        });
        break;
      }
      case 'privateDnsZone': {
        const data = node.data as DesignNode<'privateDnsZone'>['data'];
        topo.dnsZones.set(node.id, {
          id: node.id,
          name: data.name,
          zoneName: data.zoneName.trim().toLowerCase().replace(/\.$/, ''),
          records: data.records.map((record) => ({ name: record.name.trim().toLowerCase(), ip: parseIp(record.ip) })),
          fallbackToInternet: data.fallbackToInternet,
          links: [],
          endpointIds: [],
        });
        break;
      }
      case 'vwanHub': {
        const data = node.data as DesignNode<'vwanHub'>['data'];
        topo.hubs.set(node.id, {
          id: node.id,
          name: data.name,
          prefix: parseCidr(data.addressPrefix),
          secured: data.secured,
          firewallRules: data.firewallRules,
          privateIntent: data.secured && data.privateIntent,
          internetIntent: data.secured && data.internetIntent,
          branchToBranch: data.branchToBranch,
          vnetIds: [],
          siteIds: [],
        });
        break;
      }
      case 'nsg': {
        const data = node.data as DesignNode<'nsg'>['data'];
        topo.nsgs.set(node.id, { id: node.id, name: data.name, rules: data.rules });
        break;
      }
      case 'routeTable': {
        const data = node.data as DesignNode<'routeTable'>['data'];
        topo.routeTables.set(node.id, {
          id: node.id,
          name: data.name,
          routes: data.routes,
          propagateGatewayRoutes: data.propagateGatewayRoutes,
        });
        break;
      }
      case 'natGateway':
        topo.natGateways.set(node.id, { id: node.id, name: node.data.name });
        break;
      default:
        break;
    }
  }

  for (const node of design.nodes) {
    if (node.type !== 'subnet') continue;
    const vnet = node.parentId ? topo.vnets.get(node.parentId) : undefined;
    if (!vnet) continue;
    const data = node.data as DesignNode<'subnet'>['data'];
    topo.subnets.set(node.id, {
      id: node.id,
      name: data.name,
      vnetId: vnet.id,
      cidr: parseCidr(data.cidr),
      privateSubnet: data.privateSubnet,
      endpointIds: [],
    });
    vnet.subnetIds.push(node.id);
  }

  for (const node of design.nodes) {
    const base = {
      id: node.id,
      kind: node.type,
      name: node.data.name,
      ip: null as number | null,
      publicIp: false,
      forwards: false,
      stateful: false,
      networkPolicies: true,
      prefixes: [] as Cidr[],
      connections: [] as string[],
      backendIds: [] as string[],
      bgpPrefixes: [] as Cidr[],
      hubIds: [] as string[],
    };
    let endpoint: TEndpoint | null = null;
    switch (node.type) {
      case 'vm': {
        const data = node.data as DesignNode<'vm'>['data'];
        endpoint = { ...base, ip: parseIp(data.privateIp), publicIp: data.publicIp };
        break;
      }
      case 'firewall': {
        const data = node.data as DesignNode<'firewall'>['data'];
        endpoint = {
          ...base,
          ip: parseIp(data.privateIp),
          publicIp: true,
          forwards: true,
          stateful: true,
          firewallRules: data.rules,
        };
        break;
      }
      case 'nva': {
        const data = node.data as DesignNode<'nva'>['data'];
        endpoint = {
          ...base,
          ip: parseIp(data.privateIp),
          publicIp: data.publicIp,
          forwards: data.ipForwarding,
          stateful: data.stateful,
          bgpAsn: data.bgpAsn,
          bgpPrefixes: cidrs(data.bgpPrefixes ?? []),
        };
        break;
      }
      case 'vpnGateway':
      case 'erGateway':
      case 'bastion': {
        const data = node.data as DesignNode<'vpnGateway'>['data'];
        endpoint = { ...base, ip: parseIp(data.privateIp), publicIp: node.type === 'bastion' };
        break;
      }
      case 'privateEndpoint': {
        const data = node.data as DesignNode<'privateEndpoint'>['data'];
        endpoint = {
          ...base,
          ip: parseIp(data.privateIp),
          networkPolicies: data.networkPolicies,
          fqdn: data.fqdn?.trim().toLowerCase().replace(/\.$/, '') || undefined,
        };
        break;
      }
      case 'loadBalancer': {
        const data = node.data as DesignNode<'loadBalancer'>['data'];
        const internal = Boolean(node.parentId);
        endpoint = {
          ...base,
          ip: parseIp(internal ? data.privateIp : data.publicFrontendIp),
          publicIp: !internal,
          lbRules: data.rules,
          outboundLbId: undefined,
        };
        break;
      }
      case 'appGateway': {
        const data = node.data as DesignNode<'appGateway'>['data'];
        endpoint = {
          ...base,
          ip: parseIp(data.privateIp),
          publicIp: data.publicFrontend,
          listeners: data.listeners,
          backendPort: data.backendPort,
        };
        break;
      }
      case 'onPremises': {
        const data = node.data as DesignNode<'onPremises'>['data'];
        endpoint = { ...base, ip: parseIp(data.hostIp), prefixes: cidrs(data.addressPrefixes) };
        break;
      }
      case 'internet': {
        const data = node.data as DesignNode<'internet'>['data'];
        endpoint = { ...base, ip: parseIp(data.hostIp) };
        break;
      }
      default:
        break;
    }
    if (!endpoint) continue;
    const subnet = node.parentId ? topo.subnets.get(node.parentId) : undefined;
    if (subnet) {
      endpoint.subnetId = subnet.id;
      endpoint.vnetId = subnet.vnetId;
      subnet.endpointIds.push(endpoint.id);
      if (node.type === 'vpnGateway' || node.type === 'erGateway') {
        topo.vnets.get(subnet.vnetId)?.gatewayIds.push(endpoint.id);
      }
    }
    topo.endpoints.set(endpoint.id, endpoint);
  }

  for (const node of design.nodes) {
    if (node.type !== 'routeServer') continue;
    const subnet = node.parentId ? topo.subnets.get(node.parentId) : undefined;
    topo.routeServers.set(node.id, {
      id: node.id,
      name: node.data.name,
      vnetId: subnet?.vnetId,
      subnetId: subnet?.id,
      branchToBranch: (node.data as DesignNode<'routeServer'>['data']).branchToBranch,
      peerIds: [],
    });
    const vnet = subnet ? topo.vnets.get(subnet.vnetId) : undefined;
    if (vnet && !vnet.routeServerId) vnet.routeServerId = node.id;
  }

  for (const edge of design.edges) {
    if (edge.type === 'bgp') {
      const rs = topo.routeServers.get(edge.source);
      if (rs && topo.endpoints.has(edge.target)) rs.peerIds.push(edge.target);
      continue;
    }
    if (edge.type === 'dnsLink') {
      const zone = topo.dnsZones.get(edge.source);
      const vnet = topo.vnets.get(edge.target);
      if (zone && vnet) {
        const autoRegistration = Boolean((edge.data as { autoRegistration?: boolean }).autoRegistration);
        zone.links.push({ vnetId: vnet.id, autoRegistration });
        vnet.dnsLinks.push({ zoneId: zone.id, autoRegistration });
      }
      continue;
    }
    if (edge.type === 'zoneGroup') {
      const zone = topo.dnsZones.get(edge.source);
      if (zone && topo.endpoints.has(edge.target)) zone.endpointIds.push(edge.target);
      continue;
    }
    if (edge.type === 'hubConnection') {
      const hub = topo.hubs.get(edge.source);
      const vnet = topo.vnets.get(edge.target);
      if (hub && vnet && !vnet.hubId) {
        hub.vnetIds.push(vnet.id);
        vnet.hubId = hub.id;
      }
      continue;
    }
    if (edge.type === 'hubSite') {
      const hub = topo.hubs.get(edge.source);
      const site = topo.endpoints.get(edge.target);
      if (hub && site) {
        hub.siteIds.push(site.id);
        site.hubIds.push(hub.id);
      }
      continue;
    }
    if (edge.type === 'peering') {
      const a = topo.vnets.get(edge.source);
      const b = topo.vnets.get(edge.target);
      if (!a || !b || a === b) continue;
      const data = edge.data as PeeringData;
      a.peerings.push({
        edgeId: edge.id,
        remoteVnetId: b.id,
        allowForwardedTraffic: data.allowForwardedTraffic,
        usesRemoteGateway: data.gatewayTransit === 'target',
        providesGateway: data.gatewayTransit === 'source',
      });
      b.peerings.push({
        edgeId: edge.id,
        remoteVnetId: a.id,
        allowForwardedTraffic: data.allowForwardedTraffic,
        usesRemoteGateway: data.gatewayTransit === 'source',
        providesGateway: data.gatewayTransit === 'target',
      });
    } else if (edge.type === 'vpn' || edge.type === 'expressroute') {
      if (!(edge.data as { enabled: boolean }).enabled) continue;
      const gateway = topo.endpoints.get(edge.source);
      const site = topo.endpoints.get(edge.target);
      if (!gateway || !site) continue;
      gateway.connections.push(site.id);
      site.connections.push(gateway.id);
    } else if (edge.type === 'backend') {
      const frontend = topo.endpoints.get(edge.source);
      const member = topo.endpoints.get(edge.target);
      if (frontend && member && !frontend.backendIds.includes(member.id)) frontend.backendIds.push(member.id);
    } else if (edge.type === 'association') {
      const target = edge.target;
      const subnet = topo.subnets.get(target);
      if (topo.nsgs.has(edge.source)) {
        if (subnet) subnet.nsgId = edge.source;
        const endpoint = topo.endpoints.get(target);
        if (endpoint) endpoint.nicNsgId = edge.source;
      } else if (topo.routeTables.has(edge.source) && subnet) {
        subnet.routeTableId = edge.source;
      } else if (topo.natGateways.has(edge.source) && subnet) {
        subnet.natGatewayId = edge.source;
      }
    }
  }

  for (const node of design.nodes) {
    if (node.type !== 'loadBalancer' || node.parentId) continue;
    if (!(node.data as DesignNode<'loadBalancer'>['data']).outboundSnat) continue;
    for (const id of topo.endpoints.get(node.id)?.backendIds ?? []) {
      const member = topo.endpoints.get(id);
      if (member && !member.outboundLbId) member.outboundLbId = node.id;
    }
  }

  return topo;
}

/** Finds any endpoint (including public frontends outside a VNet) that owns `ip`. */
export function findAnyEndpointByIp(topo: Topology, ip: number): TEndpoint | undefined {
  return findEndpointByIp(topo, ip) ?? [...topo.endpoints.values()].find((e) => e.ip === ip && !e.vnetId && e.kind === 'loadBalancer');
}

/** Finds the endpoint inside Azure that owns `ip` within the given VNets. */
export function findEndpointByIp(topo: Topology, ip: number, vnetIds?: Set<string>): TEndpoint | undefined {
  for (const endpoint of topo.endpoints.values()) {
    if (endpoint.ip !== ip || !endpoint.vnetId) continue;
    if (vnetIds && !vnetIds.has(endpoint.vnetId)) continue;
    return endpoint;
  }
  return undefined;
}
