import type { AzResource } from './arm';
import { emptyExtras, type Extras } from './inventory';
import { mapInventory, mergeExtras } from './mapper';

/** Test fixture: hub and spoke as Resource Graph and ARM return it. */
const SUB = '/subscriptions/00000000-0000-0000-0000-000000000001';
const RG = `${SUB}/resourceGroups/rg-net/providers/Microsoft.Network`;
export const id = (type: string, name: string) => `${RG}/${type}/${name}`;
const sub = (vnet: string, subnet: string) => `${id('virtualNetworks', vnet)}/subnets/${subnet}`;
const res = (type: string, name: string, properties: object, extra: Partial<AzResource> = {}): AzResource => ({
  id: id(type, name),
  name,
  type: `microsoft.network/${type.toLowerCase()}`,
  location: 'westeurope',
  subscriptionId: '00000000-0000-0000-0000-000000000001',
  resourceGroup: 'rg-net',
  properties,
  ...extra,
});
const subnet = (vnet: string, name: string, prefix: string, extra: object = {}) => ({
  id: sub(vnet, name),
  name,
  properties: { addressPrefix: prefix, ...extra },
});
const peering = (from: string, to: string, extra: object) => ({
  id: `${id('virtualNetworks', from)}/virtualNetworkPeerings/to-${to}`,
  name: `to-${to}`,
  properties: { remoteVirtualNetwork: { id: id('virtualNetworks', to) }, allowForwardedTraffic: true, ...extra },
});
const nic = (name: string, subnetId: string, ip: string, extra: object = {}, ipExtra: object = {}) =>
  res('networkInterfaces', name, {
    ipConfigurations: [{ name: 'ipconfig1', properties: { primary: true, privateIPAddress: ip, subnet: { id: subnetId }, ...ipExtra } }],
    ...extra,
  });

export const POLICY = id('firewallPolicies', 'afwp-hub');
export const ZONE = `${SUB}/resourceGroups/rg-dns/providers/Microsoft.Network/privateDnsZones/privatelink.blob.core.windows.net`;
export const RS = id('virtualHubs', 'rs-hub');
export const VHUB = id('virtualHubs', 'vhub-weu');
export const PE = id('privateEndpoints', 'pe-stshop');

