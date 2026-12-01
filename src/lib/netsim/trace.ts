import { cidrContainsIp, formatIp, isPrivateIp } from './ip';
import { effectiveRoutes, lookupRoute, prefixesAdvertisedByGateway } from './routes';
import { evaluateFirewall, evaluateNsg, virtualNetworkTag, type Flow } from './rules';
import { findEndpointByIp, type TEndpoint, type Topology } from './topology';
import type { Protocol } from './types';

export interface TraceRequest {
  sourceId: string;
  destinationId: string;
  protocol: Exclude<Protocol, 'Any'>;
  port: number;
}

export type HopStatus = 'ok' | 'blocked' | 'warn' | 'info';

export interface Hop {
  nodeId?: string;
  status: HopStatus;
  title: string;
  detail?: string;
}

export interface PathResult {
  hops: Hop[];
  /** Resources the packet visits, in order (for drawing the path). */
  nodeIds: string[];
  delivered: boolean;
  blockedAt?: string;
  /** Stateful appliances (firewalls, stateful NVAs) traversed. */
  statefulAppliances: string[];
}

export interface TraceResult {
  verdict: 'allowed' | 'blocked' | 'asymmetric' | 'invalid';
  headline: string;
  flow?: Flow;
  forward?: PathResult;
  ret?: PathResult;
  notes: Hop[];
}

const MAX_STEPS = 16;
const NSG_UNSUPPORTED_SUBNETS = new Set(['gatewaysubnet', 'azurefirewallsubnet']);

interface WalkOptions {
  /** False on the return path: NSGs and firewalls are stateful, so replies are not re-evaluated. */
  evaluateRules: boolean;
  destinationId: string;
}

class Walker {
  hops: Hop[] = [];
  nodeIds: string[] = [];
  stateful: string[] = [];
  blockedAt?: string;

  constructor(
    private topo: Topology,
    private flow: Flow,
    private opts: WalkOptions
  ) {}

  private name(id: string | undefined): string {
    return (id && this.topo.nodesById.get(id)?.data.name) || 'unknown';
  }

  private visit(id: string) {
    if (this.nodeIds[this.nodeIds.length - 1] !== id) this.nodeIds.push(id);
  }

  private block(nodeId: string | undefined, title: string, detail?: string): PathResult {
    this.hops.push({ nodeId, status: 'blocked', title, detail });
    this.blockedAt = nodeId;
    return this.result(false);
  }

  private result(delivered: boolean): PathResult {
    return {
      hops: this.hops,
      nodeIds: this.nodeIds,
      delivered,
      blockedAt: this.blockedAt,
      statefulAppliances: this.stateful,
    };
  }

  /** Applies an NSG if present. Returns false when it denies. */
  private nsg(
    nsgId: string | undefined,
    direction: 'Inbound' | 'Outbound',
    scope: string,
    nodeId: string,
    subnetId: string
  ): boolean {
    if (!this.opts.evaluateRules || !nsgId) return true;
    const nsg = this.topo.nsgs.get(nsgId);
    if (!nsg) return true;
    const verdict = evaluateNsg(nsg.rules, direction, this.flow, { vnetTag: virtualNetworkTag(this.topo, subnetId) });
    this.hops.push({
      nodeId: nsgId,
      status: verdict.allowed ? 'ok' : 'blocked',
      title: `${nsg.name} (${scope}, ${direction.toLowerCase()}): ${verdict.allowed ? 'allowed' : 'denied'}`,
      detail: `Matched ${verdict.isDefault ? 'default rule' : 'rule'} ${verdict.ruleName} (priority ${verdict.priority})`,
    });
    if (!verdict.allowed) this.blockedAt = nsgId;
    return verdict.allowed;
  }

  private subnetNsg(endpoint: TEndpoint): string | undefined {
    const subnet = endpoint.subnetId ? this.topo.subnets.get(endpoint.subnetId) : undefined;
    if (!subnet || NSG_UNSUPPORTED_SUBNETS.has(subnet.name.toLowerCase())) return undefined;
    return subnet.nsgId;
  }

