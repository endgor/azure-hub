import { cidrContainsIp, formatIp, isPrivateIp, parseIp } from './ip';
import { ecmpSet, effectiveRoutes, lookupRoute, prefixesAdvertisedByGateway, routeServerRoutes } from './routes';
import { AZURE_LB_IP, evaluateFirewall, evaluateNsg, virtualNetworkTag, type Flow } from './rules';
import { findAnyEndpointByIp, findEndpointByIp, type TEndpoint, type THub, type Topology } from './topology';
import { resolveName } from './dns';
import type { Protocol } from './types';

export interface TraceRequest {
  sourceId: string;
  destinationId: string;
  /** Resolve this DNS name from the source instead of picking a destination resource. */
  destinationName?: string;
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
  /** Reply to an inbound internet flow that arrived through this public frontend (it leaves the same way). */
  replyVia?: string;
}

interface ProxyLeg {
  gatewayId: string;
  backendId: string;
  backendFlow: Flow;
}

const LB_PROBE_SOURCE = parseIp(AZURE_LB_IP) as number;

/** Whether NSGs let a flow into an endpoint (subnet, then NIC), without recording hops. */
function inboundAllowed(topo: Topology, endpoint: TEndpoint, flow: Flow): { allowed: boolean; reason?: string } {
  if (!endpoint.subnetId) return { allowed: true };
  const subnet = topo.subnets.get(endpoint.subnetId);
  const subnetNsg = subnet && !NSG_UNSUPPORTED_SUBNETS.has(subnet.name.toLowerCase()) ? subnet.nsgId : undefined;
  for (const nsgId of [subnetNsg, endpoint.nicNsgId]) {
    const nsg = nsgId ? topo.nsgs.get(nsgId) : undefined;
    if (!nsg) continue;
    const verdict = evaluateNsg(nsg.rules, 'Inbound', flow, { vnetTag: virtualNetworkTag(topo, endpoint.subnetId) });
    if (!verdict.allowed) return { allowed: false, reason: `${nsg.name} rule ${verdict.ruleName} blocks it` };
  }
  return { allowed: true };
}

class Walker {
  hops: Hop[] = [];
  nodeIds: string[] = [];
  stateful: string[] = [];
  blockedAt?: string;
  /** The endpoint that finally received the packet (a backend, when a load balancer picked one). */
  deliveredTo?: string;
  /** Set when an application gateway proxied the request to a backend. */
  proxy?: ProxyLeg;
  /** Public load balancer the request came in through from the internet. */
  inboundVia?: string;

  constructor(
    private topo: Topology,
    public flow: Flow,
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
    // A load balancer frontend is not filtered itself; NSGs apply at the backend it picks.
    if (target.kind === 'loadBalancer' && this.opts.evaluateRules) return this.balance(target);
    if (!this.ingressFilter(target)) return this.block(this.blockedAt, `Blocked before reaching ${target.name}`);
    if (target.kind === 'appGateway' && this.opts.evaluateRules && this.flow.dstIp === target.ip) return this.proxyThrough(target);
    this.hops.push({ nodeId: target.id, status: 'ok', title: `Delivered to ${target.name}`, detail: formatIp(this.flow.dstIp) });
    this.deliveredTo = target.id;
    return this.result(true);
  }

  private matchLbRule(lb: TEndpoint) {
    return (lb.lbRules ?? []).find(
      (rule) =>
        (rule.protocol === 'All' && Boolean(lb.vnetId)) ||
        (rule.protocol === this.flow.protocol && rule.frontendPort === this.flow.port)
    );
  }

