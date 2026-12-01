import { describe, expect, it } from 'vitest';
import { EXAMPLES, getExample } from './examples';
import { cidrsOverlap, formatIp, nextFreeIp, parseCidr, parseIp } from './ip';
import { effectiveRoutes, lookupRoute } from './routes';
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
