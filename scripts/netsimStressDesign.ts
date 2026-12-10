/**
 * Stress-test design for the network simulator: a hub plus N landing zones,
 * built as Azure Resource Graph-shaped resources and run through the real
 * "Import from Azure" mapper, so mapping and layout are exercised too.
 *
 *   npx tsx scripts/netsimStressDesign.ts [landingZones=200] [vmsPerZone=100] [out=netsim-stress.json]
 *
 * Load the output with Import JSON in the simulator.
 *
 * Hub (10.0.0.0/16): Azure Firewall, VPN gateway to on-premises, Bastion,
 * a GatewaySubnet route table sending each landing zone through the firewall,
 * and a privatelink.blob zone linked to the hub.
 * Each landing zone (a /22 from 10.1.0.0): web/app/data/pe subnets, an NSG per
 * subnet, a route table forcing 0.0.0.0/0 to the firewall, an internal load
 * balancer over the web tier, a storage private endpoint in the DNS zone, and
 * the VMs split 30/50/20 % over web/app/data. Peered to the hub with gateway
 * transit, and using the hub firewall (DNS proxy) as DNS server.
 */
import { writeFileSync } from 'node:fs';
import type { AzResource } from '../src/lib/netsim/azure/arm';
import { emptyExtras, type Extras } from '../src/lib/netsim/azure/inventory';
import { mapInventory } from '../src/lib/netsim/azure/mapper';
import { formatIp } from '../src/lib/netsim/ip';

const zones = Number(process.argv[2] ?? 200);
const vmsPerZone = Number(process.argv[3] ?? 100);
const out = process.argv[4] ?? 'netsim-stress.json';

const SUB = '/subscriptions/00000000-0000-0000-0000-00000000c0de';
const rg = (name: string) => `${SUB}/resourceGroups/${name}/providers/Microsoft.Network`;
const HUB_RG = rg('rg-connectivity');
const resources: AzResource[] = [];
const extras: Extras = emptyExtras();

const add = (group: string, type: string, name: string, properties: object, extra: Partial<AzResource> = {}) => {
  const resource: AzResource = {
    id: `${group}/${type}/${name}`,
    name,
    type: `microsoft.network/${type.toLowerCase()}`,
    location: 'swedencentral',
    subscriptionId: SUB.split('/')[2],
    resourceGroup: group.split('/')[4],
    properties,
    ...extra,
  };
  resources.push(resource);
  return resource;
};
const subnetId = (group: string, vnet: string, subnet: string) => `${group}/virtualNetworks/${vnet}/subnets/${subnet}`;
const ip = (base: number, offset: number) => formatIp(base + offset);
const IP_10_1 = (10 << 24) + (1 << 16);

/* ---------------- hub ---------------- */

const ZONE = `${HUB_RG}/privateDnsZones/privatelink.blob.core.windows.net`;
const hubPeerings: object[] = [];
const gatewayRoutes: object[] = [];
const dnsRecords: AzResource[] = [];

add(HUB_RG, 'azureFirewalls', 'afw-hub', {
  ipConfigurations: [{ properties: { privateIPAddress: '10.0.1.4', subnet: { id: subnetId(HUB_RG, 'vnet-hub', 'AzureFirewallSubnet') } } }],
  networkRuleCollections: [
    {
      properties: {
        priority: 100,
        action: { type: 'Allow' },
        rules: [
          { name: 'lz-to-lz-https', protocols: ['TCP'], sourceAddresses: ['10.1.0.0/16', '10.2.0.0/16', '10.3.0.0/16', '10.4.0.0/16'], destinationAddresses: ['10.0.0.0/8'], destinationPorts: ['443'] },
          { name: 'onprem-to-azure', protocols: ['Any'], sourceAddresses: ['192.168.0.0/16'], destinationAddresses: ['10.0.0.0/8'], destinationPorts: ['*'] },
          { name: 'azure-to-onprem', protocols: ['Any'], sourceAddresses: ['10.0.0.0/8'], destinationAddresses: ['192.168.0.0/16'], destinationPorts: ['*'] },
          { name: 'web-out', protocols: ['TCP'], sourceAddresses: ['10.0.0.0/8'], destinationAddresses: ['*'], destinationPorts: ['80', '443'] },
        ],
      },
    },
  ],
});
add(HUB_RG, 'virtualNetworkGateways', 'vpngw-hub', {
  gatewayType: 'Vpn',
  ipConfigurations: [{ properties: { subnet: { id: subnetId(HUB_RG, 'vnet-hub', 'GatewaySubnet') } } }],
  bgpSettings: { bgpPeeringAddress: '10.0.2.4' },
});
add(HUB_RG, 'localNetworkGateways', 'lng-datacenter', { localNetworkAddressSpace: { addressPrefixes: ['192.168.0.0/16'] } });
add(HUB_RG, 'connections', 'conn-datacenter', {
  connectionType: 'IPsec',
  virtualNetworkGateway1: { id: `${HUB_RG}/virtualNetworkGateways/vpngw-hub` },
  localNetworkGateway2: { id: `${HUB_RG}/localNetworkGateways/lng-datacenter` },
});
add(HUB_RG, 'bastionHosts', 'bas-hub', { ipConfigurations: [{ properties: { subnet: { id: subnetId(HUB_RG, 'vnet-hub', 'AzureBastionSubnet') } } }] });
add(HUB_RG, 'privateDnsZones', 'privatelink.blob.core.windows.net', {}, { id: ZONE, location: 'global' });
add(`${ZONE}`, 'virtualNetworkLinks', 'link-hub', { virtualNetwork: { id: `${HUB_RG}/virtualNetworks/vnet-hub` }, registrationEnabled: false }, {
  id: `${ZONE}/virtualNetworkLinks/link-hub`,
  type: 'microsoft.network/privatednszones/virtualnetworklinks',
  location: 'global',
});