  /** Outbound filtering when traffic leaves a resource: NIC first, then subnet. */
  private egressFilter(endpoint: TEndpoint): boolean {
    if (!endpoint.subnetId || endpoint.kind === 'firewall') return true;
    return (
      this.nsg(endpoint.nicNsgId, 'Outbound', 'NIC', endpoint.id, endpoint.subnetId) &&
      this.nsg(this.subnetNsg(endpoint), 'Outbound', 'subnet', endpoint.id, endpoint.subnetId)
    );
  }

  /** Inbound filtering when traffic reaches a resource: subnet first, then NIC. */
  private ingressFilter(endpoint: TEndpoint): boolean {
    if (!endpoint.subnetId || endpoint.kind === 'firewall') return true;
    if (endpoint.kind === 'privateEndpoint' && !endpoint.networkPolicies) {
      if (this.opts.evaluateRules && this.subnetNsg(endpoint)) {
        this.hops.push({
          nodeId: endpoint.id,
          status: 'info',
          title: 'Subnet NSG skipped for private endpoint',
          detail: 'Private endpoint network policies are disabled, so NSG rules are not enforced on it.',
        });
      }
      return true;
    }
    return (
      this.nsg(this.subnetNsg(endpoint), 'Inbound', 'subnet', endpoint.id, endpoint.subnetId) &&
      this.nsg(endpoint.nicNsgId, 'Inbound', 'NIC', endpoint.id, endpoint.subnetId)
    );
  }

  private arrive(target: TEndpoint): PathResult {
    this.visit(target.id);
    if (!this.ingressFilter(target)) return this.block(this.blockedAt, `Blocked before reaching ${target.name}`);
    this.hops.push({ nodeId: target.id, status: 'ok', title: `Delivered to ${target.name}`, detail: formatIp(this.flow.dstIp) });
    return this.result(true);
  }

