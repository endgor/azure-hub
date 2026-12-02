import type {
  Design,
  DesignEdge,
  DesignNode,
  FirewallRule,
  HubSiteData,
  NsgRule,
  PeeringData,
  Protocol,
  ResourceKind,
} from './types';

/**
 * Bicep export. Produces one self-contained `main.bicep` for a resource group
 * deployment. The simulator models more than it needs to deploy (representative
 * hosts, internet nodes) and Azure decides some values itself (firewall and
 * gateway IPs), so anything that can't be expressed is left as a comment.
 */

const NET = '2024-05-01';
const DNS = '2024-06-01';
const COMPUTE = '2024-07-01';

/* ---------------- tiny Bicep serializer ---------------- */

class Raw {
  constructor(readonly expr: string) {}
}
const raw = (expr: string) => new Raw(expr);

type Value = string | number | boolean | Raw | Value[] | { [key: string]: Value | undefined } | undefined;

function quote(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$\{/g, '\\${').replace(/\n/g, '\\n')}'`;
}

/** `'${sym.id}/suffix'` */
const idWith = (sym: string, suffix: string) => raw(`'\${${sym}.id}${quote(suffix).slice(1, -1)}'`);
const ref = (sym: string) => ({ id: raw(`${sym}.id`) });
const subId = (type: string, name: string, child: string) => ({
  id: raw(`resourceId(${quote(`Microsoft.Network/${type}`)}, ${quote(name)}, ${quote(child)})`),
});