/* ---------------- landing zones ---------------- */

const tiers = [
  { name: 'snet-web', share: 0.3, ports: ['443'] },
  { name: 'snet-app', share: 0.5, ports: ['8080'] },
  { name: 'snet-data', share: 0.2, ports: ['1433'] },
];

for (let z = 0; z < zones; z++) {
  const n = String(z + 1).padStart(3, '0');
  const group = rg(`rg-lz${n}-network`);
  const vnet = `vnet-lz${n}`;
  const base = IP_10_1 + z * 1024; // a /22 per landing zone
  const space = `${ip(base, 0)}/22`;
  const subnetCidr = (i: number) => `${ip(base, i * 256)}/24`;
  const routeTable = add(group, 'routeTables', `rt-lz${n}`, {
    disableBgpRoutePropagation: true,
    routes: [{ name: 'default-to-firewall', properties: { addressPrefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIpAddress: '10.0.1.4' } }],
  });

  const subnets = [...tiers.map((t) => t.name), 'snet-pe'].map((name, i) => {
    const tier = tiers[i];
    const nsg = add(group, 'networkSecurityGroups', `nsg-lz${n}-${name.replace('snet-', '')}`, {
      securityRules: tier
        ? [
            { name: `allow-${tier.ports[0]}`, properties: { priority: 100, direction: 'Inbound', access: 'Allow', protocol: 'Tcp', sourceAddressPrefix: i === 0 ? '*' : subnetCidr(i - 1), destinationAddressPrefix: '*', destinationPortRange: tier.ports[0] } },
            { name: 'allow-bastion', properties: { priority: 200, direction: 'Inbound', access: 'Allow', protocol: 'Tcp', sourceAddressPrefix: '10.0.3.0/26', destinationAddressPrefix: '*', destinationPortRanges: ['22', '3389'] } },
            { name: 'deny-vnet-in', properties: { priority: 4000, direction: 'Inbound', access: 'Deny', protocol: '*', sourceAddressPrefix: 'VirtualNetwork', destinationAddressPrefix: '*', destinationPortRange: '*' } },
          ]
        : [],
    });
    return {
      id: subnetId(group, vnet, name),
      name,
      properties: { addressPrefix: subnetCidr(i), defaultOutboundAccess: false, networkSecurityGroup: { id: nsg.id }, routeTable: { id: routeTable.id } },
    };
  });

  add(group, 'virtualNetworks', vnet, {
    addressSpace: { addressPrefixes: [space] },
    // DNS through the hub firewall's DNS proxy, so the hub-linked privatelink zone answers.
    dhcpOptions: { dnsServers: ['10.0.1.4'] },
    subnets,
    virtualNetworkPeerings: [{ name: 'to-hub', properties: { remoteVirtualNetwork: { id: `${HUB_RG}/virtualNetworks/vnet-hub` }, allowForwardedTraffic: true, useRemoteGateways: true } }],
  });
  hubPeerings.push({ name: `to-${vnet}`, properties: { remoteVirtualNetwork: { id: `${group}/virtualNetworks/${vnet}` }, allowForwardedTraffic: true, allowGatewayTransit: true } });
  gatewayRoutes.push({ name: `lz${n}-via-firewall`, properties: { addressPrefix: space, nextHopType: 'VirtualAppliance', nextHopIpAddress: '10.0.1.4' } });

  // VMs split over the tiers; the web tier sits behind an internal load balancer.
  const lbId = `${group}/loadBalancers/lbi-lz${n}-web`;
  let placed = 0;
  tiers.forEach((tier, i) => {
    const count = i === tiers.length - 1 ? vmsPerZone - placed : Math.round(vmsPerZone * tier.share);
    placed += count;
    for (let v = 0; v < count; v++) {
      const vm = `vm-lz${n}-${tier.name.replace('snet-', '')}-${String(v + 1).padStart(3, '0')}`;
      add(group, 'networkInterfaces', `nic-${vm}`, {
        virtualMachine: { id: `${SUB}/resourceGroups/rg-lz${n}-workload/providers/Microsoft.Compute/virtualMachines/${vm}` },
        ipConfigurations: [
          {
            properties: {
              primary: true,
              privateIPAddress: ip(base, i * 256 + 4 + v),
              subnet: { id: subnets[i].id },
              ...(i === 0 ? { loadBalancerBackendAddressPools: [{ id: `${lbId}/backendAddressPools/web` }] } : {}),
            },
          },
        ],
      });
    }
  });
  add(group, 'loadBalancers', `lbi-lz${n}-web`, {
    frontendIPConfigurations: [{ properties: { privateIPAddress: ip(base, 250), subnet: { id: subnets[0].id } } }],
    loadBalancingRules: [{ name: 'https', properties: { protocol: 'Tcp', frontendPort: 443, backendPort: 443 } }],
  });

  // Storage private endpoint, registered in the hub's privatelink zone.
  const peIp = ip(base, 3 * 256 + 4);
  const pe = add(group, 'privateEndpoints', `pe-stlz${n}-blob`, {
    subnet: { id: subnets[3].id },
    privateLinkServiceConnections: [{ properties: { privateLinkServiceId: `${SUB}/resourceGroups/rg-lz${n}-data/providers/Microsoft.Storage/storageAccounts/stlz${n}`, groupIds: ['blob'] } }],
    customDnsConfigs: [{ fqdn: `stlz${n}.blob.core.windows.net`, ipAddresses: [peIp] }],
  });
  extras.zoneGroups[pe.id.toLowerCase()] = [
    { id: `${pe.id}/privateDnsZoneGroups/default`, name: 'default', type: 'x', properties: { privateDnsZoneConfigs: [{ properties: { privateDnsZoneId: ZONE } }] } },
  ];
  dnsRecords.push({ id: `${ZONE}/A/stlz${n}`, name: `stlz${n}`, type: 'x', properties: { aRecords: [{ ipv4Address: peIp }] } });
}

