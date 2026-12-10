import { describe, expect, it } from 'vitest';
import { generateBicep } from './bicep';
import { EXAMPLES, getExample } from './examples';
import { decodeShareFragment, encodeShareFragment, hasShareFragment } from './share';
import type { Design } from './types';

/** Light structural checks, standing in for `bicep build`. */
function checkBicep(code: string) {
  const declared = new Set([...code.matchAll(/^(?:resource|param) ([A-Za-z_][A-Za-z0-9_]*)/gm)].map((m) => m[1]));
  const builtins = new Set(['resourceGroup', 'resourceId', 'true', 'false', 'null']);
  const errors: string[] = [];

  // Every symbol used as `x.id`, `x.properties`, `parent: x`, `dependsOn` entry or a bare param value is declared.
  const noComments = code.replace(/^\s*\/\/.*$/gm, '');
  const used = [
    ...[...code.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\.(?:id|properties)\b/g)].map((m) => m[1]),
    ...[...code.matchAll(/^\s*parent: ([A-Za-z_][A-Za-z0-9_]*)$/gm)].map((m) => m[1]),
    ...[...code.matchAll(/^\s*[A-Za-z_][A-Za-z0-9_]*: ([A-Za-z_][A-Za-z0-9_]*)$/gm)].map((m) => m[1]),
    ...[...noComments.matchAll(/(?<!\\)\$\{([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]),
  ];
  for (const name of used) if (!declared.has(name) && !builtins.has(name)) errors.push(`undeclared symbol ${name}`);

  // Duplicate declarations.
  const all = [...code.matchAll(/^(?:resource|param) ([A-Za-z_][A-Za-z0-9_]*)/gm)].map((m) => m[1]);
  for (const name of new Set(all)) if (all.filter((n) => n === name).length > 1) errors.push(`duplicate symbol ${name}`);

  // Two top-level resources of the same type with the same name collide in the resource group.
  const topLevel = [...code.matchAll(/^resource [A-Za-z0-9_]+ '([^@']+)@[^']*' = \{\n  name: '((?:[^'\\]|\\.)*)'\n(?!  parent)/gm)];
  const seen = new Set<string>();
  for (const [, type, name] of topLevel) {
    const key = `${type}/${name}`;
    if (seen.has(key)) errors.push(`duplicate Azure resource ${key}`);
    seen.add(key);
  }

  // Balanced brackets outside strings and comments.
  const stripped = code.replace(/\/\/.*$/gm, '').replace(/'(?:[^'\\]|\\.)*'/g, "''");
  let depth = 0;
  for (const ch of stripped) {
    if (ch === '{' || ch === '[') depth++;
    if (ch === '}' || ch === ']') depth--;
    if (depth < 0) break;
  }
  if (depth !== 0) errors.push('unbalanced brackets');
  if (/\bundefined\b|\bNaN\b|\[object Object\]/.test(stripped)) errors.push('serialisation leak');
  return errors;
}

describe('Bicep export', () => {
  for (const example of EXAMPLES) {
    it(`generates well-formed Bicep for ${example.id}`, () => {
      const { code } = generateBicep(example.build());
      expect(checkBicep(code)).toEqual([]);
    });
  }

  it('maps hub-and-spoke peering with gateway transit', () => {
    const { code } = generateBicep(getExample('hub-spoke-firewall')!.build());
    expect(code).toContain("'Microsoft.Network/azureFirewalls@");
    expect(code).toContain("'Microsoft.Network/virtualNetworks/virtualNetworkPeerings@");
    expect(code).toContain("nextHopType: 'VirtualAppliance'");
  });

  it('covers the newer resources', () => {
    const types = (id: string) => generateBicep(getExample(id)!.build()).code;
    expect(types('route-server')).toContain("'Microsoft.Network/virtualHubs/bgpConnections@");
    expect(types('private-endpoint-dns')).toContain("'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@");
    expect(types('private-endpoint-dns')).toContain("'Microsoft.Network/privateDnsZones/virtualNetworkLinks@");
    expect(types('virtual-wan')).toContain("'Microsoft.Network/virtualHubs/hubVirtualNetworkConnections@");
    expect(types('app-gateway')).toContain("'Microsoft.Network/applicationGateways@");
    expect(types('public-lb')).toContain("'Microsoft.Network/loadBalancers@");
  });

  it('shares one VPN site between hubs when a branch connects to both', () => {
    const design = getExample('virtual-wan')!.build();
    const site = design.edges.find((edge) => edge.type === 'hubSite')!;
    design.edges.push({ ...site, id: 'branch-to-neu', source: 'hub-neu' });
    const { code } = generateBicep(design);
    expect(checkBicep(code)).toEqual([]);
    expect(code.match(/'Microsoft\.Network\/vpnSites@/g)).toHaveLength(1);
    const connections = [...code.matchAll(/remoteVpnSite: \{\n\s*id: ([A-Za-z0-9_]+)\.id/g)].map((m) => m[1]);
    expect(connections).toHaveLength(2);
    expect(new Set(connections).size).toBe(1);
  });

  it('escapes names safely', () => {
    const design: Design = {
      version: 1,
      name: "Ender's ${net}",
      nodes: [
        { id: 'v', type: 'vnet', position: { x: 0, y: 0 }, data: { name: "vnet-o'brien", addressSpaces: ['10.0.0.0/16'], region: 'westeurope' } },
        { id: 's', type: 'subnet', parentId: 'v', position: { x: 0, y: 0 }, data: { name: 'default', cidr: '10.0.0.0/24', privateSubnet: true } },
      ],
      edges: [],
    };
    const { code } = generateBicep(design);
    expect(code).toContain("name: 'vnet-o\\'brien'");
    expect(code).toContain('defaultOutboundAccess: false');
    expect(checkBicep(code)).toEqual([]);
  });

  it('handles an empty design', () => {
    const { code } = generateBicep({ version: 1, name: 'Empty', nodes: [], edges: [] });
    expect(checkBicep(code)).toEqual([]);
  });
});

describe('share links', () => {
  it('round-trips every example', async () => {
    for (const example of EXAMPLES) {
      const design = example.build();
      const fragment = await encodeShareFragment(design);
      expect(hasShareFragment(`#${fragment}`)).toBe(true);
      const decoded = await decodeShareFragment(`#${fragment}`);
      expect(decoded?.nodes.length).toBe(design.nodes.length);
      expect(decoded?.edges).toEqual(design.edges);
      expect(fragment.length).toBeLessThan(8000);
    }
  });

  it('rejects garbage', async () => {
    expect(await decodeShareFragment('#d=not-valid')).toBeNull();
    expect(await decodeShareFragment('#j=e30')).toBeNull();
    expect(hasShareFragment('#other=1')).toBe(false);
  });
});