export const resources: AzResource[] = [
  res('virtualNetworks', 'vnet-hub', {
    addressSpace: { addressPrefixes: ['10.0.0.0/16'] },
    subnets: [
      subnet('vnet-hub', 'AzureFirewallSubnet', '10.0.1.0/26'),
      subnet('vnet-hub', 'GatewaySubnet', '10.0.2.0/27', { routeTable: { id: id('routeTables', 'rt-gateway') } }),
      subnet('vnet-hub', 'RouteServerSubnet', '10.0.3.0/26'),
      subnet('vnet-hub', 'snet-nva', '10.0.4.0/24'),
    ],
    virtualNetworkPeerings: [
      peering('vnet-hub', 'vnet-spoke', { allowGatewayTransit: true }),
      peering('vnet-hub', 'vnet-other', {}),
    ],
  }),
  res('virtualNetworks', 'vnet-spoke', {
    addressSpace: { addressPrefixes: ['10.1.0.0/16'] },
    subnets: [
      subnet('vnet-spoke', 'snet-app', '10.1.1.0/24', {
        networkSecurityGroup: { id: id('networkSecurityGroups', 'nsg-app') },
        routeTable: { id: id('routeTables', 'rt-spoke') },
        defaultOutboundAccess: false,
      }),
      subnet('vnet-spoke', 'snet-pe', '10.1.2.0/24', { privateEndpointNetworkPolicies: 'Disabled' }),
    ],
    virtualNetworkPeerings: [peering('vnet-spoke', 'vnet-hub', { useRemoteGateways: true })],
  }),
  res('virtualNetworks', 'vnet-other', {
    addressSpace: { addressPrefixes: ['10.9.0.0/16'] },
    subnets: [subnet('vnet-other', 'default', '10.9.0.0/24')],
    virtualNetworkPeerings: [peering('vnet-other', 'vnet-hub', {})],
  }),
  res('virtualNetworks', 'vnet-vwan-spoke', {
    addressSpace: { addressPrefixes: ['10.20.0.0/16'] },
    subnets: [subnet('vnet-vwan-spoke', 'snet-app', '10.20.1.0/24')],
  }),
  res('networkSecurityGroups', 'nsg-app', {
    securityRules: [
      { name: 'allow-https', properties: { priority: 100, direction: 'Inbound', access: 'Allow', protocol: 'Tcp', sourceAddressPrefix: '*', destinationAddressPrefix: '*', destinationPortRange: '443' } },
      { name: 'asg-rule', properties: { priority: 110, direction: 'Inbound', access: 'Allow', protocol: '*', sourceApplicationSecurityGroups: [{ id: 'x' }], destinationAddressPrefix: '*', destinationPortRange: '*' } },
      { name: 'deny-ssh', properties: { priority: 200, direction: 'Inbound', access: 'Deny', protocol: 'Tcp', sourceAddressPrefixes: ['10.0.0.0/8', '192.168.0.0/16'], destinationAddressPrefix: '*', destinationPortRanges: ['22', '3389'] } },
    ],
  }),
  res('routeTables', 'rt-spoke', {
    disableBgpRoutePropagation: true,
    routes: [
      { name: 'default', properties: { addressPrefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIpAddress: '10.0.1.4' } },
      { name: 'tag', properties: { addressPrefix: 'Storage', nextHopType: 'Internet' } },
    ],
  }),
  res('routeTables', 'rt-gateway', {
    routes: [{ name: 'spoke', properties: { addressPrefix: '10.1.0.0/16', nextHopType: 'VirtualAppliance', nextHopIpAddress: '10.0.1.4' } }],
  }),
  res('azureFirewalls', 'afw-hub', {
    firewallPolicy: { id: POLICY },
    ipConfigurations: [{ name: 'ipconfig1', properties: { privateIPAddress: '10.0.1.4', subnet: { id: sub('vnet-hub', 'AzureFirewallSubnet') } } }],
  }),
  res('virtualNetworkGateways', 'vpngw-hub', {
    gatewayType: 'Vpn',
    ipConfigurations: [{ name: 'default', properties: { subnet: { id: sub('vnet-hub', 'GatewaySubnet') } } }],
    bgpSettings: { bgpPeeringAddress: '10.0.2.4' },
  }),
  res('localNetworkGateways', 'lng-datacenter', { localNetworkAddressSpace: { addressPrefixes: ['192.168.0.0/16'] } }),
  res('connections', 'conn-datacenter', {
    connectionType: 'IPsec',
    virtualNetworkGateway1: { id: id('virtualNetworkGateways', 'vpngw-hub') },
    localNetworkGateway2: { id: id('localNetworkGateways', 'lng-datacenter') },
  }),
  nic('nic-vm-app', sub('vnet-spoke', 'snet-app'), '10.1.1.4', { virtualMachine: { id: `${SUB}/resourceGroups/rg-app/providers/Microsoft.Compute/virtualMachines/vm-app` } }, {
    loadBalancerBackendAddressPools: [{ id: `${id('loadBalancers', 'lbi-app')}/backendAddressPools/pool` }],
  }),
  nic('nic-nva', sub('vnet-hub', 'snet-nva'), '10.0.4.4', {
    enableIPForwarding: true,
    virtualMachine: { id: `${SUB}/resourceGroups/rg-nva/providers/Microsoft.Compute/virtualMachines/nva-sdwan` },
  }),
  nic('nic-sqlmi', sub('vnet-spoke', 'snet-app'), '10.1.1.10'),
  nic('pe-stshop.nic', sub('vnet-spoke', 'snet-pe'), '10.1.2.5', { privateEndpoint: { id: PE } }),
  res('privateEndpoints', 'pe-stshop', {
    subnet: { id: sub('vnet-spoke', 'snet-pe') },
    privateLinkServiceConnections: [
      { name: 'c', properties: { privateLinkServiceId: `${SUB}/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/stshop`, groupIds: ['blob'] } },
    ],
    customDnsConfigs: [{ fqdn: 'stshop.blob.core.windows.net', ipAddresses: ['10.1.2.5'] }],
  }),
  res('privateDnsZones', 'privatelink.blob.core.windows.net', {}, { id: ZONE, location: 'global' }),
  res('privateDnsZones/virtualNetworkLinks', 'link-hub', { virtualNetwork: { id: id('virtualNetworks', 'vnet-hub') }, registrationEnabled: false }, {
    id: `${ZONE}/virtualNetworkLinks/link-hub`,
    location: 'global',
  }),
  res('loadBalancers', 'lbi-app', {
    frontendIPConfigurations: [{ name: 'fe', properties: { privateIPAddress: '10.1.1.100', subnet: { id: sub('vnet-spoke', 'snet-app') } } }],
    loadBalancingRules: [{ name: 'https', properties: { protocol: 'Tcp', frontendPort: 443, backendPort: 443 } }],
  }),
  res('virtualHubs', 'rs-hub', { allowBranchToBranchTraffic: true }),
  res('virtualWans', 'vwan', { allowBranchToBranchTraffic: true }),
  res('virtualHubs', 'vhub-weu', { virtualWan: { id: id('virtualWans', 'vwan') }, addressPrefix: '10.100.0.0/23' }),
  res('vpnSites', 'site-stockholm', { addressSpace: { addressPrefixes: ['172.16.0.0/16'] } }),
  res('vpnGateways', 'vpngw-vhub', {
    virtualHub: { id: VHUB },
    connections: [{ name: 'c', properties: { remoteVpnSite: { id: id('vpnSites', 'site-stockholm') } } }],
  }),
];

