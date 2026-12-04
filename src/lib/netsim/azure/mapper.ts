import { COLLAPSED_SIZE } from '../collapse';
import { formatIp, nextFreeIp, parseCidr, parseIp } from '../ip';
import {
  DESIGN_VERSION,
  type DataByKind,
  type Design,
  type DesignEdge,
  type DesignNode,
  type EdgeDataByKind,
  type EdgeKind,
  type FirewallRule,
  type LbRule,
  type Listener,
  type NextHopType,
  type NsgRule,
  type Protocol,
  type ResourceKind,
  type UserRoute,
} from '../types';
import type { AzResource } from './arm';
import { emptyExtras, key, type Extras, type ExtrasRequest, type Inventory } from './inventory';

/**
 * Turns Azure resources into a simulator design. Pure, so it can be tested
 * without a tenant. Whatever the simulator can't model is skipped or
 * approximated and reported in `notes`, so traces never silently lie.
 */

const T = {
  vnet: 'microsoft.network/virtualnetworks',
  nic: 'microsoft.network/networkinterfaces',
  nsg: 'microsoft.network/networksecuritygroups',
  routeTable: 'microsoft.network/routetables',
  nat: 'microsoft.network/natgateways',
  pip: 'microsoft.network/publicipaddresses',
  firewall: 'microsoft.network/azurefirewalls',
  gateway: 'microsoft.network/virtualnetworkgateways',
  connection: 'microsoft.network/connections',
  lng: 'microsoft.network/localnetworkgateways',
  bastion: 'microsoft.network/bastionhosts',
  pe: 'microsoft.network/privateendpoints',
  lb: 'microsoft.network/loadbalancers',
  appGw: 'microsoft.network/applicationgateways',
  hub: 'microsoft.network/virtualhubs',
  wan: 'microsoft.network/virtualwans',
  vpnGw: 'microsoft.network/vpngateways',
  vpnSite: 'microsoft.network/vpnsites',
  erGw: 'microsoft.network/expressroutegateways',
  circuit: 'microsoft.network/expressroutecircuits',
  zone: 'microsoft.network/privatednszones',
  zoneLink: 'microsoft.network/privatednszones/virtualnetworklinks',
} as const;

const lastSegment = (id: string | undefined) => (id ?? '').split('/').filter(Boolean).pop() ?? '';
/** `/subscriptions/.../virtualNetworks/vnet/subnets/snet` → `/subscriptions/.../virtualNetworks/vnet` */
const parentOf = (id: string | undefined, child: string) => {
  const k = key(id);
  const at = k.lastIndexOf(`/${child}/`);
  return at >= 0 ? k.slice(0, at) : k;
};
const vnetOfSubnet = (subnetId: string | undefined) => parentOf(subnetId, 'subnets');
const circuitOfPeering = (peeringId: string | undefined) => parentOf(peeringId, 'peerings');

/* ---------------- index ---------------- */

class Index {
  readonly byId = new Map<string, AzResource>();
  readonly byType = new Map<string, AzResource[]>();
  /** NIC ip configurations by subnet. */
  readonly nicsBySubnet = new Map<string, AzResource[]>();
  /** Private endpoint NIC by private endpoint id. */
  readonly peNic = new Map<string, AzResource>();
  /** Route Server / hub ip configurations by subnet. */
  readonly hubBySubnet = new Map<string, string>();

  constructor(
    resources: AzResource[],
    readonly extras: Extras
  ) {
    for (const resource of resources) {
      this.byId.set(key(resource.id), resource);
      const list = this.byType.get(resource.type) ?? [];
      list.push(resource);
      this.byType.set(resource.type, list);
    }
    for (const nic of this.of(T.nic)) {
      const pe = key(nic.properties?.privateEndpoint?.id);
      if (pe) this.peNic.set(pe, nic);
      const subnet = key(nic.properties?.ipConfigurations?.[0]?.properties?.subnet?.id);
      if (subnet) this.nicsBySubnet.set(subnet, [...(this.nicsBySubnet.get(subnet) ?? []), nic]);
    }
    for (const [hubId, configs] of Object.entries(extras.hubIpConfigs)) {
      for (const config of configs) {
        const subnet = key(config.properties?.subnet?.id);
        if (subnet) this.hubBySubnet.set(subnet, hubId);
      }
    }
  }

  of(type: string): AzResource[] {
    return this.byType.get(type) ?? [];
  }

  get(id: string | undefined): AzResource | undefined {
    return this.byId.get(key(id));
  }

  isRouteServer(hub: AzResource) {
    return hub.type === T.hub && !hub.properties?.virtualWan?.id;
  }
}

/** Subnet the resource's first ip configuration sits in. */
const subnetIdOf = (resource: AzResource): string => {
  const p = resource.properties ?? {};
  return key(
    p.ipConfigurations?.[0]?.properties?.subnet?.id ??
      p.gatewayIPConfigurations?.[0]?.properties?.subnet?.id ??
      p.frontendIPConfigurations?.find((f: any) => f.properties?.subnet?.id)?.properties?.subnet?.id ??
      p.subnet?.id
  );
};

/* ---------------- selection ---------------- */

export interface VnetSummary {
  id: string;
  name: string;
  location: string;
  subscriptionId: string;
  resourceGroup: string;
  addressSpaces: string[];
  subnetCount: number;
  peeringCount: number;
}