  walk(source: TEndpoint): PathResult {
    const { topo, flow } = this;
    const destination = topo.endpoints.get(this.opts.destinationId);
    this.visit(source.id);

    if (source.kind === 'internet') {
      const target = findEndpointByIp(topo, flow.dstIp);
      if (!target) return this.block(source.id, 'No Azure resource owns the destination IP');
      if (!target.publicIp) {
        return this.block(
          target.id,
          `${target.name} has no public IP`,
          'Inbound internet traffic needs a public IP on the resource (or a DNAT rule on a firewall / load balancer).'
        );
      }
      this.hops.push({ nodeId: source.id, status: 'ok', title: `Internet → public IP of ${target.name}` });
      return this.arrive(target);
    }

    let at: TEndpoint = source;
    let forwardedByAppliance = false;
    const visitedAppliances = new Set<string>();

    if (source.kind === 'onPremises') {
      if (source.prefixes.some((prefix) => cidrContainsIp(prefix, flow.dstIp))) {
        this.hops.push({ nodeId: source.id, status: 'ok', title: 'Destination is on the same site' });
        return this.result(true);
      }
      if (source.connections.length === 0) {
        return this.block(source.id, `${source.name} is not connected to Azure`, 'Connect it to a VPN or ExpressRoute gateway.');
      }
      const gateway = source.connections
        .map((id) => topo.endpoints.get(id))
        .find((gw) => gw && prefixesAdvertisedByGateway(topo, gw.id).some((adv) => cidrContainsIp(adv.prefix, flow.dstIp)));
      if (!gateway) {
        return this.block(
          source.id,
          `On-premises has no route to ${formatIp(flow.dstIp)}`,
          'Gateways advertise their own VNet plus peered VNets that use them (gateway transit + use remote gateways).'
        );
      }
      this.visit(gateway.id);
      this.hops.push({ nodeId: gateway.id, status: 'ok', title: `Enters Azure through ${gateway.name}` });
      at = gateway;
    } else {
      if (!source.subnetId) return this.block(source.id, `${source.name} is not inside a subnet`);
      if (!this.egressFilter(source)) return this.block(this.blockedAt, `Blocked leaving ${source.name}`);
    }

    for (let step = 0; step < MAX_STEPS; step++) {
      const subnet = at.subnetId ? topo.subnets.get(at.subnetId) : undefined;
      const vnet = subnet ? topo.vnets.get(subnet.vnetId) : undefined;
      if (!subnet || !vnet) return this.block(at.id, `${at.name} is not inside a subnet`);

      const route = lookupRoute(effectiveRoutes(topo, subnet), flow.dstIp);
      if (!route) return this.block(at.id, `No route in ${subnet.name}`);
      const hopLabel =
        route.nextHopType === 'VirtualAppliance' && route.nextHopIp !== undefined
          ? `VirtualAppliance ${formatIp(route.nextHopIp)}`
          : route.nextHopType;
      this.hops.push({
        nodeId: at.id,
        status: 'info',
        title: `Route lookup in ${subnet.name}: ${route.prefix.text} → ${hopLabel}`,
        detail: `${route.source === 'User' ? 'User-defined route' : route.source === 'VirtualNetworkGateway' ? 'Gateway route' : 'System route'} ${route.name}`,
      });

      switch (route.nextHopType) {
        case 'None':
          return this.block(at.id, 'Dropped: next hop is None', route.source === 'Default' ? 'No VNet, peering or gateway route covers this private destination.' : undefined);

        case 'Internet': {
          if (isPrivateIp(flow.dstIp)) {
            return this.block(at.id, 'Dropped: private destination routed to Internet');
          }
          if (at.kind === 'firewall') {
            this.hops.push({ nodeId: at.id, status: 'ok', title: `SNAT to ${at.name} public IP` });
          } else if (subnet.natGatewayId) {
            this.hops.push({ nodeId: subnet.natGatewayId, status: 'ok', title: `SNAT through NAT gateway ${this.name(subnet.natGatewayId)}` });
            this.visit(subnet.natGatewayId);
          } else if (at.publicIp) {
            this.hops.push({ nodeId: at.id, status: 'ok', title: `Leaves through ${at.name}'s public IP` });
          } else if (subnet.privateSubnet) {
            return this.block(
              at.id,
              `No outbound internet path from ${subnet.name}`,
              'The subnet is private (default outbound access disabled). Add a NAT gateway, a public IP, or route 0.0.0.0/0 through a firewall.'
            );
          } else {
            this.hops.push({
              nodeId: at.id,
              status: 'warn',
              title: 'Uses default outbound access',
              detail: 'Implicit outbound access is being retired. Prefer a NAT gateway or firewall.',
            });
          }
          if (destination?.kind === 'internet') this.visit(destination.id);
          this.hops.push({ nodeId: destination?.id, status: 'ok', title: `Delivered to ${formatIp(flow.dstIp)} on the internet` });
          return this.result(true);
        }

        case 'VnetLocal':
        case 'VNetPeering': {
          const targetVnetId = route.vnetId ?? vnet.id;
          if (targetVnetId !== vnet.id) {
            const peering = vnet.peerings.find((p) => p.remoteVnetId === targetVnetId);
            if (forwardedByAppliance && peering && !peering.allowForwardedTraffic) {
              return this.block(
                at.id,
                'Peering does not allow forwarded traffic',
                `${at.name} forwards traffic it did not originate. Enable "allow forwarded traffic" on the peering.`
              );
            }
            if ((at.kind === 'vpnGateway' || at.kind === 'erGateway') && peering && !peering.providesGateway) {
              return this.block(
                at.id,
                'Gateway transit is not enabled on the peering',
                'Traffic from on-premises can only reach a peered VNet that uses this VNet\'s gateway.'
              );
            }
          }
          const target = findEndpointByIp(topo, flow.dstIp, new Set([targetVnetId]));
          if (!target) {
            return this.block(at.id, `No resource owns ${formatIp(flow.dstIp)} in ${this.name(targetVnetId)}`);
          }
          return this.arrive(target);
        }

        case 'VirtualNetworkGateway': {
          const gateway = route.gatewayId ? topo.endpoints.get(route.gatewayId) : undefined;
          if (!gateway) return this.block(at.id, 'Gateway route without a gateway');
          this.visit(gateway.id);
          this.hops.push({ nodeId: gateway.id, status: 'ok', title: `Forwarded by ${gateway.name}` });
          const site = gateway.connections
            .map((id) => topo.endpoints.get(id))
            .find((candidate) => candidate?.prefixes.some((prefix) => cidrContainsIp(prefix, flow.dstIp)));
          if (!site) return this.block(gateway.id, 'No connected site owns the destination');
          this.visit(site.id);
          this.hops.push({ nodeId: site.id, status: 'ok', title: `Delivered to ${site.name}`, detail: formatIp(flow.dstIp) });
          return this.result(true);
        }

        case 'VirtualAppliance': {
          if (route.nextHopIp === undefined) return this.block(at.id, 'User route has no next hop IP');
          const reachable = new Set([vnet.id, ...vnet.peerings.map((p) => p.remoteVnetId)]);
          const appliance = findEndpointByIp(topo, route.nextHopIp, reachable);
          if (!appliance) {
            return this.block(
              at.id,
              `Black hole: nothing owns next hop ${formatIp(route.nextHopIp)}`,
              'The route points at an IP that is not assigned to an appliance in this VNet or a peered VNet. Traffic is dropped.'
            );
          }
          if (appliance.id === at.id || visitedAppliances.has(appliance.id)) {
            return this.block(appliance.id, `Routing loop through ${appliance.name}`);
          }
          if (appliance.vnetId !== vnet.id && forwardedByAppliance) {
            const peering = vnet.peerings.find((p) => p.remoteVnetId === appliance.vnetId);
            if (peering && !peering.allowForwardedTraffic) {
              return this.block(at.id, 'Peering does not allow forwarded traffic');
            }
          }
          visitedAppliances.add(appliance.id);
          this.visit(appliance.id);

          if (appliance.kind === 'firewall') {
            if (this.opts.evaluateRules) {
              const fwSubnet = appliance.subnetId ?? subnet.id;
              const verdict = evaluateFirewall(appliance.firewallRules ?? [], flow, {
                vnetTag: virtualNetworkTag(topo, fwSubnet),
              });
              this.hops.push({
                nodeId: appliance.id,
                status: verdict.allowed ? 'ok' : 'blocked',
                title: `${appliance.name}: ${verdict.allowed ? 'allowed' : 'denied'}`,
                detail: verdict.isDefault ? verdict.ruleName : `Rule ${verdict.ruleName} (priority ${verdict.priority})`,
              });
              if (!verdict.allowed) {
                this.blockedAt = appliance.id;
                return this.result(false);
              }
            } else {
              this.hops.push({ nodeId: appliance.id, status: 'ok', title: `Passes ${appliance.name}` });
            }
          } else {
            if (appliance.kind !== 'nva') {
              return this.block(appliance.id, `${appliance.name} cannot forward traffic`, 'Only firewalls and NVAs can be a VirtualAppliance next hop.');
            }
            if (!this.ingressFilter(appliance)) return this.block(this.blockedAt, `Blocked before reaching ${appliance.name}`);
            if (!appliance.forwards) {
              return this.block(appliance.id, `${appliance.name} has IP forwarding disabled`, 'Azure drops traffic not addressed to the NIC unless IP forwarding is enabled.');
            }
            this.hops.push({ nodeId: appliance.id, status: 'ok', title: `Forwarded by ${appliance.name}` });
          }
          if (appliance.stateful) this.stateful.push(appliance.id);

          if (appliance.ip === flow.dstIp) {
            this.hops.push({ nodeId: appliance.id, status: 'ok', title: `Delivered to ${appliance.name}` });
            return this.result(true);
          }
          if (appliance.kind === 'nva' && !this.egressFilter(appliance)) {
            return this.block(this.blockedAt, `Blocked leaving ${appliance.name}`);
          }
          at = appliance;
          forwardedByAppliance = true;
          break;
        }
      }
    }
    return this.block(at.id, 'Too many hops (possible routing loop)');
  }
}

