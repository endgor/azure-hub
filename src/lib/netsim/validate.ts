import { CATALOG } from './catalog';
import { cidrContainsCidr, cidrContainsIp, cidrsOverlap, formatIp, hasHostBits, isReservedAzureIp, parseCidr, parseIp } from './ip';
import { portMatches } from './rules';
import type { Topology } from './topology';
import type { Design, DesignNode } from './types';

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  id: string;
  severity: Severity;
  nodeId?: string;
  title: string;
  detail?: string;
}

const SPECIAL_SUBNETS = ['GatewaySubnet', 'AzureFirewallSubnet', 'AzureBastionSubnet'];

export function validateDesign(design: Design, topo: Topology): Issue[] {
  const issues: Issue[] = [];
  const add = (severity: Severity, nodeId: string | undefined, title: string, detail?: string) =>
    issues.push({ id: `${issues.length}`, severity, nodeId, title, detail });

  for (const node of design.nodes) {
    if (node.type === 'vnet') {
      const data = (node as DesignNode<'vnet'>).data;
      if (data.addressSpaces.length === 0) add('error', node.id, `${data.name} has no address space`);
      for (const space of data.addressSpaces) {
        if (!parseCidr(space)) add('error', node.id, `${data.name}: "${space}" is not a valid CIDR`);
        else if (hasHostBits(space)) add('warning', node.id, `${data.name}: ${space} has host bits set`, `Azure will use ${parseCidr(space)?.text}.`);
      }
    }
    if (node.type === 'subnet') {
      const data = (node as DesignNode<'subnet'>).data;
      if (!node.parentId) add('error', node.id, `${data.name} is not inside a virtual network`);
      const cidr = parseCidr(data.cidr);
      if (!cidr) add('error', node.id, `${data.name}: "${data.cidr}" is not a valid CIDR`);
      else if (cidr.prefix > 29) add('error', node.id, `${data.name} is smaller than /29`, 'Azure subnets must be /29 or larger.');
    }
    const entry = CATALOG[node.type];
    if (entry.parent === 'subnet' && !(entry.optionalParent && !node.parentId)) {
      const subnet = node.parentId ? topo.subnets.get(node.parentId) : undefined;
      if (!subnet) add('error', node.id, `${node.data.name} must be inside a subnet`);
      else if (entry.requiredSubnet && subnet.name !== entry.requiredSubnet) {
        add('error', node.id, `${node.data.name} must be in a subnet named ${entry.requiredSubnet}`, `It is in ${subnet.name}.`);
      }
    }
  }

  for (const vnet of topo.vnets.values()) {
    const subnets = vnet.subnetIds.map((id) => topo.subnets.get(id)!).filter((s) => s.cidr);
    for (const subnet of subnets) {
      if (!vnet.spaces.some((space) => cidrContainsCidr(space, subnet.cidr!))) {
        add('error', subnet.id, `${subnet.name} (${subnet.cidr!.text}) is outside ${vnet.name}'s address space`);
      }
    }
    for (let i = 0; i < subnets.length; i++) {
      for (let j = i + 1; j < subnets.length; j++) {
        if (cidrsOverlap(subnets[i].cidr!, subnets[j].cidr!)) {
          add('error', subnets[j].id, `${subnets[i].name} and ${subnets[j].name} overlap`);
        }
      }
    }
    const names = new Map<string, number>();
    for (const id of vnet.subnetIds) {
      const name = topo.subnets.get(id)!.name;
      names.set(name, (names.get(name) ?? 0) + 1);
    }
    for (const [name, count] of names) if (count > 1) add('error', vnet.id, `${vnet.name} has ${count} subnets named ${name}`);

    const gatewayKinds = vnet.gatewayIds.map((id) => topo.endpoints.get(id)!.kind);
    if (gatewayKinds.filter((k) => k === 'vpnGateway').length > 1) add('error', vnet.id, `${vnet.name} has more than one VPN gateway`);
    if (gatewayKinds.filter((k) => k === 'erGateway').length > 1) add('error', vnet.id, `${vnet.name} has more than one ExpressRoute gateway`);

    for (const peering of vnet.peerings) {
      const remote = topo.vnets.get(peering.remoteVnetId)!;
      if (vnet.id < remote.id && vnet.spaces.some((a) => remote.spaces.some((b) => cidrsOverlap(a, b)))) {
        add('error', peering.edgeId, `${vnet.name} and ${remote.name} have overlapping address spaces`, 'Azure refuses to peer VNets whose address spaces overlap.');
      }
      if (peering.usesRemoteGateway && remote.gatewayIds.length === 0) {
        add('error', peering.edgeId, `${vnet.name} uses ${remote.name}'s gateway, but it has none`);
      }
      if (peering.usesRemoteGateway && vnet.gatewayIds.length > 0) {
        add('error', peering.edgeId, `${vnet.name} has its own gateway and cannot use a remote gateway`);
      }
    }
  }

  for (const subnet of topo.subnets.values()) {
    const lower = subnet.name.toLowerCase();
    if (subnet.nsgId && (lower === 'gatewaysubnet' || lower === 'azurefirewallsubnet')) {
      add('warning', subnet.id, `NSGs are not supported on ${subnet.name}`, 'The simulator ignores this association, and Azure rejects or ignores it.');
    }
    const routeTable = subnet.routeTableId ? topo.routeTables.get(subnet.routeTableId) : undefined;
    if (lower === 'gatewaysubnet' && routeTable?.routes.some((r) => r.prefix.trim() === '0.0.0.0/0')) {
      add('warning', subnet.id, 'A 0.0.0.0/0 route on GatewaySubnet is not supported');
    }
    const workloads = subnet.endpointIds.map((id) => topo.endpoints.get(id)!).filter((e) => e.kind === 'vm' || e.kind === 'nva');
    if (workloads.length > 0 && !subnet.nsgId && !SPECIAL_SUBNETS.includes(subnet.name) && workloads.every((w) => !w.nicNsgId)) {
      add('info', subnet.id, `${subnet.name} has no NSG`, 'Traffic to its workloads is not filtered.');
    }
    if (subnet.cidr) {
      const seen = new Map<number, string>();
      for (const id of subnet.endpointIds) {
        const endpoint = topo.endpoints.get(id)!;
        const raw = (topo.nodesById.get(id)?.data as { privateIp?: string }).privateIp ?? '';
        if (endpoint.ip === null) {
          add('error', id, `${endpoint.name} has an invalid IP "${raw}"`);
          continue;
        }
        if (!cidrContainsIp(subnet.cidr, endpoint.ip)) {
          add('error', id, `${endpoint.name} (${formatIp(endpoint.ip)}) is outside ${subnet.name} (${subnet.cidr.text})`);
        } else if (isReservedAzureIp(subnet.cidr, endpoint.ip)) {
          add('error', id, `${formatIp(endpoint.ip)} is reserved by Azure`, 'The first four and the last address of each subnet are reserved.');
        }
        const other = seen.get(endpoint.ip);
        if (other) add('error', id, `${endpoint.name} and ${other} share ${formatIp(endpoint.ip)}`);
        seen.set(endpoint.ip, endpoint.name);
      }
    }
  }

  for (const routeTable of topo.routeTables.values()) {
    const attached = [...topo.subnets.values()].filter((s) => s.routeTableId === routeTable.id);
    for (const route of routeTable.routes) {
      if (!parseCidr(route.prefix)) {
        add('error', routeTable.id, `${routeTable.name}/${route.name}: "${route.prefix}" is not a valid prefix`);
        continue;
      }
      if (route.nextHopType !== 'VirtualAppliance') continue;
      const ip = parseIp(route.nextHopIp ?? '');
      if (ip === null) {
        add('error', routeTable.id, `${routeTable.name}/${route.name} needs a next hop IP`);
        continue;
      }
      const owner = [...topo.endpoints.values()].find((e) => e.ip === ip && e.vnetId);
      if (!owner) {
        add('error', routeTable.id, `${routeTable.name}/${route.name} points at ${formatIp(ip)}, which nothing owns`, 'This is a black hole: matching traffic is dropped.');
      } else if (owner.kind !== 'firewall' && owner.kind !== 'nva') {
        add('warning', routeTable.id, `${routeTable.name}/${route.name} points at ${owner.name}, which is not an appliance`);
      } else if (owner.kind === 'nva' && !owner.forwards) {
        add('warning', owner.id, `${owner.name} is a next hop but IP forwarding is off`);
      }
    }
    if (attached.length === 0) add('info', routeTable.id, `${routeTable.name} is not attached to any subnet`);
  }

  for (const nsg of topo.nsgs.values()) {
    const used = [...topo.subnets.values()].some((s) => s.nsgId === nsg.id) || [...topo.endpoints.values()].some((e) => e.nicNsgId === nsg.id);
    if (!used) add('info', nsg.id, `${nsg.name} is not attached to anything`);
    const priorities = new Map<string, number>();
    for (const rule of nsg.rules) {
      const key = `${rule.direction}-${rule.priority}`;
      priorities.set(key, (priorities.get(key) ?? 0) + 1);
      if (rule.priority < 100 || rule.priority > 4096) add('error', nsg.id, `${nsg.name}/${rule.name}: priority must be 100–4096`);
    }
    for (const [key, count] of priorities) {
      if (count > 1) add('error', nsg.id, `${nsg.name} has duplicate ${key.split('-')[0].toLowerCase()} priority ${key.split('-')[1]}`);
    }
  }

  for (const endpoint of topo.endpoints.values()) {
    if (endpoint.kind === 'loadBalancer') {
      const rules = endpoint.lbRules ?? [];
      const internal = Boolean(endpoint.vnetId);
      if (rules.length === 0) add('warning', endpoint.id, `${endpoint.name} has no load-balancing rules`);
      const seen = new Set<string>();
      for (const rule of rules) {
        if (rule.protocol === 'All' && !internal) add('error', endpoint.id, `${endpoint.name}: HA ports rules only work on an internal load balancer`);
        const key = rule.protocol === 'All' ? 'All' : `${rule.protocol}/${rule.frontendPort}`;
        if (seen.has(key)) add('error', endpoint.id, `${endpoint.name} has two rules for ${key}`);
        seen.add(key);
      }
      if (endpoint.backendIds.length === 0) add('info', endpoint.id, `${endpoint.name} has an empty backend pool`, 'Connect it to VMs or NVAs to add them.');
      const backendVnets = new Set(endpoint.backendIds.map((id) => topo.endpoints.get(id)?.vnetId).filter(Boolean));
      if (internal && [...backendVnets].some((vnetId) => vnetId !== endpoint.vnetId)) {
        add('error', endpoint.id, `${endpoint.name} has backends outside its virtual network`, 'Backend pool members must be in the same VNet as the load balancer.');
      }
      if (!internal && backendVnets.size > 1) add('error', endpoint.id, `${endpoint.name} has backends in more than one virtual network`);
      if (!internal && endpoint.ip === null) add('error', endpoint.id, `${endpoint.name} needs a valid public frontend IP`);
    }
    if (endpoint.kind === 'appGateway') {
      const listeners = endpoint.listeners ?? [];
      if (listeners.length === 0) add('warning', endpoint.id, `${endpoint.name} has no listeners`);
      const ports = listeners.map((l) => l.port);
      if (new Set(ports).size !== ports.length) add('error', endpoint.id, `${endpoint.name} has two listeners on the same port`);
      if (endpoint.backendIds.length === 0) add('info', endpoint.id, `${endpoint.name} has an empty backend pool`);
      const subnet = endpoint.subnetId ? topo.subnets.get(endpoint.subnetId) : undefined;
      if (subnet) {
        const others = subnet.endpointIds.map((id) => topo.endpoints.get(id)!).filter((e) => e.kind !== 'appGateway');
        if (others.length > 0) add('error', subnet.id, `${subnet.name} must be dedicated to Application Gateway`, `It also contains ${others.map((o) => o.name).join(', ')}.`);
        const nsg = subnet.nsgId ? topo.nsgs.get(subnet.nsgId) : undefined;
        const allowsManager = nsg?.rules.some(
          (rule) =>
            rule.direction === 'Inbound' &&
            rule.access === 'Allow' &&
            /gatewaymanager|\*|any/i.test(rule.source) &&
            portMatches(rule.destinationPorts, 65200) &&
            portMatches(rule.destinationPorts, 65535)
        );
        if (nsg && !allowsManager) {
          add('warning', subnet.id, `${nsg.name} must allow GatewayManager on ports 65200-65535`, 'Application Gateway v2 needs this inbound rule on its subnet or it becomes unhealthy.');
        }
      }
    }
    if (endpoint.kind === 'onPremises' && endpoint.connections.length === 0) {
      add('info', endpoint.id, `${endpoint.name} is not connected`, 'Connect it to a VPN or ExpressRoute gateway.');
    }
  }

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}
