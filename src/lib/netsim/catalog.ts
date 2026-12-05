import type { DataByKind, EdgeKind, ResourceKind } from './types';

export type CategoryId = 'networking' | 'compute' | 'security' | 'routing' | 'hybrid' | 'external';

export const CATEGORIES: { id: CategoryId; label: string }[] = [
  { id: 'networking', label: 'Networking' },
  { id: 'compute', label: 'Compute' },
  { id: 'security', label: 'Security' },
  { id: 'routing', label: 'Routing' },
  { id: 'hybrid', label: 'Hybrid connectivity' },
  { id: 'external', label: 'Outside Azure' },
];

export interface CatalogEntry<K extends ResourceKind = ResourceKind> {
  kind: K;
  label: string;
  category: CategoryId;
  icon: string;
  description: string;
  keywords: string[];
  /** Container kind this resource must be dropped into; undefined = canvas root. */
  parent?: 'vnet' | 'subnet';
  /** May also sit on the canvas root (e.g. a load balancer with a public frontend). */
  optionalParent?: boolean;
  /** Subnet name Azure requires for this resource, if any. */
  requiredSubnet?: string;
  /** Default name prefix. */
  namePrefix: string;
  defaults: () => Omit<DataByKind[K], 'name'>;
  size: { width: number; height: number };
}

/** Resources shown in the palette but not simulated yet. */
export interface PlannedEntry {
  label: string;
  category: CategoryId;
  icon: string;
  keywords: string[];
}

const ICON = (name: string) => `/netsim/icons/${name}.svg`;

const RESOURCE_SIZE = { width: 104, height: 92 };

