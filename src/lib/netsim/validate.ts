import { CATALOG } from './catalog';
import { cidrContainsCidr, cidrContainsIp, cidrsOverlap, formatIp, hasHostBits, isReservedAzureIp, parseCidr, parseIp } from './ip';
import { isValidPeerAsn, RESERVED_ASNS } from './routes';
import { portMatches } from './rules';
import type { TEndpoint, Topology } from './topology';
import type { Design, DesignNode } from './types';

const RFC1918_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].map((text) => parseCidr(text)!);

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

  // Lookups built once, so checks stay linear in the size of the design.
  const endpointByIp = new Map<number, TEndpoint>();
  const nsgsInUse = new Set<string>();
  const routeTablesInUse = new Set<string>();
  const nvas: TEndpoint[] = [];
  for (const endpoint of topo.endpoints.values()) {
    if (endpoint.ip !== null && endpoint.vnetId && !endpointByIp.has(endpoint.ip)) endpointByIp.set(endpoint.ip, endpoint);
    if (endpoint.nicNsgId) nsgsInUse.add(endpoint.nicNsgId);
    if (endpoint.kind === 'nva' && endpoint.bgpPrefixes.length > 0) nvas.push(endpoint);
  }
  for (const subnet of topo.subnets.values()) {
    if (subnet.nsgId) nsgsInUse.add(subnet.nsgId);
    if (subnet.routeTableId) routeTablesInUse.add(subnet.routeTableId);
  }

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
      if (peering.usesRemoteGateway && remote.gatewayIds.length === 0 && !remote.routeServerId) {
        add('error', peering.edgeId, `${vnet.name} uses ${remote.name}'s gateway or Route Server, but it has neither`);
      }
      if (peering.usesRemoteGateway && (vnet.gatewayIds.length > 0 || vnet.routeServerId)) {
        add('error', peering.edgeId, `${vnet.name} has its own gateway or Route Server and cannot use a remote one`);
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
      const owner = endpointByIp.get(ip);
      if (!owner) {
        add('error', routeTable.id, `${routeTable.name}/${route.name} points at ${formatIp(ip)}, which nothing owns`, 'This is a black hole: matching traffic is dropped.');
      } else if (owner.kind !== 'firewall' && owner.kind !== 'nva') {
        add('warning', routeTable.id, `${routeTable.name}/${route.name} points at ${owner.name}, which is not an appliance`);
      } else if (owner.kind === 'nva' && !owner.forwards) {
        add('warning', owner.id, `${owner.name} is a next hop but IP forwarding is off`);
      }
    }
    if (!routeTablesInUse.has(routeTable.id)) add('info', routeTable.id, `${routeTable.name} is not attached to any subnet`);
  }

  for (const nsg of topo.nsgs.values()) {
    if (!nsgsInUse.has(nsg.id)) add('info', nsg.id, `${nsg.name} is not attached to anything`);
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

  /* ---------- Route Server ---------- */
  const routeServersPerVnet = new Map<string, number>();
  for (const rs of topo.routeServers.values()) {
    if (rs.vnetId) routeServersPerVnet.set(rs.vnetId, (routeServersPerVnet.get(rs.vnetId) ?? 0) + 1);
    const subnet = rs.subnetId ? topo.subnets.get(rs.subnetId) : undefined;
    if (subnet?.cidr && subnet.cidr.prefix > 26) add('error', subnet.id, `${subnet.name} must be /26 or larger`, 'Route Server needs a /26 RouteServerSubnet.');
    if (subnet?.nsgId) add('error', subnet.id, 'NSGs are not supported on RouteServerSubnet');
    if (subnet?.routeTableId) add('error', subnet.id, 'Route tables (UDRs) are not supported on RouteServerSubnet');
    if (rs.peerIds.length > 16) add('error', rs.id, `${rs.name} has more than 16 BGP peers`);
    if (rs.peerIds.length === 0) add('info', rs.id, `${rs.name} has no BGP peers`, 'Link it to an NVA that speaks BGP.');
    const reachable = new Set([rs.vnetId, ...(rs.vnetId ? topo.vnets.get(rs.vnetId)!.peerings.map((p) => p.remoteVnetId) : [])]);
    for (const peerId of rs.peerIds) {
      const nva = topo.endpoints.get(peerId)!;
      if (nva.bgpAsn === undefined) add('warning', nva.id, `${nva.name} has no BGP ASN`, `${rs.name} ignores its routes until an ASN is set.`);
      else if (!isValidPeerAsn(nva.bgpAsn)) {
        add('error', nva.id, `${nva.name} uses ASN ${nva.bgpAsn}, which Azure reserves`, `Reserved: ${RESERVED_ASNS.join(', ')}. ${rs.name} drops its routes.`);
      }
      if (!reachable.has(nva.vnetId)) add('error', nva.id, `${nva.name} must be in ${rs.name}'s VNet or a peered VNet to peer over BGP`);
      if (nva.bgpPrefixes.length === 0) add('info', nva.id, `${nva.name} advertises no prefixes`);
      if (nva.bgpPrefixes.some((p) => p.prefix === 0)) {
        const nvaSubnet = nva.subnetId ? topo.subnets.get(nva.subnetId) : undefined;
        const table = nvaSubnet?.routeTableId ? topo.routeTables.get(nvaSubnet.routeTableId) : undefined;
        const breaksLoop = table?.routes.some((route) => route.prefix.trim() === '0.0.0.0/0' && route.nextHopType === 'Internet') || table?.propagateGatewayRoutes === false;
        if (!breaksLoop) {
          add('warning', nva.id, `${nva.name} advertises 0.0.0.0/0 and will loop its own internet traffic`, 'Its subnet learns the default route back. Add a UDR 0.0.0.0/0 → Internet on the NVA subnet.');
        }
      }
    }
  }
  for (const [vnetId, count] of routeServersPerVnet) if (count > 1) add('error', vnetId, `${topo.vnets.get(vnetId)!.name} can have only one Route Server`);

  /* ---------- Private DNS ---------- */
  for (const zone of topo.dnsZones.values()) {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(zone.zoneName)) add('error', zone.id, `"${zone.zoneName}" is not a valid zone name`);
    if (zone.links.length === 0) add('info', zone.id, `${zone.name} is not linked to any virtual network`, 'Only linked VNets can resolve its records.');
    for (const record of zone.records) if (record.ip === null) add('error', zone.id, `${zone.name}: record "${record.name}" has an invalid IP`);
    for (const id of zone.endpointIds) {
      const pe = topo.endpoints.get(id)!;
      if (!zone.zoneName.startsWith('privatelink.')) add('warning', zone.id, `${pe.name}'s zone group uses ${zone.zoneName}`, 'Private endpoints register in privatelink.* zones.');
      if (!pe.fqdn) add('warning', pe.id, `${pe.name} has no service name (FQDN)`, 'Set it so DNS can map the name to the private endpoint.');
      else {
        const [, ...rest] = pe.fqdn.split('.');
        const expected = `privatelink.${rest.join('.')}`;
        if (zone.zoneName.startsWith('privatelink.') && zone.zoneName !== expected) {
          add('warning', zone.id, `${pe.name} expects the zone ${expected}`, `It is in a zone group with ${zone.zoneName}.`);
        }
      }
    }
  }
  for (const node of design.nodes) {
    if (node.type !== 'vnet') continue;
    const servers = (node as DesignNode<'vnet'>).data.dnsServers ?? [];
    for (const server of servers) {
      const ip = parseIp(server.trim());
      if (ip === null) add('error', node.id, `${node.data.name}: DNS server "${server}" is not a valid IP`);
      else if (!endpointByIp.has(ip) && ![...topo.endpoints.values()].some((e) => e.kind === 'onPremises' && e.prefixes.some((p) => cidrContainsIp(p, ip)))) {
        add('warning', node.id, `${node.data.name}'s DNS server ${formatIp(ip)} doesn't exist`, 'Nothing on the canvas owns that IP, so lookups from this VNet time out.');
      }
    }
  }
  for (const vnet of topo.vnets.values()) {
    if (vnet.dnsLinks.filter((link) => link.autoRegistration).length > 1) {
      add('error', vnet.id, `${vnet.name} has autoregistration on more than one private DNS zone`, 'A virtual network can have only one registration zone.');
    }
  }

  /* ---------- Virtual WAN ---------- */
  const hubs = [...topo.hubs.values()];
  for (const hub of hubs) {
    const data = topo.nodesById.get(hub.id)!.data as { privateIntent: boolean; internetIntent: boolean; secured: boolean };
    if (!hub.prefix) add('error', hub.id, `${hub.name} needs a valid address prefix`);
    else {
      if (hub.prefix.prefix > 24) add('error', hub.id, `${hub.name} must be /24 or larger`);
      if (hub.secured && hub.prefix.prefix > 22) add('warning', hub.id, `${hub.name} should be /22 or larger with Azure Firewall`, 'Azure Firewall needs room to scale in the hub.');
      for (const other of hubs) {
        if (other.id > hub.id && other.prefix && cidrsOverlap(hub.prefix, other.prefix)) add('error', hub.id, `${hub.name} and ${other.name} overlap`);
      }
      for (const vnetId of hub.vnetIds) {
        if (topo.vnets.get(vnetId)!.spaces.some((space) => cidrsOverlap(space, hub.prefix!))) {
          add('error', hub.id, `${hub.name} overlaps ${topo.vnets.get(vnetId)!.name}`);
        }
      }
    }
    if ((data.privateIntent || data.internetIntent) && !data.secured) {
      add('error', hub.id, `${hub.name}: routing intent needs a secured hub`, 'Deploy Azure Firewall in the hub (turn on "Secured hub").');
    }
    for (const vnetId of hub.vnetIds) {
      const vnet = topo.vnets.get(vnetId)!;
      if (vnet.gatewayIds.length > 0) add('error', vnet.id, `${vnet.name} is connected to ${hub.name} and can't have its own VPN/ExpressRoute gateway`);
      if (vnet.routeServerId) add('error', vnet.id, `${vnet.name} is connected to ${hub.name} and can't have a Route Server`);
      if (hub.privateIntent && vnet.spaces.some((space) => !RFC1918_RANGES.some((range) => cidrContainsCidr(range, space)))) {
        add('warning', vnet.id, `${vnet.name} uses non-RFC1918 space`, `Add it to ${hub.name}'s private traffic prefixes; the simulator only sends RFC1918 through the firewall.`);
      }
    }
    if (hub.vnetIds.length === 0 && hub.siteIds.length === 0) add('info', hub.id, `${hub.name} has no connections`);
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
    const viaNva = () =>
      endpoint.ip !== null && nvas.some((nva) => nva.bgpPrefixes.some((p) => p.prefix > 0 && cidrContainsIp(p, endpoint.ip as number)));
    if (endpoint.kind === 'onPremises' && endpoint.connections.length === 0 && endpoint.hubIds.length === 0 && !viaNva()) {
      add('info', endpoint.id, `${endpoint.name} is not connected`, 'Connect it to a VPN or ExpressRoute gateway.');
    }
  }

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}