add(HUB_RG, 'routeTables', 'rt-gateway', { routes: gatewayRoutes });
add(HUB_RG, 'virtualNetworks', 'vnet-hub', {
  addressSpace: { addressPrefixes: ['10.0.0.0/16'] },
  subnets: [
    { id: subnetId(HUB_RG, 'vnet-hub', 'AzureFirewallSubnet'), name: 'AzureFirewallSubnet', properties: { addressPrefix: '10.0.1.0/26' } },
    { id: subnetId(HUB_RG, 'vnet-hub', 'GatewaySubnet'), name: 'GatewaySubnet', properties: { addressPrefix: '10.0.2.0/27', routeTable: { id: `${HUB_RG}/routeTables/rt-gateway` } } },
    { id: subnetId(HUB_RG, 'vnet-hub', 'AzureBastionSubnet'), name: 'AzureBastionSubnet', properties: { addressPrefix: '10.0.3.0/26' } },
  ],
  virtualNetworkPeerings: hubPeerings,
});
extras.dnsRecords[ZONE.toLowerCase()] = dnsRecords;

/* ---------------- import ---------------- */

const vnetIds = resources.filter((r) => r.type === 'microsoft.network/virtualnetworks').map((r) => r.id);
const started = performance.now();
const { design, notes, counts } = mapInventory({ resources, extras }, vnetIds, `Stress test: ${zones} landing zones × ${vmsPerZone} VMs`);
const ms = performance.now() - started;
const json = JSON.stringify(design);
writeFileSync(out, json);

const byKind = new Map<string, number>();
for (const node of design.nodes) byKind.set(node.type, (byKind.get(node.type) ?? 0) + 1);
console.log(`${resources.length} Azure resources → ${design.nodes.length} nodes, ${design.edges.length} edges in ${ms.toFixed(0)} ms`);
console.log([...byKind.entries()].map(([k, v]) => `${k} ${v}`).join(', '));
console.log(`${counts.vnets} VNets; ${(json.length / 1e6).toFixed(1)} MB → ${out}`);
if (notes.length) console.log(`notes: ${notes.join(' | ')}`);