  /** Backends that pass the health probe (TCP from 168.63.129.16 on the backend port). */
  private probe(lb: TEndpoint, port: number, requireForwarding: boolean) {
    const healthy: TEndpoint[] = [];
    const unhealthy: { endpoint: TEndpoint; reason: string }[] = [];
    for (const id of lb.backendIds) {
      const member = this.topo.endpoints.get(id);
      if (!member) continue;
      if (member.ip === null) {
        unhealthy.push({ endpoint: member, reason: 'it has no valid IP' });
        continue;
      }
      if (requireForwarding && !member.forwards) {
        unhealthy.push({ endpoint: member, reason: 'IP forwarding is off, so it cannot pass traffic on' });
        continue;
      }
      const check = inboundAllowed(this.topo, member, { srcIp: LB_PROBE_SOURCE, dstIp: member.ip, protocol: 'TCP', port });
      if (check.allowed) healthy.push(member);
      else unhealthy.push({ endpoint: member, reason: `the health probe is blocked: ${check.reason}` });
    }
    for (const { endpoint, reason } of unhealthy) {
      this.hops.push({ nodeId: endpoint.id, status: 'warn', title: `${endpoint.name} is out of rotation`, detail: `Unhealthy because ${reason}.` });
    }
    return healthy;
  }

  /** Load balancer as the destination: pick a healthy backend and deliver to it. */
  private balance(lb: TEndpoint): PathResult {
    const rule = this.matchLbRule(lb);
    if (!rule) {
      return this.block(
        lb.id,
        `${lb.name} has no rule for ${this.flow.protocol}${this.flow.protocol === 'ICMP' ? '' : `/${this.flow.port}`}`,
        'Load-balancing rules match the protocol and frontend port. Add a rule, or an HA ports rule on an internal load balancer.'
      );
    }
    if (lb.backendIds.length === 0) return this.block(lb.id, `${lb.name} has an empty backend pool`);
    const backendPort = rule.protocol === 'All' ? this.flow.port : rule.backendPort;
    this.hops.push({
      nodeId: lb.id,
      status: 'ok',
      title: rule.protocol === 'All' ? `${lb.name}: HA ports rule ${rule.name}` : `${lb.name}: rule ${rule.name} (:${rule.frontendPort} → :${backendPort})`,
      detail: 'Client IP is preserved; the backend sees the original source.',
    });
    const healthy = this.probe(lb, backendPort, false);
    if (healthy.length === 0) return this.block(lb.id, `${lb.name} has no healthy backends`, 'Every backend failed its health probe.');
    const target = healthy[0];
    if (healthy.length > 1) {
      this.hops.push({ nodeId: lb.id, status: 'info', title: `Flows spread over ${healthy.length} healthy backends; following ${target.name}` });
    }
    if (!lb.vnetId) this.inboundVia = lb.id;
    this.flow = { ...this.flow, dstIp: target.ip as number, port: backendPort };
    return this.arrive(target);
  }

  /** Application gateway as the destination: end the client connection and open a new one to a backend. */
  private proxyThrough(gateway: TEndpoint): PathResult {
    const listener = (gateway.listeners ?? []).find((l) => this.flow.protocol === 'TCP' && l.port === this.flow.port);
    if (!listener) {
      return this.block(gateway.id, `${gateway.name} has no listener on ${this.flow.protocol}/${this.flow.port}`, 'Application Gateway only accepts TCP on configured listener ports.');
    }
    this.hops.push({ nodeId: gateway.id, status: 'ok', title: `Listener ${listener.name} (${listener.protocol} :${listener.port}) accepts the request` });
    if (gateway.backendIds.length === 0) return this.block(gateway.id, `${gateway.name} has an empty backend pool`);
    const backendPort = gateway.backendPort ?? 80;
    this.hops.push({
      nodeId: gateway.id,
      status: 'info',
      title: 'The gateway opens a new connection to a backend',
      detail: `Source becomes ${formatIp(gateway.ip as number)}, so backend NSGs must allow the gateway subnet on port ${backendPort}.`,
    });
    const failures: { endpoint: TEndpoint; title: string }[] = [];
    for (const id of gateway.backendIds) {
      const backend = this.topo.endpoints.get(id);
      if (!backend || backend.ip === null || gateway.ip === null) continue;
      const leg = new Walker(this.topo, { srcIp: gateway.ip, dstIp: backend.ip, protocol: 'TCP', port: backendPort }, { evaluateRules: true, destinationId: backend.id });
      const result = leg.walk(gateway);
      if (result.delivered) {
        for (const failure of failures) {
          this.hops.push({ nodeId: failure.endpoint.id, status: 'warn', title: `${failure.endpoint.name} is unhealthy`, detail: failure.title });
        }
        this.hops.push(...result.hops);
        for (const nodeId of result.nodeIds) this.visit(nodeId);
        this.stateful.push(...result.statefulAppliances);
        this.proxy = { gatewayId: gateway.id, backendId: backend.id, backendFlow: leg.flow };
        this.deliveredTo = backend.id;
        return this.result(true);
      }
      const reason = [...result.hops].reverse().find((hop) => hop.status === 'blocked');
      failures.push({ endpoint: backend, title: reason?.title ?? 'unreachable' });
    }
    for (const failure of failures) {
      this.hops.push({ nodeId: failure.endpoint.id, status: 'warn', title: `${failure.endpoint.name} is unhealthy`, detail: failure.title });
    }
    return this.block(gateway.id, `${gateway.name} cannot reach any backend`, failures[0] ? `${failures[0].endpoint.name}: ${failures[0].title}` : undefined);
  }

