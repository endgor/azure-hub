import { describe, expect, it } from 'vitest';
import { EXAMPLES, getExample } from './examples';
import { cidrsOverlap, formatIp, nextFreeIp, parseCidr, parseIp } from './ip';
import { effectiveRoutes, lookupRoute } from './routes';
import { linkTargets } from './links';
import { evaluateNsg, portMatches } from './rules';
import { buildTopology } from './topology';
import { traceFlow } from './trace';
import { validateDesign } from './validate';

describe('ip helpers', () => {
  it('parses and normalises CIDRs', () => {
    expect(parseCidr('10.0.0.1/24')?.text).toBe('10.0.0.0/24');
    expect(parseCidr('10.0.0.0/33')).toBeNull();
    expect(parseCidr('300.0.0.0/8')).toBeNull();
    expect(parseCidr('10.1.2.3')?.prefix).toBe(32);
  });

  it('detects overlap', () => {
    expect(cidrsOverlap(parseCidr('10.0.0.0/16')!, parseCidr('10.0.5.0/24')!)).toBe(true);
    expect(cidrsOverlap(parseCidr('10.0.0.0/16')!, parseCidr('10.1.0.0/16')!)).toBe(false);
  });

  it('skips Azure reserved addresses when allocating', () => {
    const cidr = parseCidr('10.0.1.0/24')!;
    expect(formatIp(nextFreeIp(cidr, [])!)).toBe('10.0.1.4');
    expect(formatIp(nextFreeIp(cidr, [parseIp('10.0.1.4')!])!)).toBe('10.0.1.5');
    expect(nextFreeIp(parseCidr('10.0.1.0/30')!, [])).toBeNull();
  });
});

describe('rules', () => {
  it('matches port expressions', () => {
    expect(portMatches('*', 22)).toBe(true);
    expect(portMatches('80,443', 443)).toBe(true);
    expect(portMatches('1000-2000', 1500)).toBe(true);
    expect(portMatches('1000-2000', 2001)).toBe(false);
  });

  it('falls through to default rules', () => {
    const flow = { srcIp: parseIp('203.0.113.1')!, dstIp: parseIp('10.0.0.4')!, protocol: 'TCP' as const, port: 22 };
    const verdict = evaluateNsg([], 'Inbound', flow, { vnetTag: [parseCidr('10.0.0.0/16')!] });
    expect(verdict.allowed).toBe(false);
    expect(verdict.ruleName).toBe('DenyAllInBound');
  });

  it('honours priority order', () => {
    const flow = { srcIp: parseIp('10.0.1.4')!, dstIp: parseIp('10.0.2.4')!, protocol: 'TCP' as const, port: 443 };
    const rules = [
      { id: 'b', name: 'deny', priority: 200, direction: 'Inbound' as const, access: 'Deny' as const, protocol: 'Any' as const, source: '*', destination: '*', destinationPorts: '*' },
      { id: 'a', name: 'allow', priority: 100, direction: 'Inbound' as const, access: 'Allow' as const, protocol: 'TCP' as const, source: '10.0.1.0/24', destination: '*', destinationPorts: '443' },
    ];
    expect(evaluateNsg(rules, 'Inbound', flow, { vnetTag: [] }).ruleName).toBe('allow');
  });
});