function ser(value: Value, indent: string): string {
  if (value instanceof Raw) return value.expr;
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const items = value.filter((item) => item !== undefined);
    if (items.length === 0) return '[]';
    return `[\n${items.map((item) => `${inner}${ser(item, inner)}`).join('\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    return `{\n${entries
      .map(([key, v]) => `${inner}${/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : quote(key)}: ${ser(v as Value, inner)}`)
      .join('\n')}\n${indent}}`;
  }
  return 'null';
}

/* ---------------- helpers ---------------- */

const BICEP_KEYWORDS = new Set([
  'resource', 'param', 'var', 'output', 'module', 'targetScope', 'existing', 'if', 'for', 'in', 'true', 'false', 'null',
  'import', 'metadata', 'type', 'func', 'with', 'as', 'using', 'extension', 'location', 'adminUsername', 'adminPassword',
  'vmSize', 'vpnSharedKey', 'az', 'sys',
]);

function protocolOf(protocol: Protocol): string {
  return { Any: '*', TCP: 'Tcp', UDP: 'Udp', ICMP: 'Icmp' }[protocol];
}

const list = (text: string) =>
  text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

/** NSG prefix fields accept one value or a list; Azure rejects a list with a single item in some tools. */
function prefixFields(single: string, plural: string, text: string): Record<string, Value> {
  const values = list(text);
  if (values.length <= 1) return { [single]: values[0] ?? '*' };
  return { [plural]: values };
}

function groupIdOf(target: string, fqdn?: string): string | undefined {
  const inParens = /\(([^)]+)\)\s*$/.exec(target)?.[1]?.trim();
  if (inParens && /^[A-Za-z]+$/.test(inParens)) return inParens;
  const label = fqdn?.split('.')[1];
  return label && /^[a-z]+$/.test(label) ? label : undefined;
}

/* ---------------- generator ---------------- */

export interface BicepResult {
  code: string;
  /** Things the user has to fill in or check before deploying. */
  notes: string[];
}

export function generateBicep(design: Design): BicepResult {
  const nodes = new Map(design.nodes.map((node) => [node.id, node]));
  // Indexes built once, so generation stays linear in the size of the design.
  const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  const nodesByType = new Map<ResourceKind, DesignNode[]>();
  for (const node of design.nodes) push(nodesByType, node.type, node);
  const edgesByType = new Map<string, DesignEdge[]>();
  for (const edge of design.edges) if (nodes.has(edge.source) && nodes.has(edge.target)) push(edgesByType, edge.type, edge);
  const byType = <K extends ResourceKind>(kind: K) => (nodesByType.get(kind) ?? []) as DesignNode<K>[];
  const edgesOf = <K extends DesignEdge['type']>(kind: K) => (edgesByType.get(kind) ?? []) as DesignEdge<K>[];

  const used = new Set(BICEP_KEYWORDS);
  const symbols = new Map<string, string>();
  const symbol = (key: string, base: string): string => {
    const existing = symbols.get(key);
    if (existing) return existing;
    const words = base.split(/[^A-Za-z0-9]+/).filter(Boolean);
    let name = words.map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1))).join('') || 'res';
    if (/^[0-9]/.test(name)) name = `r${name}`;
    let unique = name;
    for (let n = 2; used.has(unique); n++) unique = `${name}${n}`;
    used.add(unique);
    symbols.set(key, unique);
    return unique;
  };
  const sym = (node: DesignNode) => symbol(node.id, node.data.name);

  const params: string[] = [];
  const paramNames = new Set<string>();
  const addParam = (line: string, name: string, description?: string) => {
    if (paramNames.has(name)) return;
    paramNames.add(name);
    params.push(`${description ? `@description(${quote(description)})\n` : ''}${line}`);
  };
  const newParam = (base: string, decl: (name: string) => string, description?: string) => {
    const name = symbol(`param:${base}`, base);
    addParam(decl(name), name, description);
    return name;
  };

  const blocks: string[] = [];
  const notes: string[] = [];
  const resource = (name: string, type: string, body: Record<string, Value>, comments: string[] = []) => {
    blocks.push(`${comments.map((c) => `// ${c}\n`).join('')}resource ${name} '${type}' = ${ser(body, '')}`);
  };

  /* ----- structure lookups ----- */
  const vnetOf = (node: DesignNode | undefined): DesignNode<'vnet'> | undefined => {
    let current = node;
    while (current) {
      if (current.type === 'vnet') return current as DesignNode<'vnet'>;
      current = current.parentId ? nodes.get(current.parentId) : undefined;
    }
    return undefined;
  };
  const subnetOf = (node: DesignNode) => {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    return parent?.type === 'subnet' ? (parent as DesignNode<'subnet'>) : undefined;
  };
  const locationOfVnet = (vnet: DesignNode<'vnet'> | undefined): Value => (vnet?.data.region?.trim() ? vnet.data.region.trim() : raw('location'));
  const locationOf = (node: DesignNode): Value => locationOfVnet(vnetOf(node));

  const associations = edgesOf('association');
  const attachedTargets = new Map<string, DesignNode[]>();
  const attachedSources = new Map<string, DesignNode[]>();
  for (const edge of associations) {
    push(attachedTargets, edge.source, nodes.get(edge.target)!);
    push(attachedSources, edge.target, nodes.get(edge.source)!);
  }
  const attachedTo = (id: string) => attachedTargets.get(id) ?? [];
  const attachmentOf = (targetId: string, kind: ResourceKind) => (attachedSources.get(targetId) ?? []).find((node) => node.type === kind);
  /** Attachables take the region of what they attach to. */
  const locationOfAttachable = (id: string): Value => {
    const target = attachedTo(id)[0];
    return target ? locationOf(target) : raw('location');
  };

  const subnetsByVnet = new Map<string, DesignNode<'subnet'>[]>();
  const subnetIndex = new Map<string, number>();
  for (const subnet of byType('subnet')) {
    if (!subnet.parentId) continue;
    const list = subnetsByVnet.get(subnet.parentId) ?? [];
    subnetIndex.set(subnet.id, list.length);
    list.push(subnet);
    subnetsByVnet.set(subnet.parentId, list);
  }
  const subnetsOfVnet = (vnetId: string) => subnetsByVnet.get(vnetId) ?? [];
  const subnetRef = (subnet: DesignNode<'subnet'> | undefined): Value => {
    if (!subnet?.parentId) return undefined;
    const vnet = nodes.get(subnet.parentId);
    if (!vnet) return undefined;
    const index = subnetIndex.get(subnet.id)!;
    return { id: raw(`${sym(vnet)}.properties.subnets[${index}].id`) };
  };

  const publicIp = (owner: DesignNode, location: Value, nameSuffix = '') => {
    const name = symbol(`pip:${owner.id}${nameSuffix}`, `pip ${owner.data.name}${nameSuffix}`);
    resource(name, `Microsoft.Network/publicIPAddresses@${NET}`, {
      name: `pip-${owner.data.name}${nameSuffix}`,
      location,
      sku: { name: 'Standard' },
      properties: { publicIPAllocationMethod: 'Static' },
    });
    return name;
  };

  /* ----- params ----- */
  addParam("param location string = resourceGroup().location", 'location', 'Region for resources that are not inside a virtual network.');
  const hasVms = design.nodes.some((node) => node.type === 'vm' || node.type === 'nva');
  if (hasVms) {
    addParam("param vmSize string = 'Standard_B2s'", 'vmSize', 'Size for every VM and NVA in the design.');
    addParam("param adminUsername string = 'azureuser'", 'adminUsername', 'Admin user for the VMs.');
    addParam('@secure()\nparam adminPassword string', 'adminPassword', 'Admin password for the VMs.');
  }

  /* ----- NSGs, route tables, NAT gateways ----- */
  for (const node of byType('nsg')) {
    resource(sym(node), `Microsoft.Network/networkSecurityGroups@${NET}`, {
      name: node.data.name,
      location: locationOfAttachable(node.id),
      properties: {
        securityRules: [...node.data.rules]
          .sort((a, b) => a.priority - b.priority)
          .map((rule: NsgRule) => ({
            name: rule.name,
            properties: {
              priority: rule.priority,
              direction: rule.direction,
              access: rule.access,
              protocol: protocolOf(rule.protocol),
              sourcePortRange: '*',
              ...prefixFields('sourceAddressPrefix', 'sourceAddressPrefixes', rule.source),
              ...prefixFields('destinationAddressPrefix', 'destinationAddressPrefixes', rule.destination),
              ...prefixFields('destinationPortRange', 'destinationPortRanges', rule.destinationPorts),
            },
          })),
      },
    });
  }

  for (const node of byType('routeTable')) {
    resource(sym(node), `Microsoft.Network/routeTables@${NET}`, {
      name: node.data.name,
      location: locationOfAttachable(node.id),
      properties: {
        disableBgpRoutePropagation: !node.data.propagateGatewayRoutes,
        routes: node.data.routes.map((route) => ({
          name: route.name,
          properties: {
            addressPrefix: route.prefix,
            nextHopType: route.nextHopType,
            nextHopIpAddress: route.nextHopType === 'VirtualAppliance' ? route.nextHopIp : undefined,
          },
        })),
      },
    });
  }

  for (const node of byType('natGateway')) {
    const location = locationOfAttachable(node.id);
    const pip = publicIp(node, location);
    resource(sym(node), `Microsoft.Network/natGateways@${NET}`, {
      name: node.data.name,
      location,
      sku: { name: 'Standard' },
      properties: { publicIpAddresses: [ref(pip)] },
    });
  }

  /* ----- virtual networks ----- */
  const privateEndpoints = byType('privateEndpoint');
  for (const vnet of byType('vnet')) {
    resource(sym(vnet), `Microsoft.Network/virtualNetworks@${NET}`, {
      name: vnet.data.name,
      location: locationOfVnet(vnet),
      properties: {
        addressSpace: { addressPrefixes: vnet.data.addressSpaces },
        dhcpOptions: vnet.data.dnsServers?.length ? { dnsServers: vnet.data.dnsServers } : undefined,
        subnets: subnetsOfVnet(vnet.id).map((subnet) => {
          const nsg = attachmentOf(subnet.id, 'nsg');
          const routeTable = attachmentOf(subnet.id, 'routeTable');
          const nat = attachmentOf(subnet.id, 'natGateway');
          const peWithPolicies = privateEndpoints.some((pe) => pe.parentId === subnet.id && pe.data.networkPolicies);
          return {
            name: subnet.data.name,
            properties: {
              addressPrefix: subnet.data.cidr,
              defaultOutboundAccess: subnet.data.privateSubnet ? false : undefined,
              networkSecurityGroup: nsg ? ref(sym(nsg)) : undefined,
              routeTable: routeTable ? ref(sym(routeTable)) : undefined,
              natGateway: nat ? ref(sym(nat)) : undefined,
              privateEndpointNetworkPolicies: peWithPolicies ? 'Enabled' : undefined,
            },
          };
        }),
      },
    });
  }

  /* ----- load balancers (before NICs, which join their pools) ----- */
  const backendEdges = edgesOf('backend');
  const lbPoolOf = new Map<string, string[]>();
  for (const lb of byType('loadBalancer')) {
    const internal = Boolean(lb.parentId);
    const members = backendEdges.filter((edge) => edge.source === lb.id).map((edge) => nodes.get(edge.target)!);
    const location = internal ? locationOf(lb) : members[0] ? locationOf(members[0]) : raw('location');
    const lbName = lb.data.name;
    const pip = internal ? undefined : publicIp(lb, location);
    const frontend = subId('loadBalancers/frontendIPConfigurations', lbName, 'frontend');
    const pool = subId('loadBalancers/backendAddressPools', lbName, 'backend');
    const probePorts = [...new Set(lb.data.rules.map((rule) => (rule.protocol === 'All' ? 0 : rule.backendPort)))];
    const probeName = (port: number) => (port === 0 ? 'probe-ha' : `probe-${port}`);
    const comments: string[] = [];
    if (!internal) comments.push(`Public frontend: Azure assigns the IP (the design uses ${lb.data.publicFrontendIp}).`);
    if (probePorts.includes(0)) comments.push('HA ports rule: the probe checks TCP 22 on the backends. Change it to a port your appliances answer on.');
    resource(
      sym(lb),
      `Microsoft.Network/loadBalancers@${NET}`,
      {
        name: lbName,
        location,
        sku: { name: 'Standard' },
        properties: {
          frontendIPConfigurations: [
            {
              name: 'frontend',
              properties: internal
                ? { subnet: subnetRef(subnetOf(lb)), privateIPAllocationMethod: 'Static', privateIPAddress: lb.data.privateIp }
                : { publicIPAddress: ref(pip!) },
            },
          ],
          backendAddressPools: [{ name: 'backend' }],
          probes: probePorts.map((port) => ({
            name: probeName(port),
            properties: { protocol: 'Tcp', port: port === 0 ? 22 : port, intervalInSeconds: 5, numberOfProbes: 1 },
          })),
          loadBalancingRules: lb.data.rules.map((rule) => ({
            name: rule.name,
            properties: {
              protocol: rule.protocol,
              frontendPort: rule.protocol === 'All' ? 0 : rule.frontendPort,
              backendPort: rule.protocol === 'All' ? 0 : rule.backendPort,
              frontendIPConfiguration: frontend,
              backendAddressPool: pool,
              probe: subId('loadBalancers/probes', lbName, probeName(rule.protocol === 'All' ? 0 : rule.backendPort)),
              disableOutboundSnat: !internal && lb.data.outboundSnat ? true : undefined,
            },
          })),
          outboundRules:
            !internal && lb.data.outboundSnat
              ? [{ name: 'outbound', properties: { protocol: 'All', frontendIPConfigurations: [frontend], backendAddressPool: pool } }]
              : undefined,
        },
      },
      comments
    );
    for (const member of members) {
      if (member.type !== 'vm' && member.type !== 'nva') continue;
      lbPoolOf.set(member.id, [...(lbPoolOf.get(member.id) ?? []), sym(lb)]);
    }
  }

  /* ----- VMs and NVAs ----- */
  for (const node of [...byType('vm'), ...byType('nva')]) {
    const subnet = subnetOf(node);
    if (!subnet) {
      notes.push(`${node.data.name} is not in a subnet and was skipped.`);
      continue;
    }
    const location = locationOf(node);
    const nva = node.type === 'nva' ? (node as DesignNode<'nva'>) : undefined;
    const pip = node.data.publicIp ? publicIp(node, location) : undefined;
    const nicNsg = attachmentOf(node.id, 'nsg');
    const nic = symbol(`nic:${node.id}`, `nic ${node.data.name}`);
    resource(nic, `Microsoft.Network/networkInterfaces@${NET}`, {
      name: `nic-${node.data.name}`,
      location,
      properties: {
        enableIPForwarding: nva?.data.ipForwarding ? true : undefined,
        networkSecurityGroup: nicNsg ? ref(sym(nicNsg)) : undefined,
        ipConfigurations: [
          {
            name: 'ipconfig1',
            properties: {
              subnet: subnetRef(subnet),
              privateIPAllocationMethod: 'Static',
              privateIPAddress: node.data.privateIp,
              publicIPAddress: pip ? ref(pip) : undefined,
              loadBalancerBackendAddressPools: lbPoolOf.get(node.id)?.map((lb) => ({ id: idWith(lb, '/backendAddressPools/backend') })),
            },
          },
        ],
      },
    });
    const comments: string[] = [];
    if (nva) {
      comments.push('NVA: deployed as a plain Ubuntu VM. Swap the image for your appliance and turn on forwarding in its OS.');
      if (nva.data.bgpAsn) comments.push(`BGP on the appliance: ASN ${nva.data.bgpAsn}, advertise ${(nva.data.bgpPrefixes ?? []).join(', ') || 'nothing yet'}.`);
    }
    resource(
      sym(node),
      `Microsoft.Compute/virtualMachines@${COMPUTE}`,
      {
        name: node.data.name,
        location,
        properties: {
          hardwareProfile: { vmSize: raw('vmSize') },
          osProfile: {
            computerName: node.data.name.replace(/[^A-Za-z0-9-]/g, '-').slice(0, 63),
            adminUsername: raw('adminUsername'),
            adminPassword: raw('adminPassword'),
          },
          storageProfile: {
            imageReference: { publisher: 'Canonical', offer: 'ubuntu-24_04-lts', sku: 'server', version: 'latest' },
            osDisk: { createOption: 'FromImage', managedDisk: { storageAccountType: 'StandardSSD_LRS' } },
          },
          networkProfile: { networkInterfaces: [ref(nic)] },
        },
      },
      comments
    );
  }

  /* ----- Azure Firewall (in a VNet) ----- */
  const firewallPolicy = (owner: DesignNode, location: Value, rules: FirewallRule[]) => {
    const policy = symbol(`afwp:${owner.id}`, `afwp ${owner.data.name}`);
    resource(policy, `Microsoft.Network/firewallPolicies@${NET}`, {
      name: `afwp-${owner.data.name}`,
      location,
      properties: { sku: { tier: 'Standard' } },
    });
    if (rules.length > 0) {
      const taken = new Set<number>();
      const collections = [...rules]
        .sort((a, b) => a.priority - b.priority)
        .map((rule) => {
          let priority = Math.min(65000, Math.max(100, rule.priority));
          while (taken.has(priority)) priority++;
          taken.add(priority);
          return {
            ruleCollectionType: 'FirewallPolicyFilterRuleCollection',
            name: `rc-${rule.name}`,
            priority,
            action: { type: rule.action },
            rules: [
              {
                ruleType: 'NetworkRule',
                name: rule.name,
                ipProtocols: rule.protocol === 'Any' ? ['Any'] : [rule.protocol],
                sourceAddresses: list(rule.source),
                destinationAddresses: list(rule.destination),
                destinationPorts: list(rule.destinationPorts),
              },
            ],
          };
        });
      resource(symbol(`afwprcg:${owner.id}`, `afwp ${owner.data.name} rules`), `Microsoft.Network/firewallPolicies/ruleCollectionGroups@${NET}`, {
        parent: raw(policy),
        name: 'network-rules',
        properties: { priority: 200, ruleCollections: collections },
      });
    }
    return policy;
  };

  for (const fw of byType('firewall')) {
    const subnet = subnetOf(fw);
    const location = locationOf(fw);
    const policy = firewallPolicy(fw, location, fw.data.rules);
    const pip = publicIp(fw, location);
    resource(
      sym(fw),
      `Microsoft.Network/azureFirewalls@${NET}`,
      {
        name: fw.data.name,
        location,
        properties: {
          sku: { name: 'AZFW_VNet', tier: 'Standard' },
          firewallPolicy: ref(policy),
          ipConfigurations: [{ name: 'ipconfig1', properties: { subnet: subnetRef(subnet), publicIPAddress: ref(pip) } }],
        },
      },
      [`Azure assigns the private IP (first free address in AzureFirewallSubnet). The design uses ${fw.data.privateIp}.`]
    );
  }

  /* ----- VPN / ExpressRoute gateways and their connections ----- */
  for (const gw of [...byType('vpnGateway'), ...byType('erGateway')]) {
    const location = locationOf(gw);
    const pip = publicIp(gw, location);
    const vpn = gw.type === 'vpnGateway';
    resource(
      sym(gw),
      `Microsoft.Network/virtualNetworkGateways@${NET}`,
      {
        name: gw.data.name,
        location,
        properties: {
          gatewayType: vpn ? 'Vpn' : 'ExpressRoute',
          vpnType: vpn ? 'RouteBased' : undefined,
          sku: vpn ? { name: 'VpnGw1AZ', tier: 'VpnGw1AZ' } : { name: 'ErGw1AZ', tier: 'ErGw1AZ' },
          ipConfigurations: [
            {
              name: 'default',
              properties: { subnet: subnetRef(subnetOf(gw)), publicIPAddress: ref(pip), privateIPAllocationMethod: 'Dynamic' },
            },
          ],
        },
      },
      ['Gateways take 30-45 minutes to deploy.']
    );
  }

  const localGateways = new Map<string, string>();
  for (const edge of [...edgesOf('vpn'), ...edgesOf('expressroute')]) {
    const gw = nodes.get(edge.source)!;
    const site = nodes.get(edge.target)! as DesignNode<'onPremises'>;
    const location = locationOf(gw);
    if (!edge.data.enabled) {
      blocks.push(`// The ${edge.type === 'vpn' ? 'VPN' : 'ExpressRoute'} connection from ${gw.data.name} to ${site.data.name} is disabled in the design and was skipped.`);
      continue;
    }
    const connection = symbol(`conn:${edge.id}`, `conn ${gw.data.name} ${site.data.name}`);
    if (edge.type === 'vpn') {
      addParam('@secure()\nparam vpnSharedKey string', 'vpnSharedKey', 'Pre-shared key for the site-to-site VPN connections.');
      let lng = localGateways.get(site.id);
      if (!lng) {
        lng = symbol(`lng:${site.id}`, `lng ${site.data.name}`);
        const ipParam = newParam(`${site.data.name} public ip`, (name) => `param ${name} string`, `Public IP of the VPN device at ${site.data.name}.`);
        resource(lng, `Microsoft.Network/localNetworkGateways@${NET}`, {
          name: `lng-${site.data.name}`,
          location,
          properties: { gatewayIpAddress: raw(ipParam), localNetworkAddressSpace: { addressPrefixes: site.data.addressPrefixes } },
        });
        localGateways.set(site.id, lng);
      }
      resource(connection, `Microsoft.Network/connections@${NET}`, {
        name: `conn-${gw.data.name}-${site.data.name}`,
        location,
        properties: {
          connectionType: 'IPsec',
          connectionProtocol: 'IKEv2',
          virtualNetworkGateway1: { id: raw(`${sym(gw)}.id`), properties: {} },
          localNetworkGateway2: { id: raw(`${lng}.id`), properties: {} },
          sharedKey: raw('vpnSharedKey'),
        },
      });
    } else {
      const circuit = newParam(`${site.data.name} circuit id`, (name) => `param ${name} string`, `Resource ID of the ExpressRoute circuit to ${site.data.name}.`);
      resource(connection, `Microsoft.Network/connections@${NET}`, {
        name: `conn-${gw.data.name}-${site.data.name}`,
        location,
        properties: {
          connectionType: 'ExpressRoute',
          virtualNetworkGateway1: { id: raw(`${sym(gw)}.id`), properties: {} },
          peer: { id: raw(circuit) },
        },
      });
    }
  }

  /* ----- Bastion ----- */
  for (const bastion of byType('bastion')) {
    const location = locationOf(bastion);
    const pip = publicIp(bastion, location);
    resource(sym(bastion), `Microsoft.Network/bastionHosts@${NET}`, {
      name: bastion.data.name,
      location,
      sku: { name: 'Standard' },
      properties: { ipConfigurations: [{ name: 'ipconfig1', properties: { subnet: subnetRef(subnetOf(bastion)), publicIPAddress: ref(pip) } }] },
    });
  }

  /* ----- Private DNS zones ----- */
  const zones = byType('privateDnsZone');
  for (const zone of zones) {
    const zoneSym = sym(zone);
    resource(zoneSym, `Microsoft.Network/privateDnsZones@${DNS}`, { name: zone.data.zoneName.trim().replace(/\.$/, ''), location: 'global' });
    const records = new Map<string, string[]>();
    for (const record of zone.data.records) {
      const name = record.name.trim() || '@';
      records.set(name, [...(records.get(name) ?? []), record.ip.trim()]);
    }
    for (const [name, ips] of records) {
      resource(symbol(`a:${zone.id}:${name}`, `${zone.data.name} ${name === '@' ? 'apex' : name}`), `Microsoft.Network/privateDnsZones/A@${DNS}`, {
        parent: raw(zoneSym),
        name,
        properties: { ttl: 3600, aRecords: ips.map((ip) => ({ ipv4Address: ip })) },
      });
    }
    for (const edge of edgesOf('dnsLink').filter((e) => e.source === zone.id)) {
      const vnet = nodes.get(edge.target)!;
      resource(symbol(`link:${edge.id}`, `${zone.data.name} link ${vnet.data.name}`), `Microsoft.Network/privateDnsZones/virtualNetworkLinks@${DNS}`, {
        parent: raw(zoneSym),
        name: `link-${vnet.data.name}`,
        location: 'global',
        properties: {
          virtualNetwork: ref(sym(vnet)),
          registrationEnabled: edge.data.autoRegistration,
          resolutionPolicy: zone.data.fallbackToInternet ? 'NxDomainRedirect' : undefined,
        },
      });
    }
  }

  /* ----- Private endpoints ----- */
  const zoneGroups = edgesOf('zoneGroup');
  for (const pe of privateEndpoints) {
    const groupId = groupIdOf(pe.data.target, pe.data.fqdn);
    const target = newParam(`${pe.data.name} resource id`, (name) => `param ${name} string`, `Resource ID of ${pe.data.target || 'the resource'} behind ${pe.data.name}.`);
    const groupParam = groupId ? undefined : newParam(`${pe.data.name} group id`, (name) => `param ${name} string`, `Sub-resource for ${pe.data.name}, e.g. blob or sqlServer.`);
    resource(
      sym(pe),
      `Microsoft.Network/privateEndpoints@${NET}`,
      {
        name: pe.data.name,
        location: locationOf(pe),
        properties: {
          subnet: subnetRef(subnetOf(pe)),
          privateLinkServiceConnections: [
            {
              name: pe.data.name,
              properties: { privateLinkServiceId: raw(target), groupIds: [groupId ?? raw(groupParam!)] },
            },
          ],
        },
      },
      [`Azure assigns the private IP. The design uses ${pe.data.privateIp}.`]
    );
    const linked = zoneGroups.filter((edge) => edge.target === pe.id).map((edge) => nodes.get(edge.source)! as DesignNode<'privateDnsZone'>);
    if (linked.length > 0) {
      resource(symbol(`zg:${pe.id}`, `${pe.data.name} zone group`), `Microsoft.Network/privateEndpoints/privateDnsZoneGroups@${NET}`, {
        parent: raw(sym(pe)),
        name: 'default',
        properties: {
          privateDnsZoneConfigs: linked.map((zone) => ({
            name: zone.data.zoneName.replace(/\./g, '-'),
            properties: { privateDnsZoneId: raw(`${sym(zone)}.id`) },
          })),
        },
      });
    }
  }

  /* ----- Application gateways ----- */
  for (const agw of byType('appGateway')) {
    const location = locationOf(agw);
    const name = agw.data.name;
    const pip = agw.data.publicFrontend ? publicIp(agw, location) : undefined;
    const members = backendEdges.filter((edge) => edge.source === agw.id).map((edge) => nodes.get(edge.target)!);
    const ports = [...new Set(agw.data.listeners.map((l) => l.port))];
    const https = agw.data.listeners.some((l) => l.protocol === 'HTTPS');
    let wafPolicy: string | undefined;
    if (agw.data.waf) {
      wafPolicy = symbol(`waf:${agw.id}`, `waf ${name}`);
      resource(wafPolicy, `Microsoft.Network/ApplicationGatewayWebApplicationFirewallPolicies@${NET}`, {
        name: `waf-${name}`,
        location,
        properties: {
          policySettings: { state: 'Enabled', mode: 'Prevention' },
          managedRules: { managedRuleSets: [{ ruleSetType: 'Microsoft_DefaultRuleSet', ruleSetVersion: '2.1' }] },
        },
      });
    }
    let certData: string | undefined;
    let certPassword: string | undefined;
    if (https) {
      certData = newParam(`${name} cert data`, (n) => `@secure()\nparam ${n} string`, `Base64 PFX certificate for the HTTPS listeners on ${name}.`);
      certPassword = newParam(`${name} cert password`, (n) => `@secure()\nparam ${n} string`, `Password of the PFX certificate for ${name}.`);
    }
    const frontendName = agw.data.publicFrontend ? 'public' : 'private';
    const sku = agw.data.waf ? 'WAF_v2' : 'Standard_v2';
    const comments = [`Backend pool uses the members' private IPs: ${members.map((m) => m.data.name).join(', ') || 'none yet'}.`];
    if (!agw.data.publicFrontend) comments.push('Private-only frontend needs the private Application Gateway deployment (EnableApplicationGatewayNetworkIsolation).');
    resource(
      sym(agw),
      `Microsoft.Network/applicationGateways@${NET}`,
      {
        name,
        location,
        properties: {
          sku: { name: sku, tier: sku, capacity: 1 },
          firewallPolicy: wafPolicy ? ref(wafPolicy) : undefined,
          gatewayIPConfigurations: [{ name: 'gateway', properties: { subnet: subnetRef(subnetOf(agw)) } }],
          frontendIPConfigurations: [
            pip ? { name: 'public', properties: { publicIPAddress: ref(pip) } } : undefined,
            {
              name: 'private',
              properties: { subnet: subnetRef(subnetOf(agw)), privateIPAllocationMethod: 'Static', privateIPAddress: agw.data.privateIp },
            },
          ],
          frontendPorts: ports.map((port) => ({ name: `port-${port}`, properties: { port } })),
          sslCertificates: https ? [{ name: 'cert', properties: { data: raw(certData!), password: raw(certPassword!) } }] : undefined,
          backendAddressPools: [
            {
              name: 'backend',
              properties: {
                backendAddresses: members
                  .map((member) => (member.data as { privateIp?: string }).privateIp)
                  .filter((ip): ip is string => Boolean(ip))
                  .map((ipAddress) => ({ ipAddress })),
              },
            },
          ],
          backendHttpSettingsCollection: [
            {
              name: 'backend',
              properties: {
                port: agw.data.backendPort,
                protocol: agw.data.backendPort === 443 ? 'Https' : 'Http',
                cookieBasedAffinity: 'Disabled',
                requestTimeout: 30,
              },
            },
          ],
          httpListeners: agw.data.listeners.map((listener) => ({
            name: listener.name,
            properties: {
              frontendIPConfiguration: subId('applicationGateways/frontendIPConfigurations', name, frontendName),
              frontendPort: subId('applicationGateways/frontendPorts', name, `port-${listener.port}`),
              protocol: listener.protocol === 'HTTPS' ? 'Https' : 'Http',
              sslCertificate: listener.protocol === 'HTTPS' ? subId('applicationGateways/sslCertificates', name, 'cert') : undefined,
            },
          })),
          requestRoutingRules: agw.data.listeners.map((listener, index) => ({
            name: `rule-${listener.name}`,
            properties: {
              ruleType: 'Basic',
              priority: 100 + index * 10,
              httpListener: subId('applicationGateways/httpListeners', name, listener.name),
              backendAddressPool: subId('applicationGateways/backendAddressPools', name, 'backend'),
              backendHttpSettings: subId('applicationGateways/backendHttpSettingsCollection', name, 'backend'),
            },
          })),
        },
      },
      comments
    );
  }

  /* ----- Route Server ----- */
  const bgpEdges = edgesOf('bgp');
  for (const rs of byType('routeServer')) {
    const location = locationOf(rs);
    const pip = publicIp(rs, location);
    const rsSym = sym(rs);
    resource(rsSym, `Microsoft.Network/virtualHubs@${NET}`, {
      name: rs.data.name,
      location,
      properties: { sku: 'Standard', allowBranchToBranchTraffic: rs.data.branchToBranch },
    });
    const ipConfig = symbol(`rsip:${rs.id}`, `${rs.data.name} ip config`);
    resource(ipConfig, `Microsoft.Network/virtualHubs/ipConfigurations@${NET}`, {
      parent: raw(rsSym),
      name: 'ipconfig1',
      properties: { subnet: subnetRef(subnetOf(rs)), publicIPAddress: ref(pip) },
    });
    let previous = ipConfig;
    for (const edge of bgpEdges.filter((e) => e.source === rs.id)) {
      const nva = nodes.get(edge.target)! as DesignNode<'nva'>;
      if (!nva.data.bgpAsn) {
        blocks.push(`// ${nva.data.name} has no BGP ASN in the design, so its peering with ${rs.data.name} was skipped.`);
        continue;
      }
      const conn = symbol(`bgp:${edge.id}`, `${rs.data.name} peer ${nva.data.name}`);
      resource(conn, `Microsoft.Network/virtualHubs/bgpConnections@${NET}`, {
        parent: raw(rsSym),
        name: nva.data.name,
        properties: { peerIp: nva.data.privateIp, peerAsn: nva.data.bgpAsn },
        // Route Server accepts one change at a time.
        dependsOn: [raw(previous)],
      });
      previous = conn;
    }
  }

  /* ----- Virtual WAN ----- */
  const hubs = byType('vwanHub');
  if (hubs.length > 0) {
    const wan = symbol('vwan', `vwan ${design.name}`);
    resource(
      wan,
      `Microsoft.Network/virtualWans@${NET}`,
      {
        name: `vwan-${design.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'network'}`,
        location: hubs[0].data.region || raw('location'),
        properties: { type: 'Standard', allowBranchToBranchTraffic: hubs.some((hub) => hub.data.branchToBranch) },
      },
      ['Branch-to-branch is a Virtual WAN setting: on if any hub in the design has it on.']
    );
    const hubSites = edgesOf('hubSite');
    const emittedSites = new Set<string>();
    for (const hub of hubs) {
      const hubSym = sym(hub);
      const location = hub.data.region || raw('location');
      resource(hubSym, `Microsoft.Network/virtualHubs@${NET}`, {
        name: hub.data.name,
        location,
        properties: { virtualWan: ref(wan), addressPrefix: hub.data.addressPrefix, sku: 'Standard' },
      });
      let previous: string | undefined;
      const chain = () => (previous ? [raw(previous)] : undefined);

      let firewall: string | undefined;
      if (hub.data.secured) {
        const policy = firewallPolicy(hub, location, hub.data.firewallRules);
        firewall = symbol(`hubfw:${hub.id}`, `afw ${hub.data.name}`);
        resource(firewall, `Microsoft.Network/azureFirewalls@${NET}`, {
          name: `afw-${hub.data.name}`,
          location,
          properties: {
            sku: { name: 'AZFW_Hub', tier: 'Standard' },
            virtualHub: ref(hubSym),
            hubIPAddresses: { publicIPs: { count: 1 } },
            firewallPolicy: ref(policy),
          },
        });
        const policies = [
          hub.data.privateIntent ? { name: 'PrivateTrafficPolicy', destinations: ['PrivateTraffic'], nextHop: raw(`${firewall}.id`) } : undefined,
          hub.data.internetIntent ? { name: 'InternetTrafficPolicy', destinations: ['Internet'], nextHop: raw(`${firewall}.id`) } : undefined,
        ].filter(Boolean) as Value[];
        if (policies.length > 0) {
          const intent = symbol(`intent:${hub.id}`, `${hub.data.name} routing intent`);
          resource(intent, `Microsoft.Network/virtualHubs/routingIntent@${NET}`, {
            parent: raw(hubSym),
            name: 'routingIntent',
            properties: { routingPolicies: policies },
          });
          previous = intent;
        }
      }

      for (const edge of edgesOf('hubConnection').filter((e) => e.source === hub.id)) {
        const vnet = nodes.get(edge.target)!;
        const conn = symbol(`hubconn:${edge.id}`, `${hub.data.name} conn ${vnet.data.name}`);
        resource(conn, `Microsoft.Network/virtualHubs/hubVirtualNetworkConnections@${NET}`, {
          parent: raw(hubSym),
          name: `conn-${vnet.data.name}`,
          properties: { remoteVirtualNetwork: ref(sym(vnet)), enableInternetSecurity: hub.data.internetIntent && hub.data.secured },
          dependsOn: chain(),
        });
        previous = conn;
      }

      const sites = hubSites.filter((edge) => edge.source === hub.id);
      const vpnSites = sites.filter((edge) => (edge.data as HubSiteData).type === 'vpn');
      const erSites = sites.filter((edge) => (edge.data as HubSiteData).type === 'expressroute');
      if (vpnSites.length > 0) {
        addParam('@secure()\nparam vpnSharedKey string', 'vpnSharedKey', 'Pre-shared key for the site-to-site VPN connections.');
        const vpnGw = symbol(`hubvpn:${hub.id}`, `${hub.data.name} vpn gateway`);
        resource(vpnGw, `Microsoft.Network/vpnGateways@${NET}`, {
          name: `vpngw-${hub.data.name}`,
          location,
          properties: { virtualHub: ref(hubSym), vpnGatewayScaleUnit: 1, bgpSettings: { asn: 65515 } },
          dependsOn: chain(),
        });
        for (const edge of vpnSites) {
          const site = nodes.get(edge.target)! as DesignNode<'onPremises'>;
          // A VPN site belongs to the Virtual WAN, not to a hub: a branch connected to several hubs is one site with one connection per hub.
          const siteSym = symbol(`vpnsite:${site.id}`, `site ${site.data.name}`);
          if (!emittedSites.has(site.id)) {
            emittedSites.add(site.id);
            const ipParam = newParam(`${site.data.name} public ip`, (name) => `param ${name} string`, `Public IP of the VPN device at ${site.data.name}.`);
            resource(siteSym, `Microsoft.Network/vpnSites@${NET}`, {
              name: `site-${site.data.name}`,
              location,
              properties: {
                virtualWan: ref(wan),
                addressSpace: { addressPrefixes: site.data.addressPrefixes },
                vpnSiteLinks: [{ name: 'link1', properties: { ipAddress: raw(ipParam), linkProperties: { linkSpeedInMbps: 100 } } }],
              },
            });
          }
          resource(symbol(`vpnconn:${edge.id}`, `${hub.data.name} vpn ${site.data.name}`), `Microsoft.Network/vpnGateways/vpnConnections@${NET}`, {
            parent: raw(vpnGw),
            name: `conn-${site.data.name}`,
            properties: {
              remoteVpnSite: ref(siteSym),
              vpnLinkConnections: [
                { name: 'link1', properties: { vpnSiteLink: { id: idWith(siteSym, '/vpnSiteLinks/link1') }, sharedKey: raw('vpnSharedKey') } },
              ],
            },
          });
        }
        previous = vpnGw;
      }
      if (erSites.length > 0) {
        const erGw = symbol(`huber:${hub.id}`, `${hub.data.name} er gateway`);
        resource(erGw, `Microsoft.Network/expressRouteGateways@${NET}`, {
          name: `ergw-${hub.data.name}`,
          location,
          properties: { virtualHub: ref(hubSym), autoScaleConfiguration: { bounds: { min: 1 } } },
          dependsOn: chain(),
        });
        for (const edge of erSites) {
          const site = nodes.get(edge.target)!;
          const circuit = newParam(`${site.data.name} circuit id`, (name) => `param ${name} string`, `Resource ID of the ExpressRoute circuit to ${site.data.name}.`);
          resource(symbol(`erconn:${edge.id}`, `${hub.data.name} er ${site.data.name}`), `Microsoft.Network/expressRouteGateways/expressRouteConnections@${NET}`, {
            parent: raw(erGw),
            name: `conn-${site.data.name}`,
            properties: { expressRouteCircuitPeering: { id: raw(`'\${${circuit}}/peerings/AzurePrivatePeering'`) } },
          });
        }
        previous = erGw;
      }
    }
  }

  /* ----- peerings (last: they wait for gateways) ----- */
  const gatewaysIn = (vnetId: string) =>
    design.nodes.filter((node) => (node.type === 'vpnGateway' || node.type === 'erGateway' || node.type === 'routeServer') && vnetOf(node)?.id === vnetId);
  for (const edge of edgesOf('peering')) {
    const a = nodes.get(edge.source)!;
    const b = nodes.get(edge.target)!;
    if (a.type !== 'vnet' || b.type !== 'vnet' || a.id === b.id) continue;
    const data = edge.data as PeeringData;
    const side = (local: DesignNode, remote: DesignNode, provides: boolean, uses: boolean) => {
      const remoteGateways = uses ? gatewaysIn(remote.id).map((gw) => raw(gw.type === 'routeServer' ? symbol(`rsip:${gw.id}`, '') : sym(gw))) : [];
      resource(symbol(`peer:${edge.id}:${local.id}`, `${local.data.name} to ${remote.data.name}`), `Microsoft.Network/virtualNetworks/virtualNetworkPeerings@${NET}`, {
        parent: raw(sym(local)),
        name: `peer-${remote.data.name}`,
        properties: {
          remoteVirtualNetwork: ref(sym(remote)),
          allowVirtualNetworkAccess: true,
          allowForwardedTraffic: data.allowForwardedTraffic,
          allowGatewayTransit: provides,
          useRemoteGateways: uses,
        },
        dependsOn: remoteGateways.length > 0 ? remoteGateways : undefined,
      });
    };
    side(a, b, data.gatewayTransit === 'source', data.gatewayTransit === 'target');
    side(b, a, data.gatewayTransit === 'target', data.gatewayTransit === 'source');
  }

  /* ----- what didn't make it ----- */
  for (const node of design.nodes) {
    if (node.type === 'onPremises') {
      const connected = design.edges.some((edge) => edge.target === node.id || edge.source === node.id);
      if (!connected) notes.push(`${node.data.name} has no VPN or ExpressRoute connection, so nothing was generated for it.`);
    }
  }
  if (design.nodes.some((node) => node.type === 'internet')) notes.push('Internet nodes are simulation hosts and are not deployed.');
  if (paramNames.size > 1) notes.push('Fill in the parameters at the top before deploying.');

  const header = [
    `// ${design.name}`,
    '// Generated by the Azure Hub network simulator. Review before deploying:',
    '// names, SKUs and images are starting points, not recommendations.',
    '//',
    '// az deployment group create -g <resource-group> -f main.bicep',
    ...notes.map((note) => `// - ${note}`),
  ];

  const code = [header.join('\n'), params.join('\n\n'), ...blocks].filter(Boolean).join('\n\n') + '\n';
  return { code, notes };
}

/** Counts top-level resources in generated Bicep (used for the UI summary). */
export function countResources(code: string): number {
  return (code.match(/^resource /gm) ?? []).length;
}