export const CATALOG: { [K in ResourceKind]: CatalogEntry<K> } = {
  vnet: {
    kind: 'vnet',
    label: 'Virtual network',
    category: 'networking',
    icon: ICON('vnet'),
    description: 'Isolated network with one or more address spaces. Holds subnets.',
    keywords: ['vnet', 'virtual network', 'address space', 'hub', 'spoke'],
    namePrefix: 'vnet',
    defaults: () => ({ addressSpaces: ['10.0.0.0/16'], region: 'westeurope' }),
    size: { width: 560, height: 320 },
  },
  subnet: {
    kind: 'subnet',
    label: 'Subnet',
    category: 'networking',
    icon: ICON('subnet'),
    description: 'Range inside a VNet. NSGs, route tables and NAT gateways attach here.',
    keywords: ['subnet', 'cidr'],
    parent: 'vnet',
    namePrefix: 'snet',
    defaults: () => ({ cidr: '10.0.0.0/24', privateSubnet: true }),
    size: { width: 250, height: 170 },
  },
  vm: {
    kind: 'vm',
    label: 'Virtual machine',
    category: 'compute',
    icon: ICON('vm'),
    description: 'A workload with a NIC. Use it as a trace source or destination.',
    keywords: ['vm', 'virtual machine', 'server', 'workload', 'nic'],
    parent: 'subnet',
    namePrefix: 'vm',
    defaults: () => ({ privateIp: '', publicIp: false }),
    size: RESOURCE_SIZE,
  },
  firewall: {
    kind: 'firewall',
    label: 'Azure Firewall',
    category: 'security',
    icon: ICON('firewall'),
    description: 'Stateful firewall. Denies by default; add allow rules. Target it with a UDR.',
    keywords: ['firewall', 'azfw', 'inspection', 'security'],
    parent: 'subnet',
    requiredSubnet: 'AzureFirewallSubnet',
    namePrefix: 'afw',
    defaults: () => ({ privateIp: '', rules: [] }),
    size: RESOURCE_SIZE,
  },
  nva: {
    kind: 'nva',
    label: 'Network virtual appliance',
    category: 'routing',
    icon: ICON('nva'),
    description: 'Third-party router or firewall VM. Needs IP forwarding to pass traffic.',
    keywords: ['nva', 'appliance', 'router', 'fortigate', 'palo alto', 'checkpoint'],
    parent: 'subnet',
    namePrefix: 'nva',
    defaults: () => ({ privateIp: '', ipForwarding: true, stateful: true, publicIp: false }),
    size: RESOURCE_SIZE,
  },
  vpnGateway: {
    kind: 'vpnGateway',
    label: 'VPN gateway',
    category: 'hybrid',
    icon: ICON('vpn-gateway'),
    description: 'Site-to-site VPN into the VNet. Must live in GatewaySubnet.',
    keywords: ['vpn', 'gateway', 'vng', 's2s', 'ipsec'],
    parent: 'subnet',
    requiredSubnet: 'GatewaySubnet',
    namePrefix: 'vpngw',
    defaults: () => ({ privateIp: '' }),
    size: RESOURCE_SIZE,
  },
  erGateway: {
    kind: 'erGateway',
    label: 'ExpressRoute gateway',
    category: 'hybrid',
    icon: ICON('expressroute'),
    description: 'Private circuit into the VNet. Must live in GatewaySubnet.',
    keywords: ['expressroute', 'er', 'gateway', 'circuit'],
    parent: 'subnet',
    requiredSubnet: 'GatewaySubnet',
    namePrefix: 'ergw',
    defaults: () => ({ privateIp: '' }),
    size: RESOURCE_SIZE,
  },
  bastion: {
    kind: 'bastion',
    label: 'Bastion',
    category: 'security',
    icon: ICON('bastion'),
    description: 'Managed RDP/SSH jump host. Must live in AzureBastionSubnet.',
    keywords: ['bastion', 'jump', 'rdp', 'ssh'],
    parent: 'subnet',
    requiredSubnet: 'AzureBastionSubnet',
    namePrefix: 'bas',
    defaults: () => ({ privateIp: '' }),
    size: RESOURCE_SIZE,
  },
  privateEndpoint: {
    kind: 'privateEndpoint',
    label: 'Private endpoint',
    category: 'networking',
    icon: ICON('private-endpoint'),
    description: 'Private IP for a PaaS service such as Storage or SQL.',
    keywords: ['private endpoint', 'private link', 'pe', 'paas', 'storage', 'sql'],
    parent: 'subnet',
    namePrefix: 'pe',
    defaults: () => ({ privateIp: '', target: 'Storage account (blob)', networkPolicies: false }),
    size: RESOURCE_SIZE,
  },
  loadBalancer: {
    kind: 'loadBalancer',
    label: 'Load balancer',
    category: 'networking',
    icon: ICON('load-balancer'),
    description: 'Layer-4 load balancer. In a subnet it is internal; on the canvas it is public.',
    keywords: ['lb', 'load balancer', 'ilb', 'ha ports', 'frontend', 'backend pool', 'standard'],
    parent: 'subnet',
    optionalParent: true,
    namePrefix: 'lb',
    defaults: () => ({
      privateIp: '',
      publicFrontendIp: '20.50.10.4',
      rules: [{ id: 'rule-https', name: 'https', protocol: 'TCP', frontendPort: 443, backendPort: 443 }],
      outboundSnat: false,
    }),
    size: RESOURCE_SIZE,
  },
  appGateway: {
    kind: 'appGateway',
    label: 'Application gateway',
    category: 'networking',
    icon: ICON('application-gateway'),
    description: 'Layer-7 proxy (v2). Needs its own subnet; opens a new connection to backends.',
    keywords: ['application gateway', 'appgw', 'agw', 'waf', 'l7', 'reverse proxy', 'listener'],
    parent: 'subnet',
    namePrefix: 'agw',
    defaults: () => ({
      privateIp: '',
      publicFrontend: true,
      listeners: [{ id: 'listener-https', name: 'https', protocol: 'HTTPS', port: 443 }],
      backendPort: 443,
      waf: true,
    }),
    size: RESOURCE_SIZE,
  },
  routeServer: {
    kind: 'routeServer',
    label: 'Route Server',
    category: 'routing',
    icon: ICON('route-server'),
    description: 'Learns routes from NVAs over BGP and programs them into the VNet. Never forwards traffic.',
    keywords: ['route server', 'ars', 'bgp', 'route reflector', 'nva', 'sd-wan'],
    parent: 'subnet',
    requiredSubnet: 'RouteServerSubnet',
    namePrefix: 'rs',
    defaults: () => ({ branchToBranch: false }),
    size: RESOURCE_SIZE,
  },
  privateDnsZone: {
    kind: 'privateDnsZone',
    label: 'Private DNS zone',
    category: 'networking',
    icon: ICON('dns-zone'),
    description: 'Private names for linked VNets. Private endpoints use privatelink.* zones.',
    keywords: ['dns', 'private dns', 'zone', 'privatelink', 'name resolution', 'a record', 'autoregistration'],
    namePrefix: 'pdz',
    defaults: () => ({ zoneName: 'privatelink.blob.core.windows.net', records: [], fallbackToInternet: false }),
    size: RESOURCE_SIZE,
  },
  vwanHub: {
    kind: 'vwanHub',
    label: 'Virtual WAN hub',
    category: 'hybrid',
    icon: ICON('vwan-hub'),
    description: 'Managed hub with any-to-any routing between VNets, branches and other hubs.',
    keywords: ['vwan', 'virtual wan', 'hub', 'secured hub', 'routing intent', 'transit'],
    namePrefix: 'vhub',
    defaults: () => ({
      addressPrefix: '10.100.0.0/23',
      region: 'westeurope',
      secured: false,
      firewallRules: [],
      privateIntent: false,
      internetIntent: false,
      branchToBranch: true,
    }),
    size: RESOURCE_SIZE,
  },
  nsg: {
    kind: 'nsg',
    label: 'Network security group',
    category: 'security',
    icon: ICON('nsg'),
    description: 'Allow/deny rules. Drop on a subnet or connect it to a subnet or VM.',
    keywords: ['nsg', 'security group', 'rules', 'acl', 'allow', 'deny'],
    namePrefix: 'nsg',
    defaults: () => ({ rules: [] }),
    size: RESOURCE_SIZE,
  },
  routeTable: {
    kind: 'routeTable',
    label: 'Route table (UDR)',
    category: 'routing',
    icon: ICON('route-table'),
    description: 'User-defined routes that override system routes. Attach to subnets.',
    keywords: ['udr', 'route table', 'user defined route', 'next hop', 'force tunnel'],
    namePrefix: 'rt',
    defaults: () => ({ routes: [], propagateGatewayRoutes: true }),
    size: RESOURCE_SIZE,
  },
  natGateway: {
    kind: 'natGateway',
    label: 'NAT gateway',
    category: 'networking',
    icon: ICON('nat-gateway'),
    description: 'Outbound internet access for a subnet, with a static public IP.',
    keywords: ['nat', 'snat', 'outbound', 'egress'],
    namePrefix: 'natgw',
    defaults: () => ({}),
    size: RESOURCE_SIZE,
  },
  onPremises: {
    kind: 'onPremises',
    label: 'On-premises site',
    category: 'external',
    icon: ICON('on-premises'),
    description: 'Your datacenter or branch. Connect it to a VPN or ExpressRoute gateway.',
    keywords: ['on-premises', 'onprem', 'datacenter', 'branch', 'local network gateway', 'site'],
    namePrefix: 'onprem',
    defaults: () => ({ addressPrefixes: ['192.168.0.0/16'], hostIp: '192.168.1.10' }),
    size: RESOURCE_SIZE,
  },
  internet: {
    kind: 'internet',
    label: 'Internet',
    category: 'external',
    icon: '',
    description: 'A public host on the internet, for inbound and outbound traces.',
    keywords: ['internet', 'public', 'web', 'outbound', 'egress'],
    namePrefix: 'internet',
    defaults: () => ({ hostIp: '203.0.113.10' }),
    size: RESOURCE_SIZE,
  },
};