  /** Firewall in a secured Virtual WAN hub. Returns false when it denies. */
  private hubFirewall(hub: THub): boolean {
    if (this.opts.evaluateRules) {
      const verdict = evaluateFirewall(hub.firewallRules, this.flow, { vnetTag: [] });
      this.hops.push({
        nodeId: hub.id,
        status: verdict.allowed ? 'ok' : 'blocked',
        title: `${hub.name} firewall: ${verdict.allowed ? 'allowed' : 'denied'}`,
        detail: verdict.isDefault ? verdict.ruleName : `Rule ${verdict.ruleName} (priority ${verdict.priority})`,
      });
      if (!verdict.allowed) {
        this.blockedAt = hub.id;
        return false;
      }
    } else {
      this.hops.push({ nodeId: hub.id, status: 'ok', title: `Passes ${hub.name} firewall` });
    }
    this.stateful.push(hub.id);
    return true;
  }

  /** Forwarding by the Virtual WAN hub router (any-to-any, routing intent, hub-to-hub). */
  private throughHub(entry: THub, fromSite?: TEndpoint): PathResult {
    const { topo, flow } = this;
    const destination = topo.endpoints.get(this.opts.destinationId);
    this.visit(entry.id);
    let target: { hub: THub; vnetId?: string; siteId?: string } | null = null;
    for (const hub of topo.hubs.values()) {
      for (const vnetId of hub.vnetIds) {
        if (!target && topo.vnets.get(vnetId)?.spaces.some((cidr) => cidrContainsIp(cidr, flow.dstIp))) target = { hub, vnetId };
      }
      for (const siteId of hub.siteIds) {
        if (!target && topo.endpoints.get(siteId)?.prefixes.some((cidr) => cidrContainsIp(cidr, flow.dstIp))) target = { hub, siteId };
      }
    }
    this.hops.push({ nodeId: entry.id, status: 'ok', title: `${entry.name} router takes it`, detail: 'Virtual WAN routes between connected VNets, branches and other hubs.' });

    if (!target && !isPrivateIp(flow.dstIp)) {
      if (!entry.internetIntent) {
        return this.block(entry.id, `${entry.name} has no internet route`, 'Without an internet routing intent the hub neither advertises nor routes 0.0.0.0/0.');
      }
      if (!this.hubFirewall(entry)) return this.result(false);
      this.hops.push({ nodeId: entry.id, status: 'ok', title: `SNAT to ${entry.name} firewall public IP` });
      if (destination?.kind === 'internet') this.visit(destination.id);
      this.hops.push({ nodeId: destination?.id, status: 'ok', title: `Delivered to ${formatIp(flow.dstIp)} on the internet` });
      this.deliveredTo = destination?.id;
      return this.result(true);
    }
    if (!target) return this.block(entry.id, `${entry.name} has no route to ${formatIp(flow.dstIp)}`, 'No connected VNet, branch or remote hub owns this address.');
    if (fromSite && target.siteId && !entry.branchToBranch) {
      return this.block(entry.id, 'Branch-to-branch is disabled in the Virtual WAN');
    }

    if (entry.privateIntent) {
      if (!this.hubFirewall(entry)) return this.result(false);
    } else if (entry.secured) {
      this.hops.push({ nodeId: entry.id, status: 'info', title: `${entry.name} firewall is not in the path`, detail: 'Without a private routing intent, traffic between connections bypasses the hub firewall.' });
    }
    if (target.hub.id !== entry.id) {
      this.visit(target.hub.id);
      this.hops.push({ nodeId: target.hub.id, status: 'ok', title: `Hub-to-hub: ${entry.name} → ${target.hub.name}` });
      if (target.hub.privateIntent && !this.hubFirewall(target.hub)) return this.result(false);
    }
    if (target.vnetId) {
      const endpoint = findEndpointByIp(topo, flow.dstIp, new Set([target.vnetId]));
      if (!endpoint) return this.block(target.hub.id, `No resource owns ${formatIp(flow.dstIp)} in ${this.name(target.vnetId)}`);
      return this.arrive(endpoint);
    }
    const site = topo.endpoints.get(target.siteId as string) as TEndpoint;
    this.visit(site.id);
    this.hops.push({ nodeId: site.id, status: 'ok', title: `Delivered to ${site.name}`, detail: formatIp(flow.dstIp) });
    this.deliveredTo = site.id;
    return this.result(true);
  }

