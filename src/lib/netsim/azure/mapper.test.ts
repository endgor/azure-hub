import { describe, expect, it } from 'vitest';
import { buildTopology } from '../topology';
import { traceFlow } from '../trace';
import { validateDesign } from '../validate';
import type { AzResource } from './arm';
import { emptyExtras, INVENTORY_QUERY } from './inventory';
import { importFixture, phase1, PE, POLICY, resources, RS, VHUB, VNETS, ZONE } from './fixture';
import { COLLAPSE_ABOVE, listVnets, mapInventory, planExtras } from './mapper';

const nodeNamed = (design: ReturnType<typeof importFixture>['design'], name: string) => {
  const node = design.nodes.find((n) => n.data.name === name);
  if (!node) throw new Error(`no node ${name}`);
  return node;
};

describe('Azure import', () => {
  it('queries only the supported types', () => {
    expect(INVENTORY_QUERY).toContain("'microsoft.network/virtualnetworks'");
    expect(INVENTORY_QUERY).not.toContain('microsoft.compute');
  });

  it('lists VNets for the picker', () => {
    const vnets = listVnets(resources);
    expect(vnets.map((v) => v.name)).toEqual(['vnet-hub', 'vnet-other', 'vnet-spoke', 'vnet-vwan-spoke']);
    expect(vnets[0]).toMatchObject({ subnetCount: 4, peeringCount: 2, addressSpaces: ['10.0.0.0/16'] });
  });

  it('plans child-resource fetches in two rounds', () => {
    const first = planExtras(resources, VNETS);
    expect(first.privateEndpointIds).toEqual([PE]);
    expect(first.routeServerIds).toEqual([RS]);
    expect(first.vwanHubIds).toEqual([VHUB]);
    const second = planExtras(resources, VNETS, { ...emptyExtras(), ...phase1 });
    expect(second.firewallPolicyIds).toEqual([POLICY]);
    expect(second.dnsZoneIds.map((z) => z.toLowerCase())).toEqual([ZONE.toLowerCase()]);
  });

  it('maps every supported resource', () => {
    const { design } = importFixture();
    const kinds = (kind: string) => design.nodes.filter((n) => n.type === kind).length;
    expect(kinds('vnet')).toBe(3);
    expect(kinds('subnet')).toBe(7);
    expect(kinds('vm')).toBe(1);
    expect(kinds('nva')).toBe(1);
    expect(kinds('firewall')).toBe(1);
    expect(kinds('vpnGateway')).toBe(1);
    expect(kinds('onPremises')).toBe(2);
    expect(kinds('privateEndpoint')).toBe(1);
    expect(kinds('privateDnsZone')).toBe(1);
    expect(kinds('loadBalancer')).toBe(1);
    expect(kinds('routeServer')).toBe(1);
    expect(kinds('vwanHub')).toBe(1);
    expect(kinds('nsg')).toBe(1);
    expect(kinds('routeTable')).toBe(2);
    expect(kinds('internet')).toBe(1);

    const nsg = nodeNamed(design, 'nsg-app').data as { rules: { name: string; source: string; destinationPorts: string }[] };
    expect(nsg.rules.map((r) => r.name)).toEqual(['allow-https', 'deny-ssh']);
    expect(nsg.rules[1]).toMatchObject({ source: '10.0.0.0/8,192.168.0.0/16', destinationPorts: '22,3389' });

    const fw = nodeNamed(design, 'afw-hub').data as { rules: { name: string; protocol: string }[] };
    expect(fw.rules.map((r) => `${r.name}:${r.protocol}`)).toEqual(['spoke-to-onprem-tcp:TCP', 'spoke-to-onprem-udp:UDP', 'onprem-to-spoke:Any']);

    expect(nodeNamed(design, 'vpngw-hub').data).toMatchObject({ privateIp: '10.0.2.4' });
    expect(nodeNamed(design, 'lng-datacenter').data).toMatchObject({ addressPrefixes: ['192.168.0.0/16'], hostIp: '192.168.0.10' });
    expect(nodeNamed(design, 'pe-stshop').data).toMatchObject({ privateIp: '10.1.2.5', target: 'stshop (blob)', fqdn: 'stshop.blob.core.windows.net' });
    expect(nodeNamed(design, 'nva-sdwan').data).toMatchObject({ bgpAsn: 65010, ipForwarding: true });
    expect(nodeNamed(design, 'snet-app').data).toMatchObject({ privateSubnet: true });
  });

  it('connects things the way Azure does', () => {
    const { design } = importFixture();
    const edge = (type: string, a: string, b: string) =>
      design.edges.find((e) => e.type === type && e.source === nodeNamed(design, a).id && e.target === nodeNamed(design, b).id);
    expect(edge('peering', 'vnet-hub', 'vnet-spoke')?.data).toEqual({ allowForwardedTraffic: true, gatewayTransit: 'source' });
    expect(edge('vpn', 'vpngw-hub', 'lng-datacenter')).toBeDefined();
    expect(edge('association', 'nsg-app', 'snet-app')).toBeDefined();
    expect(edge('association', 'rt-spoke', 'snet-app')).toBeDefined();
    expect(edge('backend', 'lbi-app', 'vm-app')).toBeDefined();
    expect(edge('bgp', 'rs-hub', 'nva-sdwan')).toBeDefined();
    expect(edge('dnsLink', 'privatelink.blob.core.windows.net', 'vnet-hub')).toBeDefined();
    expect(edge('zoneGroup', 'privatelink.blob.core.windows.net', 'pe-stshop')).toBeDefined();
    expect(edge('hubConnection', 'vhub-weu', 'vnet-vwan-spoke')).toBeDefined();
    expect(edge('hubSite', 'vhub-weu', 'site-stockholm')?.data).toEqual({ type: 'vpn' });
  });

  it('reports what it could not model', () => {
    const { notes } = importFixture();
    const text = notes.join('\n');
    expect(text).toContain('1 NSG rule(s) use application security groups');
    expect(text).toContain('1 route(s) that target a service tag');
    expect(text).toContain('1 firewall application rule(s)');
    expect(text).toContain('1 firewall network rule(s) use IP groups');
    expect(text).toContain('1 peering(s) lead to VNets outside the import');
    expect(text).toContain('1 network interface(s) without a VM');
  });

  it('produces a design the simulator accepts and traces', () => {
    const { design } = importFixture();
    const topo = buildTopology(design);
    const errors = validateDesign(design, topo).filter((issue) => issue.severity === 'error');
    expect(errors.map((e) => e.title)).toEqual([]);

    const vm = nodeNamed(design, 'vm-app').id;
    const onprem = nodeNamed(design, 'lng-datacenter').id;
    const toOnprem = traceFlow(topo, { sourceId: vm, destinationId: onprem, protocol: 'TCP', port: 443 });
    expect(toOnprem.verdict).toBe('allowed');
    expect(toOnprem.forward.nodeIds).toContain(nodeNamed(design, 'afw-hub').id);
    const ssh = traceFlow(topo, { sourceId: onprem, destinationId: vm, protocol: 'TCP', port: 22 });
    expect(ssh.verdict).toBe('blocked');
  });

  it('lays out containers without overlap', () => {
    const { design } = importFixture();
    const vnets = design.nodes.filter((n) => n.type === 'vnet');
    for (const a of vnets) {
      for (const b of vnets) {
        if (a === b) continue;
        const apart =
          a.position.x + a.width! <= b.position.x ||
          b.position.x + b.width! <= a.position.x ||
          a.position.y + a.height! <= b.position.y ||
          b.position.y + b.height! <= a.position.y;
        expect(apart).toBe(true);
      }
    }
    for (const subnet of design.nodes.filter((n) => n.type === 'subnet')) {
      const vnet = design.nodes.find((n) => n.id === subnet.parentId)!;
      expect(subnet.position.x + subnet.width!).toBeLessThanOrEqual(vnet.width!);
      expect(subnet.position.y + subnet.height!).toBeLessThanOrEqual(vnet.height!);
    }
  });

  it('resolves through custom DNS servers', () => {
    const { design } = importFixture();
    const spoke = design.nodes.find((n) => n.data.name === 'vnet-spoke')!;
    const vm = design.nodes.find((n) => n.data.name === 'vm-app')!.id;
    const resolve = (servers?: string[]) => {
      (spoke.data as { dnsServers?: string[] }).dnsServers = servers;
      return traceFlow(buildTopology(design), { sourceId: vm, destinationId: '', destinationName: 'stshop.blob.core.windows.net', protocol: 'TCP', port: 443 });
    };
    // Azure-provided DNS: the zone is linked to the hub only, so the spoke gets the public IP.
    expect(resolve().headline).toContain("resolves to the service's public IP");
    // The hub firewall as DNS proxy resolves from the hub, where the zone is linked.
    const viaFirewall = resolve(['10.0.1.4']);
    expect(viaFirewall.verdict).toBe('allowed');
    expect(viaFirewall.forward?.hops.map((h) => h.title)).toContain('afw-hub forwards to Azure DNS (168.63.129.16) from vnet-hub');
    expect(resolve(['192.168.1.53']).headline).toContain('on-premises DNS server');
    expect(resolve(['10.9.9.9']).headline).toContain("doesn't exist");
  });

  it('reads custom DNS servers from the VNet', () => {
    const withDns = resources.map((r) =>
      r.name === 'vnet-spoke' ? { ...r, properties: { ...r.properties, dhcpOptions: { dnsServers: ['10.0.1.4'] } } } : r
    );
    const { design } = mapInventory({ resources: withDns, extras: emptyExtras() }, VNETS, 'x');
    expect(design.nodes.find((n) => n.data.name === 'vnet-spoke')!.data).toMatchObject({ dnsServers: ['10.0.1.4'] });
  });

  it('opens large imports collapsed', () => {
    const many = Array.from({ length: 80 }, (_, i) => resources.map((r) => JSON.parse(JSON.stringify(r).replaceAll('rg-net', `rg-${i}`)) as AzResource)).flat();
    const vnets = many.filter((r) => r.type === 'microsoft.network/virtualnetworks').map((r) => r.id);
    const { design } = mapInventory({ resources: many, extras: emptyExtras() }, vnets, 'big');
    expect(design.nodes.length).toBeGreaterThan(COLLAPSE_ABOVE);
    const vnetNodes = design.nodes.filter((n) => n.type === 'vnet');
    expect(vnetNodes.every((n) => (n.data as { collapsed?: boolean }).collapsed)).toBe(true);
  });
});