export function listVnets(resources: AzResource[]): VnetSummary[] {
  return resources
    .filter((r) => r.type === T.vnet)
    .map((vnet) => ({
      id: key(vnet.id),
      name: vnet.name,
      location: vnet.location ?? '',
      subscriptionId: vnet.subscriptionId ?? '',
      resourceGroup: vnet.resourceGroup ?? '',
      addressSpaces: vnet.properties?.addressSpace?.addressPrefixes ?? [],
      subnetCount: vnet.properties?.subnets?.length ?? 0,
      peeringCount: vnet.properties?.virtualNetworkPeerings?.length ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Virtual WAN hubs that should come along with the selected VNets (all hubs in a WAN that serves one of them). */
function selectedHubs(index: Index, vnets: Set<string>): AzResource[] {
  const hubs = index.of(T.hub).filter((hub) => !index.isRouteServer(hub));
  const connected = hubs.filter((hub) =>
    (index.extras.hubConnections[key(hub.id)] ?? []).some((conn) => vnets.has(key(conn.properties?.remoteVirtualNetwork?.id)))
  );
  const wans = new Set(connected.map((hub) => key(hub.properties?.virtualWan?.id)));
  return hubs.filter((hub) => wans.has(key(hub.properties?.virtualWan?.id)));
}

/**
 * Child resources to fetch for a selection. Call it twice: first without
 * extras (hubs, Route Servers, private endpoints), then with the result
 * (firewall policies and DNS zones depend on the first round).
 */
export function planExtras(resources: AzResource[], vnetIds: string[], extras?: Extras): ExtrasRequest {
  const vnets = new Set(vnetIds.map(key));
  const inSelection = (r: AzResource) => vnets.has(vnetOfSubnet(subnetIdOf(r)));
  const index = new Index(resources, extras ?? emptyExtras());
  if (!extras) {
    const hubs = index.of(T.hub);
    return {
      firewallPolicyIds: [],
      dnsZoneIds: [],
      privateEndpointIds: index.of(T.pe).filter(inSelection).map((pe) => pe.id),
      vwanHubIds: hubs.filter((hub) => !index.isRouteServer(hub)).map((hub) => hub.id),
      routeServerIds: hubs.filter((hub) => index.isRouteServer(hub)).map((hub) => hub.id),
    };
  }
  const hubs = new Set(selectedHubs(index, vnets).map((hub) => key(hub.id)));
  const firewalls = index.of(T.firewall).filter((fw) => inSelection(fw) || hubs.has(key(fw.properties?.virtualHub?.id)));
  const zones = new Set<string>();
  for (const link of index.of(T.zoneLink)) {
    if (vnets.has(key(link.properties?.virtualNetwork?.id))) zones.add(parentOf(link.id, 'virtualnetworklinks'));
  }
  for (const groups of Object.values(extras.zoneGroups)) {
    for (const group of groups) {
      for (const config of group.properties?.privateDnsZoneConfigs ?? []) zones.add(key(config.properties?.privateDnsZoneId));
    }
  }
  return {
    firewallPolicyIds: [...new Set(firewalls.map((fw) => fw.properties?.firewallPolicy?.id).filter(Boolean))],
    dnsZoneIds: [...zones].map((id) => index.get(id)?.id ?? id).filter((id) => index.get(id)),
    privateEndpointIds: [],
    vwanHubIds: [],
    routeServerIds: [],
  };
}

export function mergeExtras(a: Extras, b: Extras): Extras {
  return {
    ruleCollectionGroups: { ...a.ruleCollectionGroups, ...b.ruleCollectionGroups },
    dnsRecords: { ...a.dnsRecords, ...b.dnsRecords },
    zoneGroups: { ...a.zoneGroups, ...b.zoneGroups },
    hubConnections: { ...a.hubConnections, ...b.hubConnections },
    routingIntent: { ...a.routingIntent, ...b.routingIntent },
    bgpConnections: { ...a.bgpConnections, ...b.bgpConnections },
    hubIpConfigs: { ...a.hubIpConfigs, ...b.hubIpConfigs },
    failed: [...a.failed, ...b.failed],
  };
}

/* ---------------- rule mapping ---------------- */

const PROTOCOLS: Record<string, Protocol> = { '*': 'Any', any: 'Any', tcp: 'TCP', udp: 'UDP', icmp: 'ICMP' };
const joined = (single: unknown, plural: unknown, fallback = '*') => {
  if (typeof single === 'string' && single) return single;
  if (Array.isArray(plural) && plural.length) return plural.join(',');
  return fallback;
};

class Notes {
  private readonly counts = new Map<string, number>();
  add(text: string, count = 1) {
    this.counts.set(text, (this.counts.get(text) ?? 0) + count);
  }
  list(): string[] {
    return [...this.counts.entries()].map(([text, count]) => text.replace('{n}', String(count)));
  }
}

function mapNsgRules(nsg: AzResource, notes: Notes): NsgRule[] {
  const rules: NsgRule[] = [];
  for (const rule of nsg.properties?.securityRules ?? []) {
    const p = rule.properties ?? {};
    if (p.sourceApplicationSecurityGroups?.length || p.destinationApplicationSecurityGroups?.length) {
      notes.add('{n} NSG rule(s) use application security groups and were left out.');
      continue;
    }
    const protocol = PROTOCOLS[String(p.protocol ?? '*').toLowerCase()];
    if (!protocol) notes.add('{n} NSG rule(s) for ESP/AH were imported as Any protocol.');
    rules.push({
      id: key(rule.id) || `${nsg.name}-${rule.name}`,
      name: rule.name,
      priority: Number(p.priority) || 4096,
      direction: p.direction === 'Outbound' ? 'Outbound' : 'Inbound',
      access: p.access === 'Deny' ? 'Deny' : 'Allow',
      protocol: protocol ?? 'Any',
      source: joined(p.sourceAddressPrefix, p.sourceAddressPrefixes),
      destination: joined(p.destinationAddressPrefix, p.destinationAddressPrefixes),
      destinationPorts: joined(p.destinationPortRange, p.destinationPortRanges),
    });
  }
  return rules;
}

const NEXT_HOPS: NextHopType[] = ['VirtualAppliance', 'VirtualNetworkGateway', 'VnetLocal', 'Internet', 'None'];

function mapRoutes(table: AzResource, notes: Notes): UserRoute[] {
  const routes: UserRoute[] = [];
  for (const route of table.properties?.routes ?? []) {
    const p = route.properties ?? {};
    const nextHopType = NEXT_HOPS.find((hop) => hop.toLowerCase() === String(p.nextHopType).toLowerCase());
    if (!nextHopType) {
      notes.add('{n} route(s) with an unsupported next hop type were left out.');
      continue;
    }
    if (!parseCidr(String(p.addressPrefix ?? ''))) {
      notes.add('{n} route(s) that target a service tag were left out.');
      continue;
    }
    routes.push({ id: key(route.id) || route.name, name: route.name, prefix: p.addressPrefix, nextHopType, nextHopIp: p.nextHopIpAddress || undefined });
  }
  return routes;
}

/** Network rules from a firewall policy (rule collection groups) or classic rules, in evaluation order. */
function mapFirewallRules(firewall: AzResource, index: Index, notes: Notes): FirewallRule[] {
  const rules: FirewallRule[] = [];
  const push = (name: string, action: string, protocols: string[], src: string[], dst: string[], ports: string[]) => {
    const list = protocols.length ? protocols : ['Any'];
    for (const raw of list) {
      const protocol = PROTOCOLS[raw.toLowerCase()] ?? 'Any';
      rules.push({
        id: `${firewall.name}-${rules.length}`,
        name: list.length > 1 ? `${name}-${protocol.toLowerCase()}` : name,
        priority: 100 + rules.length * 10,
        action: action === 'Deny' ? 'Deny' : 'Allow',
        protocol,
        source: src.join(',') || '*',
        destination: dst.join(',') || '*',
        destinationPorts: ports.join(',') || '*',
      });
    }
  };

  const policyId = firewall.properties?.firewallPolicy?.id;
  if (policyId) {
    const policy = index.get(policyId);
    if (policy?.properties?.basePolicy?.id) notes.add('{n} firewall polic(ies) inherit from a parent policy; only the rules on the child policy were imported.');
    const groups = index.extras.ruleCollectionGroups[key(policyId)];
    if (!groups) {
      notes.add(`{n} firewall polic(ies) could not be read, so those firewalls have no rules and deny everything.`);
      return rules;
    }
    const sorted = [...groups].sort((a, b) => (a.properties?.priority ?? 0) - (b.properties?.priority ?? 0));
    for (const group of sorted) {
      const collections = [...(group.properties?.ruleCollections ?? [])].sort((a: any, b: any) => (a.priority ?? 0) - (b.priority ?? 0));
      for (const collection of collections) {
        for (const rule of collection.rules ?? []) {
          if (rule.ruleType === 'ApplicationRule') {
            notes.add('{n} firewall application rule(s) (FQDN-based) are not simulated.');
            continue;
          }
          if (rule.ruleType === 'NatRule') {
            notes.add('{n} firewall DNAT rule(s) are not simulated.');
            continue;
          }
          if (rule.sourceIpGroups?.length || rule.destinationIpGroups?.length || rule.destinationFqdns?.length) {
            notes.add('{n} firewall network rule(s) use IP groups or FQDNs and were left out.');
            continue;
          }
          push(rule.name, collection.action?.type, rule.ipProtocols ?? [], rule.sourceAddresses ?? [], rule.destinationAddresses ?? [], rule.destinationPorts ?? []);
        }
      }
    }
    return rules;
  }

  // Classic rules
  const collections = [...(firewall.properties?.networkRuleCollections ?? [])].sort(
    (a: any, b: any) => (a.properties?.priority ?? 0) - (b.properties?.priority ?? 0)
  );
  for (const collection of collections) {
    for (const rule of collection.properties?.rules ?? []) {
      if (rule.destinationFqdns?.length || rule.sourceIpGroups?.length || rule.destinationIpGroups?.length) {
        notes.add('{n} firewall network rule(s) use IP groups or FQDNs and were left out.');
        continue;
      }
      push(rule.name, collection.properties?.action?.type, rule.protocols ?? [], rule.sourceAddresses ?? [], rule.destinationAddresses ?? [], rule.destinationPorts ?? []);
    }
  }
  const appRules = (firewall.properties?.applicationRuleCollections ?? []).reduce((n: number, c: any) => n + (c.properties?.rules?.length ?? 0), 0);
  if (appRules) notes.add('{n} firewall application rule(s) (FQDN-based) are not simulated.', appRules);
  return rules;
}

/* ---------------- layout ---------------- */

const CELL = { w: 120, h: 105 };
const SUBNET_MIN = { w: 250, h: 170 };
const VNET_PAD = { x: 20, top: 70, bottom: 25, gap: 25 };
const SUBNETS_PER_ROW = 4;
/** Narrowest the VNet grid gets, so small imports still read left to right. */
const MIN_ROW_WIDTH = 2000;
const GAP = 120;
/** Above this many nodes, imports start with every VNet collapsed. */
export const COLLAPSE_ABOVE = 1500;

interface Box {
  w: number;
  h: number;
}

function gridSize(count: number): { cols: number; rows: number } {
  const cols = Math.min(3, Math.max(1, count));
  return { cols, rows: Math.max(1, Math.ceil(count / 3)) };
}

/* ---------------- mapper ---------------- */

export interface ImportResult {
  design: Design;
  notes: string[];
  counts: { vnets: number; resources: number; connections: number };
}

export function mapInventory(inventory: Inventory, vnetIds: string[], name: string): ImportResult {
  const index = new Index(inventory.resources, inventory.extras);
  const notes = new Notes();
  const selected = new Set(vnetIds.map(key));

  const nodes: DesignNode[] = [];
  const edges: DesignEdge[] = [];
  const nodeIds = new Map<string, string>();
  let counter = 0;
  const idFor = (resourceKey: string) => {
    let id = nodeIds.get(resourceKey);
    if (!id) {
      id = `az${++counter}`;
      nodeIds.set(resourceKey, id);
    }
    return id;
  };
  const byKey = new Map<string, DesignNode>();
  const keyOfNode = new Map<string, string>();
  const has = (resourceKey: string) => byKey.has(resourceKey);
  const nodeOf = (resourceKey: string) => byKey.get(resourceKey);
  const addNode = <K extends ResourceKind>(kind: K, resourceKey: string, data: DataByKind[K], parentKey?: string) => {
    const existing = byKey.get(resourceKey);
    if (existing) return existing.id;
    const id = idFor(resourceKey);
    const node = { id, type: kind, parentId: parentKey ? nodeIds.get(parentKey) : undefined, position: { x: 0, y: 0 }, data } as DesignNode;
    nodes.push(node);
    byKey.set(resourceKey, node);
    keyOfNode.set(id, resourceKey);
    return id;
  };
  const edgeKeys = new Set<string>();
  const addEdge = <K extends EdgeKind>(type: K, sourceKey: string, targetKey: string, data: EdgeDataByKind[K]) => {
    const source = nodeIds.get(sourceKey);
    const target = nodeIds.get(targetKey);
    if (!source || !target) return;
    const k = `${type}:${source}:${target}`;
    if (edgeKeys.has(k)) return;
    edgeKeys.add(k);
    edges.push({ id: `e${edges.length + 1}`, type, source, target, data } as DesignEdge);
  };

  /* --- IP bookkeeping per subnet (for resources Azure doesn't expose an IP for) --- */
  const subnetCidr = new Map<string, string>();
  const taken = new Map<string, number[]>();
  const claim = (subnetKey: string, ip: string | undefined) => {
    const value = ip ? parseIp(ip) : null;
    if (value !== null) taken.set(subnetKey, [...(taken.get(subnetKey) ?? []), value]);
    return ip;
  };
  const allocate = (subnetKey: string): string => {
    const cidr = parseCidr(subnetCidr.get(subnetKey) ?? '');
    const ip = cidr ? nextFreeIp(cidr, taken.get(subnetKey) ?? []) : null;
    if (ip === null) return '';
    claim(subnetKey, formatIp(ip));
    return formatIp(ip);
  };

  /* --- VNets and subnets --- */
  const vnets = index.of(T.vnet).filter((vnet) => selected.has(key(vnet.id)));
  for (const vnet of vnets) {
    const dnsServers: string[] = vnet.properties?.dhcpOptions?.dnsServers ?? [];
    addNode('vnet', key(vnet.id), {
      name: vnet.name,
      addressSpaces: vnet.properties?.addressSpace?.addressPrefixes ?? [],
      region: vnet.location ?? '',
      ...(dnsServers.length ? { dnsServers } : {}),
    });
    for (const subnet of vnet.properties?.subnets ?? []) {
      const p = subnet.properties ?? {};
      const cidr = p.addressPrefix ?? p.addressPrefixes?.[0];
      if (!cidr) continue;
      if (p.addressPrefixes?.length > 1) notes.add('{n} subnet(s) have several address prefixes; only the first was imported.');
      subnetCidr.set(key(subnet.id), cidr);
      addNode('subnet', key(subnet.id), { name: subnet.name, cidr, privateSubnet: p.defaultOutboundAccess === false }, key(vnet.id));
    }
  }
  const subnetIncluded = (subnetKey: string) => has(subnetKey);

  /* --- attachables, created on first use --- */
  const nsgNode = (id: string | undefined) => {
    const nsg = index.get(id);
    if (!nsg) return undefined;
    addNode('nsg', key(nsg.id), { name: nsg.name, rules: mapNsgRules(nsg, notes) });
    return key(nsg.id);
  };
  for (const vnet of vnets) {
    for (const subnet of vnet.properties?.subnets ?? []) {
      const subnetKey = key(subnet.id);
      if (!subnetIncluded(subnetKey)) continue;
      const p = subnet.properties ?? {};
      const nsg = nsgNode(p.networkSecurityGroup?.id);
      if (nsg) addEdge('association', nsg, subnetKey, {});
      const table = index.get(p.routeTable?.id);
      if (table) {
        addNode('routeTable', key(table.id), {
          name: table.name,
          routes: mapRoutes(table, notes),
          propagateGatewayRoutes: !table.properties?.disableBgpRoutePropagation,
        });
        addEdge('association', key(table.id), subnetKey, {});
      }
      const nat = index.get(p.natGateway?.id);
      if (nat) {
        addNode('natGateway', key(nat.id), { name: nat.name });
        addEdge('association', key(nat.id), subnetKey, {});
      }
    }
  }

  /* --- VMs and NVAs (one node per NIC) --- */
  let serviceNics = 0;
  const nicNodes: { nic: AzResource; nodeKey: string }[] = [];
  const vmNicCount = new Map<string, number>();
  for (const nic of index.of(T.nic)) {
    const vm = key(nic.properties?.virtualMachine?.id);
    if (vm) vmNicCount.set(vm, (vmNicCount.get(vm) ?? 0) + 1);
  }
  for (const nic of index.of(T.nic)) {
    const p = nic.properties ?? {};
    const ipConfig = p.ipConfigurations?.find((c: any) => c.properties?.primary) ?? p.ipConfigurations?.[0];
    const subnetKey = key(ipConfig?.properties?.subnet?.id);
    if (!subnetIncluded(subnetKey) || p.privateEndpoint?.id) continue;
    const vmId = p.virtualMachine?.id;
    if (!vmId) {
      serviceNics++;
      continue;
    }
    const vmName = lastSegment(vmId);
    const nodeName = (vmNicCount.get(key(vmId)) ?? 1) > 1 ? `${vmName} (${nic.name})` : vmName;
    const privateIp = claim(subnetKey, ipConfig?.properties?.privateIPAddress) ?? '';
    const publicIp = Boolean(ipConfig?.properties?.publicIPAddress?.id);
    const nodeKey = key(nic.id);
    if (p.enableIPForwarding) {
      addNode('nva', nodeKey, { name: nodeName, privateIp, ipForwarding: true, stateful: true, publicIp }, subnetKey);
    } else {
      addNode('vm', nodeKey, { name: nodeName, privateIp, publicIp }, subnetKey);
    }
    nicNodes.push({ nic, nodeKey });
    const nsg = nsgNode(p.networkSecurityGroup?.id);
    if (nsg) addEdge('association', nsg, nodeKey, {});
  }
  if (serviceNics) notes.add(`${serviceNics} network interface(s) without a VM (managed services such as SQL Managed Instance) were left out.`);
  const multiNic = [...vmNicCount.values()].filter((n) => n > 1).length;
  if (multiNic) notes.add(`${multiNic} VM(s) have several NICs; each NIC is its own resource on the canvas.`);

  /* --- Azure Firewall in VNets --- */
  for (const fw of index.of(T.firewall)) {
    const subnetKey = subnetIdOf(fw);
    if (!subnetIncluded(subnetKey)) continue;
    const privateIp = claim(subnetKey, fw.properties?.ipConfigurations?.[0]?.properties?.privateIPAddress) ?? allocate(subnetKey);
    addNode('firewall', key(fw.id), { name: fw.name, privateIp, rules: mapFirewallRules(fw, index, notes) }, subnetKey);
  }

  /* --- VPN / ExpressRoute gateways --- */
  for (const gw of index.of(T.gateway)) {
    const subnetKey = subnetIdOf(gw);
    if (!subnetIncluded(subnetKey)) continue;
    const p = gw.properties ?? {};
    const ip =
      p.ipConfigurations?.[0]?.properties?.privateIPAddress ??
      p.bgpSettings?.bgpPeeringAddresses?.[0]?.defaultBgpIpAddresses?.[0] ??
      p.bgpSettings?.bgpPeeringAddress?.split(',')[0];
    const privateIp = claim(subnetKey, ip) ?? allocate(subnetKey);
    addNode(p.gatewayType === 'ExpressRoute' ? 'erGateway' : 'vpnGateway', key(gw.id), { name: gw.name, privateIp }, subnetKey);
  }

  /* --- on-premises sites --- */
  const sitePrefixHost = (prefixes: string[]) => {
    const cidr = prefixes.map((prefix) => parseCidr(prefix)).find(Boolean);
    return cidr ? formatIp(cidr.base + Math.min(10, Math.max(1, 2 ** (32 - cidr.prefix) - 2))) : '';
  };
  const siteNode = (resource: AzResource, prefixes: string[]) =>
    addNode('onPremises', key(resource.id), { name: resource.name, addressPrefixes: prefixes, hostIp: sitePrefixHost(prefixes) });

  for (const conn of index.of(T.connection)) {
    const p = conn.properties ?? {};
    const gwKey = key(p.virtualNetworkGateway1?.id);
    if (!has(gwKey)) continue;
    if (p.connectionType === 'IPsec') {
      const lng = index.get(p.localNetworkGateway2?.id);
      if (!lng) continue;
      siteNode(lng, lng.properties?.localNetworkAddressSpace?.addressPrefixes ?? []);
      addEdge('vpn', gwKey, key(lng.id), { enabled: true });
    } else if (p.connectionType === 'ExpressRoute') {
      const circuitKey = circuitOfPeering(p.peer?.id);
      const circuit = index.get(circuitKey);
      if (!circuit) {
        notes.add('{n} ExpressRoute connection(s) use a circuit you cannot read and were left out.');
        continue;
      }
      siteNode(circuit, []);
      notes.add('{n} ExpressRoute circuit(s) were imported without on-premises prefixes. Add them on the site.');
      addEdge('expressroute', gwKey, key(circuit.id), { enabled: true });
    } else {
      notes.add('{n} VNet-to-VNet connection(s) are not simulated.');
    }
  }

  /* --- Bastion --- */
  for (const bastion of index.of(T.bastion)) {
    const subnetKey = subnetIdOf(bastion);
    if (!subnetIncluded(subnetKey)) continue;
    addNode('bastion', key(bastion.id), { name: bastion.name, privateIp: allocate(subnetKey) }, subnetKey);
  }

  /* --- private endpoints --- */
  for (const pe of index.of(T.pe)) {
    const subnetKey = subnetIdOf(pe);
    if (!subnetIncluded(subnetKey)) continue;
    const p = pe.properties ?? {};
    const connection = p.privateLinkServiceConnections?.[0] ?? p.manualPrivateLinkServiceConnections?.[0];
    const targetName = lastSegment(connection?.properties?.privateLinkServiceId);
    const group = connection?.properties?.groupIds?.[0];
    const nicIp = index.peNic.get(key(pe.id))?.properties?.ipConfigurations?.[0]?.properties?.privateIPAddress;
    const privateIp = claim(subnetKey, nicIp ?? p.customDnsConfigs?.[0]?.ipAddresses?.[0]) ?? allocate(subnetKey);
    const subnet = index
      .get(vnetOfSubnet(subnetKey))
      ?.properties?.subnets?.find((s: any) => key(s.id) === subnetKey);
    const policies = String(subnet?.properties?.privateEndpointNetworkPolicies ?? 'Disabled');
    addNode(
      'privateEndpoint',
      key(pe.id),
      {
        name: pe.name,
        privateIp,
        target: targetName ? `${targetName}${group ? ` (${group})` : ''}` : 'Private Link service',
        fqdn: p.customDnsConfigs?.[0]?.fqdn,
        networkPolicies: policies !== 'Disabled',
      },
      subnetKey
    );
  }

  /* --- load balancers --- */
  const backendByIp = new Map<string, DesignNode>();
  for (const node of nodes) {
    const ip = (node.data as { privateIp?: string }).privateIp;
    if (ip && ['vm', 'nva', 'privateEndpoint'].includes(node.type) && !backendByIp.has(ip)) backendByIp.set(ip, node);
  }
  const endpointByIp = (ip: string | undefined) => (ip ? backendByIp.get(ip) : undefined);
  for (const lb of index.of(T.lb)) {
    const p = lb.properties ?? {};
    const lbKey = key(lb.id);
    const memberKeys = nicNodes
      .filter(({ nic }) =>
        (nic.properties?.ipConfigurations ?? []).some((c: any) =>
          (c.properties?.loadBalancerBackendAddressPools ?? []).some((pool: any) => key(pool.id).startsWith(`${lbKey}/`))
        )
      )
      .map(({ nodeKey }) => nodeKey);
    for (const pool of p.backendAddressPools ?? []) {
      for (const address of pool.properties?.loadBalancerBackendAddresses ?? []) {
        const member = endpointByIp(address.properties?.ipAddress);
        if (member) memberKeys.push(keyOfNode.get(member.id)!);
      }
    }
    const frontend = p.frontendIPConfigurations?.[0]?.properties ?? {};
    const subnetKey = key(frontend.subnet?.id);
    const internal = Boolean(subnetKey);
    if (internal ? !subnetIncluded(subnetKey) : memberKeys.length === 0) continue;
    if ((p.frontendIPConfigurations?.length ?? 0) > 1) notes.add('{n} load balancer(s) have several frontends; only the first was imported.');
    const rules: LbRule[] = (p.loadBalancingRules ?? []).map((rule: any) => ({
      id: key(rule.id) || rule.name,
      name: rule.name,
      protocol: rule.properties?.protocol === 'All' ? 'All' : rule.properties?.protocol === 'Udp' ? 'UDP' : 'TCP',
      frontendPort: Number(rule.properties?.frontendPort) || 0,
      backendPort: Number(rule.properties?.backendPort) || 0,
    }));
    const publicIp = index.get(frontend.publicIPAddress?.id)?.properties?.ipAddress ?? '';
    if (!internal && !publicIp) notes.add('{n} public load balancer(s) have no public IP address yet; set the frontend IP on the resource.');
    addNode(
      'loadBalancer',
      lbKey,
      {
        name: lb.name,
        privateIp: internal ? (claim(subnetKey, frontend.privateIPAddress) ?? allocate(subnetKey)) : '',
        publicFrontendIp: publicIp,
        rules,
        outboundSnat: (p.outboundRules?.length ?? 0) > 0,
      },
      internal ? subnetKey : undefined
    );
    for (const member of new Set(memberKeys)) {
      const kind = nodeOf(member)?.type;
      if (kind === 'vm' || kind === 'nva') addEdge('backend', lbKey, member, {});
    }
  }

  /* --- application gateways --- */
  for (const agw of index.of(T.appGw)) {
    const p = agw.properties ?? {};
    const subnetKey = key(p.gatewayIPConfigurations?.[0]?.properties?.subnet?.id);
    if (!subnetIncluded(subnetKey)) continue;
    const privateFrontend = p.frontendIPConfigurations?.find((f: any) => f.properties?.privateIPAddress);
    const ports = new Map<string, number>((p.frontendPorts ?? []).map((port: any) => [key(port.id), Number(port.properties?.port)]));
    const listeners: Listener[] = (p.httpListeners ?? []).map((listener: any) => ({
      id: key(listener.id) || listener.name,
      name: listener.name,
      protocol: listener.properties?.protocol === 'Https' ? 'HTTPS' : 'HTTP',
      port: ports.get(key(listener.properties?.frontendPort?.id)) ?? (listener.properties?.protocol === 'Https' ? 443 : 80),
    }));
    const tier = String(p.sku?.tier ?? agw.sku?.tier ?? '');
    const agwKey = key(agw.id);
    addNode(
      'appGateway',
      agwKey,
      {
        name: agw.name,
        privateIp: claim(subnetKey, privateFrontend?.properties?.privateIPAddress) ?? allocate(subnetKey),
        publicFrontend: (p.frontendIPConfigurations ?? []).some((f: any) => f.properties?.publicIPAddress?.id),
        listeners,
        backendPort: Number(p.backendHttpSettingsCollection?.[0]?.properties?.port) || 80,
        waf: tier.startsWith('WAF') || Boolean(p.firewallPolicy?.id),
      },
      subnetKey
    );
    if ((p.backendHttpSettingsCollection?.length ?? 0) > 1) notes.add('{n} application gateway(s) have several backend settings; the first port was used.');
    for (const pool of p.backendAddressPools ?? []) {
      for (const address of pool.properties?.backendAddresses ?? []) {
        if (address.fqdn) {
          notes.add('{n} application gateway backend(s) are FQDNs (for example App Service) and were left out.');
          continue;
        }
        const member = endpointByIp(address.ipAddress);
        if (member) addEdge('backend', agwKey, keyOfNode.get(member.id)!, {});
      }
    }
    for (const { nic, nodeKey } of nicNodes) {
      const inPool = (nic.properties?.ipConfigurations ?? []).some((c: any) =>
        (c.properties?.applicationGatewayBackendAddressPools ?? []).some((pool: any) => key(pool.id).startsWith(`${agwKey}/`))
      );
      if (inPool) addEdge('backend', agwKey, nodeKey, {});
    }
  }

  /* --- Route Server --- */
  for (const rs of index.of(T.hub).filter((hub) => index.isRouteServer(hub))) {
    const rsKey = key(rs.id);
    const subnetKey = [...index.hubBySubnet.entries()].find(([, hub]) => hub === rsKey)?.[0];
    if (!subnetKey || !subnetIncluded(subnetKey)) continue;
    addNode('routeServer', rsKey, { name: rs.name, branchToBranch: Boolean(rs.properties?.allowBranchToBranchTraffic) }, subnetKey);
    for (const peer of index.extras.bgpConnections[rsKey] ?? []) {
      const nva = nodes.find((n) => n.type === 'nva' && (n.data as DataByKind['nva']).privateIp === peer.properties?.peerIp);
      if (!nva) {
        notes.add('{n} Route Server BGP peer(s) are not an imported NVA and were left out.');
        continue;
      }
      const data = nva.data as DataByKind['nva'];
      data.bgpAsn = Number(peer.properties?.peerAsn) || undefined;
      data.bgpPrefixes = data.bgpPrefixes ?? [];
      edges.push({ id: `e${edges.length + 1}`, type: 'bgp', source: nodeIds.get(rsKey)!, target: nva.id, data: {} });
    }
  }
  if (nodes.some((n) => n.type === 'routeServer')) notes.add('NVA BGP advertisements live in the appliance, so add the prefixes each NVA advertises yourself.');

  /* --- Virtual WAN --- */
  const hubs = selectedHubs(index, selected);
  for (const hub of hubs) {
    const hubKey = key(hub.id);
    const wan = index.get(hub.properties?.virtualWan?.id);
    const firewall = index.of(T.firewall).find((fw) => key(fw.properties?.virtualHub?.id) === hubKey);
    const policies: any[] = (index.extras.routingIntent[hubKey] ?? []).flatMap((intent) => intent.properties?.routingPolicies ?? []);
    const destinations = new Set(policies.flatMap((policy) => policy.destinations ?? []));
    addNode('vwanHub', hubKey, {
      name: hub.name,
      addressPrefix: hub.properties?.addressPrefix ?? '',
      region: hub.location ?? '',
      secured: Boolean(firewall),
      firewallRules: firewall ? mapFirewallRules(firewall, index, notes) : [],
      privateIntent: destinations.has('PrivateTraffic'),
      internetIntent: destinations.has('Internet'),
      branchToBranch: wan?.properties?.allowBranchToBranchTraffic !== false,
    });
    if (firewall && destinations.size === 0) notes.add('{n} secured hub(s) have no routing intent; they route through the hub firewall only with custom route tables, which are not simulated.');
    for (const conn of index.extras.hubConnections[hubKey] ?? []) {
      const vnetKey = key(conn.properties?.remoteVirtualNetwork?.id);
      if (has(vnetKey)) addEdge('hubConnection', hubKey, vnetKey, {});
    }
    for (const vpnGw of index.of(T.vpnGw).filter((gw) => key(gw.properties?.virtualHub?.id) === hubKey)) {
      for (const conn of vpnGw.properties?.connections ?? []) {
        const site = index.get(conn.properties?.remoteVpnSite?.id);
        if (!site) continue;
        siteNode(site, site.properties?.addressSpace?.addressPrefixes ?? []);
        addEdge('hubSite', hubKey, key(site.id), { type: 'vpn' });
      }
    }
    for (const erGw of index.of(T.erGw).filter((gw) => key(gw.properties?.virtualHub?.id) === hubKey)) {
      for (const conn of erGw.properties?.expressRouteConnections ?? []) {
        const circuit = index.get(circuitOfPeering(conn.properties?.expressRouteCircuitPeering?.id));
        if (!circuit) continue;
        siteNode(circuit, []);
        notes.add('{n} ExpressRoute circuit(s) were imported without on-premises prefixes. Add them on the site.');
        addEdge('hubSite', hubKey, key(circuit.id), { type: 'expressroute' });
      }
    }
  }

  /* --- private DNS zones --- */
  const zoneKeys = new Set<string>();
  const links = index.of(T.zoneLink).filter((link) => has(key(link.properties?.virtualNetwork?.id)));
  for (const link of links) zoneKeys.add(parentOf(link.id, 'virtualnetworklinks'));
  const zoneGroupTargets: [string, string][] = [];
  for (const pe of index.of(T.pe)) {
    if (!has(key(pe.id))) continue;
    for (const group of index.extras.zoneGroups[key(pe.id)] ?? []) {
      for (const config of group.properties?.privateDnsZoneConfigs ?? []) {
        const zoneKey = key(config.properties?.privateDnsZoneId);
        zoneKeys.add(zoneKey);
        zoneGroupTargets.push([zoneKey, key(pe.id)]);
      }
    }
  }
  const MAX_RECORDS = 200;
  for (const zoneKey of zoneKeys) {
    const zone = index.get(zoneKey);
    if (!zone) {
      notes.add('{n} private DNS zone(s) are in subscriptions you did not import and were left out.');
      continue;
    }
    const recordSets = index.extras.dnsRecords[zoneKey];
    if (!recordSets) notes.add('{n} private DNS zone(s) could not be read, so their records are missing.');
    const records = (recordSets ?? []).flatMap((set) =>
      (set.properties?.aRecords ?? []).map((a: any, i: number) => ({ id: `${key(set.id)}-${i}`, name: set.name, ip: a.ipv4Address }))
    );
    if (records.length > MAX_RECORDS) notes.add(`{n} private DNS zone(s) have more than ${MAX_RECORDS} records; the rest were left out.`);
    const zoneLinks = links.filter((link) => parentOf(link.id, 'virtualnetworklinks') === zoneKey);
    addNode('privateDnsZone', zoneKey, {
      name: zone.name,
      zoneName: zone.name,
      records: records.slice(0, MAX_RECORDS),
      fallbackToInternet: zoneLinks.some((link) => link.properties?.resolutionPolicy === 'NxDomainRedirect'),
    });
    for (const link of zoneLinks) {
      addEdge('dnsLink', zoneKey, key(link.properties?.virtualNetwork?.id), { autoRegistration: Boolean(link.properties?.registrationEnabled) });
    }
  }
  for (const [zoneKey, peKey] of zoneGroupTargets) addEdge('zoneGroup', zoneKey, peKey, {});

  /* --- peerings --- */
  for (const vnet of vnets) {
    const vnetKey = key(vnet.id);
    for (const peering of vnet.properties?.virtualNetworkPeerings ?? []) {
      const p = peering.properties ?? {};
      const remoteKey = key(p.remoteVirtualNetwork?.id);
      if (!has(remoteKey)) {
        notes.add('{n} peering(s) lead to VNets outside the import (not selected, or in another tenant) and were left out.');
        continue;
      }
      if (vnetKey > remoteKey) continue; // handled from the other side
      const back = index
        .get(remoteKey)
        ?.properties?.virtualNetworkPeerings?.find((other: any) => key(other.properties?.remoteVirtualNetwork?.id) === vnetKey)?.properties;
      if (!back) {
        notes.add('{n} peering(s) are only configured on one side, so they are not connected and were left out.');
        continue;
      }
      if (Boolean(p.allowForwardedTraffic) !== Boolean(back.allowForwardedTraffic)) {
        notes.add('{n} peering(s) allow forwarded traffic on one side only; the simulator uses one setting, so it was turned on.');
      }
      addEdge('peering', vnetKey, remoteKey, {
        allowForwardedTraffic: Boolean(p.allowForwardedTraffic || back.allowForwardedTraffic),
        gatewayTransit: p.useRemoteGateways ? 'target' : back.useRemoteGateways ? 'source' : 'none',
      });
    }
  }

  /* --- an internet host, so outbound and inbound traces work right away --- */
  addNode('internet', 'internet', { name: 'Internet', hostIp: '203.0.113.10' });

  if (inventory.extras.failed.length) notes.add(`${inventory.extras.failed.length} child resource list(s) could not be read; the related items may be incomplete.`);

  layout(nodes, edges);
  const resourceCount = nodes.filter((n) => n.type !== 'vnet' && n.type !== 'subnet' && n.type !== 'internet').length;
  return {
    design: { version: DESIGN_VERSION, name, nodes, edges },
    notes: notes.list(),
    counts: { vnets: vnets.length, resources: resourceCount, connections: edges.length },
  };
}

/* ---------------- layout ---------------- */

const TOP_BAND: ResourceKind[] = ['internet', 'onPremises', 'vwanHub', 'loadBalancer'];

function layout(nodes: DesignNode[], edges: DesignEdge[]) {
  // Big tenants open as an overview: each VNet is a summary box until expanded.
  const collapse = nodes.length > COLLAPSE_ABOVE;
  const children = new Map<string, DesignNode[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId);
    if (list) list.push(node);
    else children.set(node.parentId, [node]);
  }

  // Subnets: resources in a grid of up to three columns.
  const subnetBox = new Map<string, Box>();
  for (const subnet of nodes.filter((n) => n.type === 'subnet')) {
    const items = children.get(subnet.id) ?? [];
    const { cols, rows } = gridSize(items.length);
    const box = { w: Math.max(SUBNET_MIN.w, 25 + cols * CELL.w), h: Math.max(SUBNET_MIN.h, 60 + rows * CELL.h) };
    items.forEach((item, i) => {
      const used = Math.min(cols, items.length - Math.floor(i / 3) * 3);
      item.position = { x: Math.round((box.w - used * CELL.w) / 2 + (i % 3) * CELL.w + 8), y: 56 + Math.floor(i / 3) * CELL.h };
    });
    subnet.width = box.w;
    subnet.height = box.h;
    subnetBox.set(subnet.id, box);
  }

  // VNets: subnets in rows of four.
  const vnetBox = new Map<string, Box>();
  for (const vnet of nodes.filter((n) => n.type === 'vnet')) {
    const subnets = (children.get(vnet.id) ?? []).filter((n) => n.type === 'subnet');
    let x = VNET_PAD.x;
    let y = VNET_PAD.top;
    let rowHeight = 0;
    let width = 300;
    subnets.forEach((subnet, i) => {
      if (i > 0 && i % SUBNETS_PER_ROW === 0) {
        x = VNET_PAD.x;
        y += rowHeight + VNET_PAD.gap;
        rowHeight = 0;
      }
      const box = subnetBox.get(subnet.id)!;
      subnet.position = { x, y };
      x += box.w + VNET_PAD.gap;
      rowHeight = Math.max(rowHeight, box.h);
      width = Math.max(width, x - VNET_PAD.gap + VNET_PAD.x);
    });
    const height = subnets.length ? y + rowHeight + VNET_PAD.bottom : 160;
    if (collapse) {
      vnet.data = { ...vnet.data, collapsed: true, expandedSize: { width, height } };
      vnet.width = COLLAPSED_SIZE.vnet.width;
      vnet.height = COLLAPSED_SIZE.vnet.height;
    } else {
      vnet.width = width;
      vnet.height = height;
    }
    vnetBox.set(vnet.id, { w: vnet.width, h: vnet.height });
  }

  // Top band: internet, sites, hubs, public load balancers.
  const top = nodes.filter((n) => !n.parentId && TOP_BAND.includes(n.type));
  top.forEach((node, i) => {
    node.position = { x: 40 + i * 180, y: 40 };
  });

  // Hubs (gateways, firewalls, Route Server, or many peerings) get their own row on
  // top; the rest form a grid shaped for a 16:9 overview, busiest first.
  const degrees = new Map<string, number>();
  for (const edge of edges) {
    degrees.set(edge.source, (degrees.get(edge.source) ?? 0) + 1);
    degrees.set(edge.target, (degrees.get(edge.target) ?? 0) + 1);
  }
  const degree = (id: string) => degrees.get(id) ?? 0;
  const vnetOf = new Map<string, string>();
  for (const node of nodes) {
    if (node.type === 'subnet' && node.parentId) vnetOf.set(node.id, node.parentId);
  }
  const hubKinds = new Set<ResourceKind>(['firewall', 'vpnGateway', 'erGateway', 'routeServer']);
  const hubVnets = new Set<string>();
  for (const node of nodes) {
    if (hubKinds.has(node.type) && node.parentId && vnetOf.has(node.parentId)) hubVnets.add(vnetOf.get(node.parentId)!);
  }
  const peerings = new Map<string, number>();
  for (const edge of edges) {
    if (edge.type !== 'peering') continue;
    peerings.set(edge.source, (peerings.get(edge.source) ?? 0) + 1);
    peerings.set(edge.target, (peerings.get(edge.target) ?? 0) + 1);
  }
  const allVnets = nodes.filter((n) => n.type === 'vnet').sort((a, b) => degree(b.id) - degree(a.id) || String(a.data.name).localeCompare(String(b.data.name)));
  const isHub = (vnet: DesignNode) => allVnets.length > 3 && (hubVnets.has(vnet.id) || (peerings.get(vnet.id) ?? 0) >= 3);
  const hubRow = allVnets.filter(isHub);
  const vnets = allVnets.filter((vnet) => !isHub(vnet));

  const area = vnets.reduce((sum, vnet) => {
    const box = vnetBox.get(vnet.id)!;
    return sum + (box.w + GAP) * (box.h + GAP);
  }, 0);
  const widest = Math.max(0, ...allVnets.map((vnet) => vnetBox.get(vnet.id)!.w));
  const rowWidth = Math.max(MIN_ROW_WIDTH, widest + GAP, Math.sqrt(area * (16 / 9)));

  let y = top.length ? 260 : 40;
  if (hubRow.length) {
    const hubWidth = hubRow.reduce((sum, vnet) => sum + vnetBox.get(vnet.id)!.w + GAP, -GAP);
    let x = 40 + Math.max(0, (rowWidth - hubWidth) / 2);
    let hubHeight = 0;
    for (const vnet of hubRow) {
      const box = vnetBox.get(vnet.id)!;
      vnet.position = { x, y };
      x += box.w + GAP;
      hubHeight = Math.max(hubHeight, box.h);
    }
    y += hubHeight + GAP * 2;
  }
  let x = 40;
  let rowHeight = 0;
  for (const vnet of vnets) {
    const box = vnetBox.get(vnet.id)!;
    if (x > 40 && x + box.w > 40 + rowWidth) {
      x = 40;
      y += rowHeight + GAP;
      rowHeight = 0;
    }
    vnet.position = { x, y };
    x += box.w + GAP;
    rowHeight = Math.max(rowHeight, box.h);
  }
  y += rowHeight + GAP;

  // Bottom band: NSGs, route tables, NAT gateways, DNS zones. Things serving the hubs (and
  // DNS zones) come first, so they sit next to the grid; spoke-only ones follow, and are
  // usually hidden while their VNet is collapsed.
  const attachedVnets = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.type !== 'association' && edge.type !== 'dnsLink') continue;
    const vnet = vnetOf.get(edge.target) ?? (hubRow.some((h) => h.id === edge.target) ? edge.target : undefined);
    if (!vnet) continue;
    const set = attachedVnets.get(edge.source) ?? new Set<string>();
    set.add(vnet);
    attachedVnets.set(edge.source, set);
  }
  const hubIds = new Set(hubRow.map((vnet) => vnet.id));
  const servesHub = (node: DesignNode) =>
    node.type === 'privateDnsZone' || [...(attachedVnets.get(node.id) ?? [])].some((vnet) => hubIds.has(vnet)) || !attachedVnets.has(node.id);
  const rest = nodes
    .filter((n) => !n.parentId && n.type !== 'vnet' && !TOP_BAND.includes(n.type))
    .sort((a, b) => Number(servesHub(b)) - Number(servesHub(a)));
  rest.forEach((node, i) => {
    node.position = { x: 40 + (i % 12) * 160, y: y + Math.floor(i / 12) * 140 };
  });
}