export const PLANNED: PlannedEntry[] = [];

export const RESOURCE_KINDS = Object.keys(CATALOG) as ResourceKind[];

export const ENDPOINT_KINDS: ResourceKind[] = [
  'vm',
  'firewall',
  'nva',
  'vpnGateway',
  'erGateway',
  'bastion',
  'privateEndpoint',
  'loadBalancer',
  'appGateway',
  'onPremises',
  'internet',
];

export const ATTACHABLE_KINDS: ResourceKind[] = ['nsg', 'routeTable', 'natGateway'];

/** Kinds that hold a private IP inside a subnet. */
export const IP_KINDS: ResourceKind[] = ['vm', 'firewall', 'nva', 'vpnGateway', 'erGateway', 'bastion', 'privateEndpoint', 'loadBalancer', 'appGateway'];

/** What each front end can have in its backend pool. */
export const BACKEND_TARGETS: Partial<Record<ResourceKind, ResourceKind[]>> = {
  loadBalancer: ['vm', 'nva'],
  appGateway: ['vm', 'nva', 'privateEndpoint'],
};

/**
 * Works out which edge (if any) connecting `sourceKind` to `targetKind` creates.
 * Returns the kind and whether the endpoints must be swapped so the edge is canonical
 * (attachable → target, gateway → site).
 */