export const phase1: Partial<Extras> = {
  zoneGroups: {
    [PE.toLowerCase()]: [
      { id: `${PE}/privateDnsZoneGroups/default`, name: 'default', type: 'x', properties: { privateDnsZoneConfigs: [{ properties: { privateDnsZoneId: ZONE } }] } },
    ],
  },
  hubIpConfigs: { [RS.toLowerCase()]: [{ id: `${RS}/ipConfigurations/ipconfig1`, name: 'ipconfig1', type: 'x', properties: { subnet: { id: sub('vnet-hub', 'RouteServerSubnet') } } }] },
  bgpConnections: { [RS.toLowerCase()]: [{ id: `${RS}/bgpConnections/nva`, name: 'nva', type: 'x', properties: { peerIp: '10.0.4.4', peerAsn: 65010 } }] },
  hubConnections: {
    [VHUB.toLowerCase()]: [
      { id: `${VHUB}/hubVirtualNetworkConnections/c`, name: 'c', type: 'x', properties: { remoteVirtualNetwork: { id: id('virtualNetworks', 'vnet-vwan-spoke') } } },
    ],
  },
  routingIntent: {},
};
export const phase2: Partial<Extras> = {
  ruleCollectionGroups: {
    [POLICY.toLowerCase()]: [
      {
        id: `${POLICY}/ruleCollectionGroups/net`,
        name: 'net',
        type: 'x',
        properties: {
          priority: 200,
          ruleCollections: [
            {
              name: 'allow',
              priority: 100,
              ruleCollectionType: 'FirewallPolicyFilterRuleCollection',
              action: { type: 'Allow' },
              rules: [
                { ruleType: 'NetworkRule', name: 'spoke-to-onprem', ipProtocols: ['TCP', 'UDP'], sourceAddresses: ['10.1.0.0/16'], destinationAddresses: ['192.168.0.0/16'], destinationPorts: ['*'] },
                { ruleType: 'NetworkRule', name: 'onprem-to-spoke', ipProtocols: ['Any'], sourceAddresses: ['192.168.0.0/16'], destinationAddresses: ['10.1.0.0/16'], destinationPorts: ['*'] },
                { ruleType: 'ApplicationRule', name: 'web' },
                { ruleType: 'NetworkRule', name: 'ipgroups', ipProtocols: ['TCP'], sourceIpGroups: ['x'], destinationAddresses: ['*'], destinationPorts: ['443'] },
              ],
            },
          ],
        },
      },
    ],
  },
  dnsRecords: {
    [ZONE.toLowerCase()]: [{ id: `${ZONE}/A/stshop`, name: 'stshop', type: 'x', properties: { aRecords: [{ ipv4Address: '10.1.2.5' }] } }],
  },
};

export const VNETS = ['vnet-hub', 'vnet-spoke', 'vnet-vwan-spoke'].map((name) => id('virtualNetworks', name));

export function importFixture(extras: Extras = mergeExtras(mergeExtras(emptyExtras(), { ...emptyExtras(), ...phase1 }), { ...emptyExtras(), ...phase2 })) {
  return mapInventory({ resources, extras }, VNETS, 'Imported');
}