export function traceFlow(topo: Topology, request: TraceRequest): TraceResult {
  const source = topo.endpoints.get(request.sourceId);
  const destination = topo.endpoints.get(request.destinationId);
  if (!source || !destination) return { verdict: 'invalid', headline: 'Pick a source and a destination.', notes: [] };
  if (source.id === destination.id) return { verdict: 'invalid', headline: 'Source and destination are the same resource.', notes: [] };
  if (source.ip === null) return { verdict: 'invalid', headline: `${source.name} has no valid IP address.`, notes: [] };
  if (destination.ip === null) return { verdict: 'invalid', headline: `${destination.name} has no valid IP address.`, notes: [] };
  if (source.kind === 'internet' && destination.kind === 'internet') {
    return { verdict: 'invalid', headline: 'Both ends are on the internet; nothing in Azure to simulate.', notes: [] };
  }

  const flow: Flow = { srcIp: source.ip, dstIp: destination.ip, protocol: request.protocol, port: request.port };
  const forward = new Walker(topo, flow, { evaluateRules: true, destinationId: destination.id }).walk(source);
  const describe = `${source.name} → ${destination.name} (${request.protocol}${request.protocol === 'ICMP' ? '' : `/${request.port}`})`;

  if (!forward.delivered) {
    const blockedHop = [...forward.hops].reverse().find((hop) => hop.status === 'blocked');
    return { verdict: 'blocked', headline: blockedHop?.title ?? `Blocked: ${describe}`, flow, forward, notes: [] };
  }

  // Internet egress is SNATed (NAT gateway, public IP or firewall), so replies come back the same way.
  if (destination.kind === 'internet') {
    return {
      verdict: 'allowed',
      headline: `Allowed: ${describe}`,
      flow,
      forward,
      notes: [{ status: 'info', title: 'Replies return through the same SNAT point, so the return path is symmetric.' }],
    };
  }

  const reverseFlow: Flow = { srcIp: flow.dstIp, dstIp: flow.srcIp, protocol: flow.protocol, port: flow.port };
  const ret = new Walker(topo, reverseFlow, { evaluateRules: false, destinationId: source.id }).walk(destination);
  if (!ret.delivered) {
    return {
      verdict: 'blocked',
      headline: 'The request arrives, but the reply cannot get back',
      flow,
      forward,
      ret,
      notes: [],
    };
  }

  const notes: Hop[] = [];
  const fwd = new Set(forward.statefulAppliances);
  const back = new Set(ret.statefulAppliances);
  for (const id of fwd) {
    if (!back.has(id)) {
      notes.push({
        nodeId: id,
        status: 'blocked',
        title: `Asymmetric: the reply bypasses ${topo.nodesById.get(id)?.data.name}`,
        detail: 'The stateful appliance saw the request but never sees the reply, so the session breaks.',
      });
    }
  }
  for (const id of back) {
    if (!fwd.has(id)) {
      notes.push({
        nodeId: id,
        status: 'blocked',
        title: `Asymmetric: ${topo.nodesById.get(id)?.data.name} only sees the reply`,
        detail: 'It has no session for this flow, so the stateful appliance drops the reply.',
      });
    }
  }
  if (notes.length > 0) {
    return { verdict: 'asymmetric', headline: 'Asymmetric routing: the reply takes a different path', flow, forward, ret, notes };
  }
  return { verdict: 'allowed', headline: `Allowed: ${describe}`, flow, forward, ret, notes };
}