export function inferEdge(
  sourceKind: ResourceKind,
  targetKind: ResourceKind
): { kind: EdgeKind; swap: boolean } | { error: string } {
  if (sourceKind === 'vnet' && targetKind === 'vnet') return { kind: 'peering', swap: false };

  const gw = (k: ResourceKind) => k === 'vpnGateway' || k === 'erGateway';
  if (gw(sourceKind) && targetKind === 'onPremises') {
    return { kind: sourceKind === 'vpnGateway' ? 'vpn' : 'expressroute', swap: false };
  }
  if (sourceKind === 'onPremises' && gw(targetKind)) {
    return { kind: targetKind === 'vpnGateway' ? 'vpn' : 'expressroute', swap: true };
  }

  const pair = (a: ResourceKind, b: ResourceKind) =>
    (sourceKind === a && targetKind === b) || (sourceKind === b && targetKind === a);
  const canonical = (kind: EdgeKind, first: ResourceKind) => ({ kind, swap: sourceKind !== first });
  if (pair('routeServer', 'nva')) return canonical('bgp', 'routeServer');
  if (pair('privateDnsZone', 'vnet')) return canonical('dnsLink', 'privateDnsZone');
  if (pair('privateDnsZone', 'privateEndpoint')) return canonical('zoneGroup', 'privateDnsZone');
  if (pair('vwanHub', 'vnet')) return canonical('hubConnection', 'vwanHub');
  if (pair('vwanHub', 'onPremises')) return canonical('hubSite', 'vwanHub');
  if (sourceKind === 'routeServer' || targetKind === 'routeServer') {
    return { error: 'Route Server peers over BGP with NVAs. Connect it to an NVA in its VNet or a peered VNet.' };
  }
  if (sourceKind === 'privateDnsZone' || targetKind === 'privateDnsZone') {
    return { error: 'Link a private DNS zone to a virtual network, or to a private endpoint (zone group).' };
  }
  if (sourceKind === 'vwanHub' || targetKind === 'vwanHub') {
    return { error: 'Connect a Virtual WAN hub to virtual networks or on-premises sites. Hubs reach each other automatically.' };
  }

  if (BACKEND_TARGETS[sourceKind]?.includes(targetKind)) return { kind: 'backend', swap: false };
  if (BACKEND_TARGETS[targetKind]?.includes(sourceKind)) return { kind: 'backend', swap: true };
  if (sourceKind === 'loadBalancer' || targetKind === 'loadBalancer') {
    return { error: 'A load balancer’s backend pool holds VMs or NVAs. Connect it to one to add it.' };
  }
  if (sourceKind === 'appGateway' || targetKind === 'appGateway') {
    return { error: 'An application gateway’s backend pool holds VMs, NVAs or private endpoints.' };
  }

  const attachTargets: Partial<Record<ResourceKind, ResourceKind[]>> = {
    nsg: ['subnet', 'vm', 'nva'],
    routeTable: ['subnet'],
    natGateway: ['subnet'],
  };
  if (attachTargets[sourceKind]?.includes(targetKind)) return { kind: 'association', swap: false };
  if (attachTargets[targetKind]?.includes(sourceKind)) return { kind: 'association', swap: true };

  if (ATTACHABLE_KINDS.includes(sourceKind) || ATTACHABLE_KINDS.includes(targetKind)) {
    const which = ATTACHABLE_KINDS.includes(sourceKind) ? sourceKind : targetKind;
    const allowed = attachTargets[which]?.join(' or ') ?? '';
    return { error: `${CATALOG[which].label} can only attach to a ${allowed.replace('vm', 'VM').replace('nva', 'NVA')}.` };
  }
  if (sourceKind === 'onPremises' || targetKind === 'onPremises') {
    return { error: 'Connect an on-premises site to a VPN or ExpressRoute gateway.' };
  }
  if (sourceKind === 'vnet' || targetKind === 'vnet') {
    return { error: 'Virtual networks connect to each other with peering (VNet to VNet).' };
  }
  return {
    error:
      'Traffic between resources follows routing automatically. Draw connections for peering, VPN/ExpressRoute, and NSG / route table / NAT associations.',
  };
}