  walk(source: TEndpoint): PathResult {
    const { topo, flow } = this;
    const destination = topo.endpoints.get(this.opts.destinationId);
    this.visit(source.id);

    if (source.kind === 'internet') {
      const target = findAnyEndpointByIp(topo, flow.dstIp);
      if (!target) return this.block(source.id, 'No Azure resource owns the destination IP');
      if (target.kind === 'loadBalancer' && target.vnetId) {
        return this.block(target.id, `${target.name} is internal`, 'An internal load balancer has only a private frontend. Use a public load balancer (place it outside a subnet) for internet traffic.');
      }
      if (!target.publicIp) {
        return this.block(
          target.id,
          `${target.name} has no public IP`,
          'Inbound internet traffic needs a public IP on the resource (or a DNAT rule on a firewall / load balancer).'
        );
      }
      this.hops.push({ nodeId: source.id, status: 'ok', title: `Internet → public ${target.kind === 'loadBalancer' || target.kind === 'appGateway' ? 'frontend' : 'IP'} of ${target.name}` });
      return this.arrive(target);
    }

    let at: TEndpoint = source;
    let forwardedByAppliance = false;
    const visitedAppliances = new Set<string>();

    if (source.kind === 'onPremises') {
      if (source.prefixes.some((prefix) => cidrContainsIp(prefix, flow.dstIp))) {
        this.hops.push({ nodeId: source.id, status: 'ok', title: 'Destination is on the same site' });
        this.deliveredTo = source.id;
        return this.result(true);
      }
      const tunnelNva = [...topo.endpoints.values()].find(
        (e) => e.kind === 'nva' && source.ip !== null && e.bgpPrefixes.some((p) => p.prefix > 0 && cidrContainsIp(p, source.ip as number))
      );
      if (source.connections.length === 0 && source.hubIds.length > 0) {
        return this.throughHub(topo.hubs.get(source.hubIds[0]) as THub, source);
      }
      if (source.connections.length === 0 && tunnelNva) {
        this.visit(tunnelNva.id);
        this.hops.push({
          nodeId: tunnelNva.id,
          status: 'ok',
          title: `Arrives through ${tunnelNva.name}'s tunnel`,
          detail: `${tunnelNva.name} advertises this site's range to Azure, so it carries the traffic in.`,
        });
        if (tunnelNva.stateful) this.stateful.push(tunnelNva.id);
        if (!this.egressFilter(tunnelNva)) return this.block(this.blockedAt, `Blocked leaving ${tunnelNva.name}`);
        at = tunnelNva;
        forwardedByAppliance = true;
        visitedAppliances.add(tunnelNva.id);
      } else if (source.connections.length === 0) {
        return this.block(source.id, `${source.name} is not connected to Azure`, 'Connect it to a VPN or ExpressRoute gateway, or a Virtual WAN hub.');
      }
      const gateway = at.id !== source.id ? at : source.connections
        .map((id) => topo.endpoints.get(id))
        .find((gw) => gw && prefixesAdvertisedByGateway(topo, gw.id).some((adv) => cidrContainsIp(adv.prefix, flow.dstIp)));
      if (!gateway) {
        return this.block(
          source.id,
          `On-premises has no route to ${formatIp(flow.dstIp)}`,
          'Gateways advertise their own VNet plus peered VNets that use them (gateway transit + use remote gateways).'
        );
      }
      if (gateway.id !== tunnelNva?.id || at.id === source.id) {
        this.visit(gateway.id);
        this.hops.push({ nodeId: gateway.id, status: 'ok', title: `Enters Azure through ${gateway.name}` });
        at = gateway;
      }
    } else {
      if (!source.subnetId) return this.block(source.id, `${source.name} is not inside a subnet`);
      if (!this.egressFilter(source)) return this.block(this.blockedAt, `Blocked leaving ${source.name}`);
    }

    for (let step = 0; step < MAX_STEPS; step++) {
      const subnet = at.subnetId ? topo.subnets.get(at.subnetId) : undefined;
      const vnet = subnet ? topo.vnets.get(subnet.vnetId) : undefined;
      if (!subnet || !vnet) return this.block(at.id, `${at.name} is not inside a subnet`);

      const routes = effectiveRoutes(topo, subnet);
      const route = lookupRoute(routes, flow.dstIp);
      if (!route) return this.block(at.id, `No route in ${subnet.name}`);
      const hopLabel =
        route.nextHopType === 'VirtualAppliance' && route.nextHopIp !== undefined
          ? `VirtualAppliance ${formatIp(route.nextHopIp)}`
          : route.nextHopType === 'VirtualHub'
            ? `Virtual WAN hub ${this.name(route.hubId)}`
            : route.nextHopType;
      this.hops.push({
        nodeId: at.id,
        status: 'info',
        title: `Route lookup in ${subnet.name}: ${route.prefix.text} → ${hopLabel}`,
        detail: `${route.source === 'User' ? 'User-defined route' : route.source === 'VirtualNetworkGateway' ? 'BGP route' : 'System route'} ${route.name}`,
      });
      const ecmp = ecmpSet(routes, route);
      if (ecmp.length > 1 && route.bgpPeerId) {
        this.hops.push({
          nodeId: at.id,
          status: 'info',
          title: `ECMP across ${ecmp.length} NVAs; following ${this.name(route.bgpPeerId)}`,
          detail: 'Azure hashes each flow to one of them. Stateful NVAs need SNAT or symmetric hashing to keep replies on the same NVA.',
        });
      }

      switch (route.nextHopType) {
        case 'None': {
          // Point at a Route Server in a peered VNet that knows the prefix but isn't used by this VNet.
          const missedRouteServer = vnet.peerings
            .filter((peering) => !peering.usesRemoteGateway)
            .map((peering) => topo.vnets.get(peering.remoteVnetId))
            .map((remote) => (remote?.routeServerId ? topo.routeServers.get(remote.routeServerId) : undefined))
            .find((rs) => rs && routeServerRoutes(topo, rs).some((r) => cidrContainsIp(r.prefix, flow.dstIp)));
          const detail = missedRouteServer
            ? `${missedRouteServer.name} in a peered VNet learned this range, but ${vnet.name}'s peering doesn't use the remote gateway or Route Server, so the route isn't programmed here.`
            : route.source === 'Default'
              ? 'No VNet, peering or gateway route covers this private destination.'
              : undefined;
          return this.block(at.id, 'Dropped: next hop is None', detail);
        }

        case 'Internet': {
          if (isPrivateIp(flow.dstIp)) {
            return this.block(at.id, 'Dropped: private destination routed to Internet');
          }
          if (this.opts.replyVia && !forwardedByAppliance) {
            this.visit(this.opts.replyVia);
            this.hops.push({ nodeId: this.opts.replyVia, status: 'ok', title: `Reply returns through ${this.name(this.opts.replyVia)}` });
          } else if (at.kind === 'firewall') {
            this.hops.push({ nodeId: at.id, status: 'ok', title: `SNAT to ${at.name} public IP` });
          } else if (subnet.natGatewayId) {
            this.hops.push({ nodeId: subnet.natGatewayId, status: 'ok', title: `SNAT through NAT gateway ${this.name(subnet.natGatewayId)}` });
            this.visit(subnet.natGatewayId);
          } else if (at.publicIp) {
            this.hops.push({ nodeId: at.id, status: 'ok', title: `Leaves through ${at.name}'s public IP` });
          } else if (at.outboundLbId) {
            this.visit(at.outboundLbId);
            this.hops.push({ nodeId: at.outboundLbId, status: 'ok', title: `SNAT through ${this.name(at.outboundLbId)} outbound rule` });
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
          if (destination?.kind === 'loadBalancer' && !destination.vnetId && destination.ip === flow.dstIp) {
            return this.arrive(destination);
          }
          if (destination?.kind === 'internet') this.visit(destination.id);
          this.hops.push({ nodeId: destination?.id, status: 'ok', title: `Delivered to ${formatIp(flow.dstIp)} on the internet` });
          this.deliveredTo = destination?.id;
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
          this.deliveredTo = site.id;
          return this.result(true);
        }

        case 'VirtualHub': {
          const hub = route.hubId ? topo.hubs.get(route.hubId) : undefined;
          if (!hub) return this.block(at.id, 'Hub route without a hub');
          return this.throughHub(hub);
        }

        case 'VirtualAppliance': {
          if (route.nextHopIp === undefined) return this.block(at.id, 'User route has no next hop IP');
          const reachable = new Set([vnet.id, ...vnet.peerings.map((p) => p.remoteVnetId)]);
          let appliance = findEndpointByIp(topo, route.nextHopIp, reachable);
          if (appliance?.kind === 'loadBalancer') {
            // Internal load balancer in front of NVAs (typically an HA ports rule).
            const lb = appliance;
            this.visit(lb.id);
            const rule = this.matchLbRule(lb);
            if (!rule) {
              return this.block(lb.id, `${lb.name} has no rule for this traffic`, 'Put an HA ports rule on the internal load balancer to send all flows to the NVAs.');
            }
            this.hops.push({ nodeId: lb.id, status: 'ok', title: `${lb.name} load-balances to its NVAs (${rule.protocol === 'All' ? 'HA ports' : `rule ${rule.name}`})` });
            const healthy = this.probe(lb, rule.protocol === 'All' ? flow.port : rule.backendPort, true);
            if (healthy.length === 0) return this.block(lb.id, `${lb.name} has no healthy NVA to forward to`);
            appliance = healthy[0];
            this.hops.push({ nodeId: appliance.id, status: 'info', title: `Hashed to ${appliance.name}`, detail: 'Both directions of a flow hash to the same NVA, so stateful inspection stays symmetric.' });
          }
          if (!appliance) {
            return this.block(
              at.id,
              `Black hole: nothing owns next hop ${formatIp(route.nextHopIp)}`,
              'The route points at an IP that is not assigned to an appliance in this VNet or a peered VNet. Traffic is dropped.'
            );
          }
          if (appliance.id === at.id || visitedAppliances.has(appliance.id)) {
            return this.block(
              appliance.id,
              `Routing loop through ${appliance.name}`,
              route.bgpPeerId === appliance.id
                ? `${appliance.name} receives the route it advertised through Route Server, so its own subnet sends the traffic back to it. Add a UDR on the NVA subnet (for example 0.0.0.0/0 → Internet) to break the loop.`
                : undefined
            );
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
            this.deliveredTo = appliance.id;
            return this.result(true);
          }
          if (appliance.kind === 'nva' && !this.egressFilter(appliance)) {
            return this.block(this.blockedAt, `Blocked leaving ${appliance.name}`);
          }
          const owned = appliance.bgpPrefixes.find((p) => p.prefix > 0 && cidrContainsIp(p, flow.dstIp));
          if (appliance.kind === 'nva' && owned) {
            const site = [...topo.endpoints.values()].find((e) => e.kind === 'onPremises' && e.prefixes.some((p) => cidrContainsIp(p, flow.dstIp)));
            if (site) this.visit(site.id);
            this.hops.push({
              nodeId: site?.id ?? appliance.id,
              status: 'ok',
              title: `${appliance.name} carries it over its own tunnel${site ? ` to ${site.name}` : ''}`,
              detail: `It advertises ${owned.text}, so it owns the path beyond Azure.`,
            });
            this.deliveredTo = site?.id ?? appliance.id;
            return this.result(true);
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

function joinPaths(first: PathResult, second: PathResult): PathResult {
  const nodeIds = [...first.nodeIds];
  for (const id of second.nodeIds) if (nodeIds[nodeIds.length - 1] !== id) nodeIds.push(id);
  return {
    hops: [...first.hops, ...second.hops],
    nodeIds,
    delivered: first.delivered && second.delivered,
    blockedAt: first.blockedAt ?? second.blockedAt,
    statefulAppliances: [...first.statefulAppliances, ...second.statefulAppliances],
  };
}

/** Walks the reply from whoever actually received the request back to the source. */
function replyPath(topo: Topology, walker: Walker, source: TEndpoint, destination: TEndpoint, flow: Flow): PathResult {
  const reply = (from: TEndpoint, srcIp: number, dstIp: number, to: string, replyVia?: string) =>
    new Walker(topo, { srcIp, dstIp, protocol: flow.protocol, port: flow.port }, { evaluateRules: false, destinationId: to, replyVia }).walk(from);

  if (walker.proxy) {
    const gateway = topo.endpoints.get(walker.proxy.gatewayId) as TEndpoint;
    const backend = topo.endpoints.get(walker.proxy.backendId) as TEndpoint;
    const toGateway = reply(backend, walker.proxy.backendFlow.dstIp, walker.proxy.backendFlow.srcIp, gateway.id);
    if (!toGateway.delivered) return toGateway;
    return joinPaths(toGateway, reply(gateway, gateway.ip as number, flow.srcIp, source.id));
  }
  const receiver = (walker.deliveredTo && topo.endpoints.get(walker.deliveredTo)) || destination;
  return reply(receiver, receiver.ip ?? flow.dstIp, flow.srcIp, source.id, walker.inboundVia);
}

export function traceFlow(topo: Topology, request: TraceRequest): TraceResult {
  const source = topo.endpoints.get(request.sourceId);
  if (source && request.destinationName !== undefined) {
    const answer = resolveName(topo, source, request.destinationName, (fromId, toId) => {
      const dns = traceFlow(topo, { sourceId: fromId, destinationId: toId, protocol: 'UDP', port: 53 });
      return { ok: dns.verdict === 'allowed', reason: dns.headline };
    });
    if (answer.error || answer.ip === undefined) {
      const hops: Hop[] = [...answer.hops, { nodeId: source.id, status: 'blocked', title: answer.error?.title ?? 'Name not resolved', detail: answer.error?.detail }];
      return {
        verdict: 'blocked',
        headline: answer.error?.title ?? 'Name not resolved',
        forward: { hops, nodeIds: [source.id], delivered: false, blockedAt: source.id, statefulAppliances: [] },
        notes: [],
      };
    }
    const owner = findAnyEndpointByIp(topo, answer.ip);
    if (!owner) {
      return { verdict: 'blocked', headline: `${request.destinationName} resolves to ${formatIp(answer.ip)}, which nothing on the canvas owns`, notes: answer.hops };
    }
    const result = traceFlow(topo, { ...request, destinationName: undefined, destinationId: owner.id });
    if (result.forward) result.forward = { ...result.forward, hops: [...answer.hops, ...result.forward.hops] };
    return result;
  }
  const destination = topo.endpoints.get(request.destinationId);
  if (!source || !destination) return { verdict: 'invalid', headline: 'Pick a source and a destination.', notes: [] };
  if (source.id === destination.id) return { verdict: 'invalid', headline: 'Source and destination are the same resource.', notes: [] };
  if (source.ip === null) return { verdict: 'invalid', headline: `${source.name} has no valid IP address.`, notes: [] };
  if (destination.ip === null) return { verdict: 'invalid', headline: `${destination.name} has no valid IP address.`, notes: [] };
  if (source.kind === 'internet' && destination.kind === 'internet') {
    return { verdict: 'invalid', headline: 'Both ends are on the internet; nothing in Azure to simulate.', notes: [] };
  }

  const flow: Flow = { srcIp: source.ip, dstIp: destination.ip, protocol: request.protocol, port: request.port };
  const walker = new Walker(topo, flow, { evaluateRules: true, destinationId: destination.id });
  const forward = walker.walk(source);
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

  const ret = replyPath(topo, walker, source, destination, flow);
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