describe('effective routes', () => {
  it('lets a 0.0.0.0/0 UDR override the internet route and removes private None routes', () => {
    const design = getExample('hub-spoke-firewall')!.build();
    const topo = buildTopology(design);
    const routes = effectiveRoutes(topo, topo.subnets.get('spoke1-app')!);
    const internet = routes.find((r) => r.prefix.text === '0.0.0.0/0' && r.source === 'Default');
    expect(internet?.state).toBe('Invalid');
    expect(routes.some((r) => r.nextHopType === 'None')).toBe(false);
    expect(lookupRoute(routes, parseIp('10.2.1.4')!)?.nextHopType).toBe('VirtualAppliance');
  });

  it('suppresses gateway routes when propagation is disabled', () => {
    const topo = buildTopology(getExample('hub-spoke-firewall')!.build());
    const routes = effectiveRoutes(topo, topo.subnets.get('spoke1-app')!);
    const gw = routes.filter((r) => r.source === 'VirtualNetworkGateway');
    expect(gw.length).toBeGreaterThan(0);
    expect(gw.every((r) => r.state === 'Invalid')).toBe(true);
  });

  it('drops unknown private destinations with the None route', () => {
    const topo = buildTopology(getExample('three-tier-nsg')!.build());
    const routes = effectiveRoutes(topo, topo.subnets.get('snet-web')!);
    expect(lookupRoute(routes, parseIp('10.99.0.1')!)?.nextHopType).toBe('None');
  });
});

describe('examples', () => {
  for (const example of EXAMPLES) {
    describe(example.title, () => {
      const design = example.build();
      const topo = buildTopology(design);

      it('has no validation errors', () => {
        const errors = validateDesign(design, topo).filter(
          (issue) => issue.severity === 'error' && !example.knownErrors?.some((known) => issue.title.includes(known))
        );
        expect(errors).toEqual([]);
      });

      it('references existing nodes and parents', () => {
        const ids = new Set(design.nodes.map((n) => n.id));
        for (const node of design.nodes) if (node.parentId) expect(ids.has(node.parentId)).toBe(true);
        for (const edge of design.edges) {
          expect(ids.has(edge.source)).toBe(true);
          expect(ids.has(edge.target)).toBe(true);
        }
      });

      for (const trace of example.traces) {
        it(`${trace.label} → ${trace.expect}`, () => {
          const result = traceFlow(topo, trace);
          expect(result.verdict, result.headline).toBe(trace.expect);
        });
      }
    });
  }
});

describe('trace edge cases', () => {
  it('blocks forwarded traffic over a peering without allowForwardedTraffic', () => {
    const design = getExample('hub-spoke-firewall')!.build();
    for (const edge of design.edges) {
      if (edge.type === 'peering' && edge.target === 'spoke2') (edge.data as { allowForwardedTraffic: boolean }).allowForwardedTraffic = false;
    }
    const result = traceFlow(buildTopology(design), { sourceId: 'vm1', destinationId: 'vm2', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('blocked');
    expect(result.headline).toMatch(/forwarded traffic/);
  });

  it('blocks on-premises traffic to a spoke without gateway transit', () => {
    const design = getExample('asymmetric')!.build();
    for (const edge of design.edges) if (edge.type === 'peering') (edge.data as { gatewayTransit: string }).gatewayTransit = 'none';
    const result = traceFlow(buildTopology(design), { sourceId: 'onprem', destinationId: 'vm1', protocol: 'TCP', port: 22 });
    expect(result.verdict).toBe('blocked');
  });

  it('detects asymmetry for inbound internet traffic when the subnet is force-tunnelled', () => {
    const design = getExample('three-tier-nsg')!.build();
    design.nodes.push({
      id: 'rt',
      type: 'routeTable',
      position: { x: 0, y: 0 },
      data: { name: 'rt', propagateGatewayRoutes: true, routes: [{ id: 'r', name: 'r', prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: '10.10.2.4' }] },
    });
    design.edges.push({ id: 'x', type: 'association', source: 'rt', target: 'snet-web', data: {} });
    // Turn vm-app into an NVA so the next hop exists.
    const app = design.nodes.find((n) => n.id === 'app')!;
    app.type = 'nva';
    app.data = { name: 'nva', privateIp: '10.10.2.4', ipForwarding: true, stateful: true, publicIp: true };
    const result = traceFlow(buildTopology(design), { sourceId: 'internet', destinationId: 'web', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('asymmetric');
  });
});

describe('load balancers and application gateways', () => {
  const trace = (exampleId: string, request: Parameters<typeof traceFlow>[1], mutate?: (design: ReturnType<NonNullable<ReturnType<typeof getExample>>['build']>) => void) => {
    const design = getExample(exampleId)!.build();
    mutate?.(design);
    return traceFlow(buildTopology(design), request);
  };

  it('takes a backend with a blocked health probe out of rotation and delivers to the healthy one', () => {
    const result = trace('public-lb', { sourceId: 'internet', destinationId: 'lb-web', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('allowed');
    expect(result.forward?.nodeIds.at(-1)).toBe('web1');
    expect(result.forward?.hops.some((hop) => hop.status === 'warn' && hop.title.includes('vm-web2'))).toBe(true);
  });

  it('blocks when every backend fails its probe', () => {
    const result = trace('public-lb', { sourceId: 'internet', destinationId: 'lb-web', protocol: 'TCP', port: 443 }, (design) => {
      design.edges.push({ id: 'nic1', type: 'association', source: 'nsg-web2-nic', target: 'web1', data: {} });
    });
    expect(result.verdict).toBe('blocked');
    expect(result.headline).toMatch(/no healthy backends/);
  });

  it('cannot reach an internal load balancer from the internet', () => {
    const design = getExample('ha-nva')!.build();
    const topo = buildTopology(design);
    const result = traceFlow(topo, { sourceId: 'internet', destinationId: 'ilb', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('blocked');
    expect(result.headline).toMatch(/internal/);
  });

  it('flags asymmetry when a public LB backend is force-tunnelled through a firewall', () => {
    const result = trace('public-lb', { sourceId: 'internet', destinationId: 'lb-web', protocol: 'TCP', port: 443 }, (design) => {
      design.nodes.push(
        { id: 'fw-subnet', type: 'subnet', parentId: 'vnet', position: { x: 0, y: 0 }, data: { name: 'AzureFirewallSubnet', cidr: '10.30.2.0/26', privateSubnet: true } },
        { id: 'fw', type: 'firewall', parentId: 'fw-subnet', position: { x: 0, y: 0 }, data: { name: 'afw', privateIp: '10.30.2.4', rules: [] } },
        { id: 'rt', type: 'routeTable', position: { x: 0, y: 0 }, data: { name: 'rt', propagateGatewayRoutes: true, routes: [{ id: 'r', name: 'r', prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: '10.30.2.4' }] } }
      );
      design.edges.push({ id: 'rt-web', type: 'association', source: 'rt', target: 'snet-web', data: {} });
    });
    expect(result.verdict).toBe('asymmetric');
  });

  it('fails when the backend NSG does not allow the gateway subnet', () => {
    const result = trace('app-gateway', { sourceId: 'internet', destinationId: 'agw', protocol: 'TCP', port: 443 }, (design) => {
      const nsg = design.nodes.find((n) => n.id === 'nsg-app')!;
      (nsg.data as { rules: { source: string }[] }).rules[0].source = '10.99.0.0/24';
    });
    expect(result.verdict).toBe('blocked');
    expect(result.headline).toMatch(/cannot reach any backend/);
  });

  it('proxies through the gateway and returns the reply the same way', () => {
    const result = trace('app-gateway', { sourceId: 'internet', destinationId: 'agw', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('allowed');
    expect(result.forward?.nodeIds).toEqual(['internet', 'agw', 'app1']);
    expect(result.ret?.nodeIds[0]).toBe('app1');
    expect(result.ret?.nodeIds).toContain('agw');
  });

  it('skips an NVA without IP forwarding behind an HA ports load balancer', () => {
    const result = trace('ha-nva', { sourceId: 'vm-app', destinationId: 'internet', protocol: 'TCP', port: 443 });
    expect(result.forward?.nodeIds).toContain('nva1');
    expect(result.forward?.nodeIds).not.toContain('nva2');
  });

  it('rejects HA ports on a public load balancer', () => {
    const design = getExample('public-lb')!.build();
    const lb = design.nodes.find((n) => n.id === 'lb-web')!;
    (lb.data as { rules: unknown[] }).rules.push({ id: 'ha', name: 'ha', protocol: 'All', frontendPort: 0, backendPort: 0 });
    const issues = validateDesign(design, buildTopology(design));
    expect(issues.some((i) => i.severity === 'error' && i.title.includes('HA ports'))).toBe(true);
  });
});

describe('link targets', () => {
  it('offers a route table every subnet that has no route table yet', () => {
    const design = getExample('hub-spoke-firewall')!.build();
    const targets = linkTargets(design.nodes, design.edges, 'rt-spokes').map((t) => t.id);
    // Both spokes already use it, the gateway subnet has rt-gateway; only the firewall subnet is free.
    expect(targets).toEqual(['hub-fw']);
  });

  it('hides links once a subnet has an NSG, route table and NAT gateway', () => {
    const design = getExample('three-tier-nsg')!.build();
    design.nodes.push(
      { id: 'rt', type: 'routeTable', position: { x: 0, y: 0 }, data: { name: 'rt', routes: [], propagateGatewayRoutes: true } },
      { id: 'nat', type: 'natGateway', position: { x: 0, y: 0 }, data: { name: 'nat' } }
    );
    design.edges.push(
      { id: 'a', type: 'association', source: 'rt', target: 'snet-web', data: {} },
      { id: 'b', type: 'association', source: 'nat', target: 'snet-web', data: {} }
    );
    expect(linkTargets(design.nodes, design.edges, 'snet-web')).toEqual([]);
    expect(linkTargets(design.nodes, design.edges, 'snet-app').map((t) => t.id).sort()).toEqual(['nat', 'nsg-db', 'nsg-web', 'rt']);
  });

  it('offers backends that are not already in the pool', () => {
    const design = getExample('public-lb')!.build();
    expect(linkTargets(design.nodes, design.edges, 'lb-web')).toEqual([]);
    expect(linkTargets(design.nodes, design.edges, 'web1').map((t) => t.kind)).not.toContain('backend');
  });

  it('does not offer resources that cannot be linked at all', () => {
    const design = getExample('three-tier-nsg')!.build();
    expect(linkTargets(design.nodes, design.edges, 'internet')).toEqual([]);
  });
});

describe('Route Server', () => {
  const build = () => getExample('route-server')!.build();
  const nvaData = (design: ReturnType<typeof build>) => design.nodes.find((n) => n.id === 'nva')!.data as { bgpAsn?: number; bgpPrefixes?: string[] };

  it('programs NVA routes into the hub and into spokes that use the remote Route Server', () => {
    const topo = buildTopology(build());
    const spoke1 = effectiveRoutes(topo, topo.subnets.get('spoke1-app')!).find((r) => r.prefix.text === '192.168.0.0/16' && r.bgpPeerId);
    const spoke2 = effectiveRoutes(topo, topo.subnets.get('spoke2-app')!).find((r) => r.bgpPeerId);
    expect(spoke1?.state).toBe('Active');
    expect(spoke2).toBeUndefined();
  });

  it('explains the missing route in a spoke that does not use the remote Route Server', () => {
    const result = traceFlow(buildTopology(build()), { sourceId: 'vm2', destinationId: 'branch', protocol: 'TCP', port: 443 });
    expect(result.forward?.hops.at(-1)?.detail).toMatch(/doesn't use the remote gateway or Route Server/);
  });

  it('drops routes when gateway route propagation is disabled', () => {
    const design = build();
    design.nodes.push({ id: 'rt', type: 'routeTable', position: { x: 0, y: 0 }, data: { name: 'rt', routes: [], propagateGatewayRoutes: false } });
    design.edges.push({ id: 'a', type: 'association', source: 'rt', target: 'spoke1-app', data: {} });
    const result = traceFlow(buildTopology(design), { sourceId: 'vm1', destinationId: 'branch', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('blocked');
  });

  it('ignores BGP routes inside the VNet address space', () => {
    const design = build();
    nvaData(design).bgpPrefixes = ['10.60.5.0/24'];
    const routes = effectiveRoutes(buildTopology(design), buildTopology(design).subnets.get('snet-nva')!);
    expect(routes.find((r) => r.prefix.text === '10.60.5.0/24')?.state).toBe('Invalid');
  });

  it('drops routes from an NVA with a reserved ASN and reports it', () => {
    const design = build();
    nvaData(design).bgpAsn = 65515;
    const topo = buildTopology(design);
    expect(effectiveRoutes(topo, topo.subnets.get('spoke1-app')!).some((r) => r.bgpPeerId)).toBe(false);
    expect(validateDesign(design, topo).some((i) => i.severity === 'error' && i.title.includes('reserves'))).toBe(true);
  });

  it('detects the loop when an NVA advertises a default route without a UDR on its subnet', () => {
    const design = build();
    nvaData(design).bgpPrefixes = ['0.0.0.0/0'];
    design.nodes.push({ id: 'inet', type: 'internet', position: { x: 0, y: 0 }, data: { name: 'Internet', hostIp: '203.0.113.10' } });
    const topo = buildTopology(design);
    const result = traceFlow(topo, { sourceId: 'vm1', destinationId: 'inet', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('blocked');
    expect(result.headline).toMatch(/Routing loop/);
    expect(validateDesign(design, topo).some((i) => i.title.includes('loop'))).toBe(true);
  });

  it('keeps routes from two NVAs for the same prefix as ECMP', () => {
    const design = build();
    design.nodes.push({
      id: 'nva2',
      type: 'nva',
      parentId: 'snet-nva',
      position: { x: 0, y: 0 },
      data: { name: 'nva-sdwan2', privateIp: '10.60.1.5', ipForwarding: true, stateful: false, publicIp: false, bgpAsn: 65010, bgpPrefixes: ['192.168.0.0/16'] },
    });
    design.edges.push({ id: 'bgp2', type: 'bgp', source: 'rs', target: 'nva2', data: {} });
    const topo = buildTopology(design);
    const active = effectiveRoutes(topo, topo.subnets.get('spoke1-app')!).filter((r) => r.prefix.text === '192.168.0.0/16' && r.state === 'Active');
    expect(active).toHaveLength(2);
    const result = traceFlow(topo, { sourceId: 'vm1', destinationId: 'branch', protocol: 'TCP', port: 443 });
    expect(result.forward?.hops.some((h) => h.title.startsWith('ECMP across 2 NVAs'))).toBe(true);
  });
});

describe('Private DNS', () => {
  const build = () => getExample('private-endpoint-dns')!.build();

  it('returns NXDOMAIN when a linked zone has no record', () => {
    const result = traceFlow(buildTopology(build()), { sourceId: 'vm-hub', destinationId: '', destinationName: 'other.blob.core.windows.net', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('blocked');
  });

  it('resolves for the spoke once the zone is linked to it', () => {
    const design = build();
    design.edges.push({ id: 'link', type: 'dnsLink', source: 'zone-blob', target: 'spoke', data: { autoRegistration: false } });
    const result = traceFlow(buildTopology(design), { sourceId: 'vm-spoke', destinationId: '', destinationName: 'stshop.blob.core.windows.net', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('allowed');
    expect(result.forward?.nodeIds.at(-1)).toBe('pe');
  });

  it('rejects two registration zones on one VNet', () => {
    const design = build();
    design.edges.push({ id: 'link', type: 'dnsLink', source: 'zone-blob', target: 'hub', data: { autoRegistration: true } });
    const issues = validateDesign(design, buildTopology(design));
    expect(issues.some((i) => i.severity === 'error' && i.title.includes('autoregistration'))).toBe(true);
  });

  it('explains that on-premises needs a resolver', () => {
    const design = getExample('hub-spoke-firewall')!.build();
    const result = traceFlow(buildTopology(design), { sourceId: 'onprem', destinationId: '', destinationName: 'app.corp.internal', protocol: 'TCP', port: 443 });
    expect(result.headline).toMatch(/On-premises/);
  });
});

describe('Virtual WAN', () => {
  const build = () => getExample('virtual-wan')!.build();
  const hub = (design: ReturnType<typeof build>, id: string) => design.nodes.find((n) => n.id === id)!.data as Record<string, unknown>;

  it('gives spokes RFC1918 summaries with private intent and specific prefixes without it', () => {
    const topo = buildTopology(build());
    const a = effectiveRoutes(topo, topo.subnets.get('spoke-a-app')!).filter((r) => r.nextHopType === 'VirtualHub').map((r) => r.prefix.text);
    expect(a).toEqual(expect.arrayContaining(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '0.0.0.0/0']));
    const c = effectiveRoutes(topo, topo.subnets.get('spoke-c-app')!).filter((r) => r.nextHopType === 'VirtualHub').map((r) => r.prefix.text);
    expect(c).toEqual(expect.arrayContaining(['10.10.0.0/16', '10.11.0.0/16', '192.168.0.0/16']));
    expect(c).not.toContain('0.0.0.0/0');
  });

  it('routing intent requires a secured hub', () => {
    const design = build();
    hub(design, 'hub-weu').secured = false;
    const topo = buildTopology(design);
    expect(validateDesign(design, topo).some((i) => i.severity === 'error' && i.title.includes('secured hub'))).toBe(true);
    const result = traceFlow(topo, { sourceId: 'vm-a', destinationId: 'vm-b', protocol: 'TCP', port: 22 });
    expect(result.verdict).toBe('allowed');
  });

  it('prefers a direct peering over the hub', () => {
    const design = build();
    design.edges.push({ id: 'p', type: 'peering', source: 'spoke-a', target: 'spoke-b', data: { allowForwardedTraffic: false, gatewayTransit: 'none' } });
    const result = traceFlow(buildTopology(design), { sourceId: 'vm-a', destinationId: 'vm-b', protocol: 'TCP', port: 22 });
    expect(result.verdict).toBe('allowed');
    expect(result.forward?.nodeIds).not.toContain('hub-weu');
  });

  it('a spoke without internet intent has no internet path through the hub', () => {
    const design = build();
    const topo = buildTopology(design);
    const result = traceFlow(topo, { sourceId: 'vm-c', destinationId: 'internet', protocol: 'TCP', port: 443 });
    expect(result.verdict).toBe('blocked');
  });

  it('rejects a gateway in a connected spoke', () => {
    const design = build();
    design.nodes.push(
      { id: 'gw-sn', type: 'subnet', parentId: 'spoke-c', position: { x: 0, y: 0 }, data: { name: 'GatewaySubnet', cidr: '10.12.2.0/27', privateSubnet: true } },
      { id: 'gw', type: 'vpnGateway', parentId: 'gw-sn', position: { x: 0, y: 0 }, data: { name: 'gw', privateIp: '10.12.2.4' } }
    );
    const issues = validateDesign(design, buildTopology(design));
    expect(issues.some((i) => i.severity === 'error' && i.title.includes("can't have its own"))).toBe(true);
  });

  it('blocks branch-to-branch when it is disabled', () => {
    const design = build();
    hub(design, 'hub-weu').branchToBranch = false;
    hub(design, 'hub-weu').privateIntent = false;
    design.nodes.push({ id: 'branch2', type: 'onPremises', position: { x: 0, y: 0 }, data: { name: 'Branch 2', addressPrefixes: ['172.20.0.0/16'], hostIp: '172.20.0.10' } });
    design.edges.push({ id: 's2', type: 'hubSite', source: 'hub-weu', target: 'branch2', data: { type: 'expressroute' } });
    const result = traceFlow(buildTopology(design), { sourceId: 'branch', destinationId: 'branch2', protocol: 'TCP', port: 443 });
    expect(result.headline).toMatch(/Branch-to-branch/);
  });
});
