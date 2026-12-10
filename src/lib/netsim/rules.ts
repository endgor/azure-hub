import { cidrContainsIp, isPrivateIp, parseCidr, type Cidr } from './ip';
import { gatewayRoutesForVnet } from './routes';
import type { Topology } from './topology';
import type { FirewallRule, NsgRule, Protocol } from './types';

export interface Flow {
  srcIp: number;
  dstIp: number;
  protocol: Exclude<Protocol, 'Any'>;
  /** Destination port; ignored for ICMP. */
  port: number;
}

export const AZURE_LB_IP = '168.63.129.16';
const AZURE_LB_UINT = (parseCidr(AZURE_LB_IP) as Cidr).base;

export const DEFAULT_NSG_RULES: NsgRule[] = [
  { id: 'default-in-vnet', name: 'AllowVnetInBound', priority: 65000, direction: 'Inbound', access: 'Allow', protocol: 'Any', source: 'VirtualNetwork', destination: 'VirtualNetwork', destinationPorts: '*' },
  { id: 'default-in-lb', name: 'AllowAzureLoadBalancerInBound', priority: 65001, direction: 'Inbound', access: 'Allow', protocol: 'Any', source: 'AzureLoadBalancer', destination: '*', destinationPorts: '*' },
  { id: 'default-in-deny', name: 'DenyAllInBound', priority: 65500, direction: 'Inbound', access: 'Deny', protocol: 'Any', source: '*', destination: '*', destinationPorts: '*' },
  { id: 'default-out-vnet', name: 'AllowVnetOutBound', priority: 65000, direction: 'Outbound', access: 'Allow', protocol: 'Any', source: 'VirtualNetwork', destination: 'VirtualNetwork', destinationPorts: '*' },
  { id: 'default-out-inet', name: 'AllowInternetOutBound', priority: 65001, direction: 'Outbound', access: 'Allow', protocol: 'Any', source: '*', destination: 'Internet', destinationPorts: '*' },
  { id: 'default-out-deny', name: 'DenyAllOutBound', priority: 65500, direction: 'Outbound', access: 'Deny', protocol: 'Any', source: '*', destination: '*', destinationPorts: '*' },
];

/**
 * Prefixes covered by the `VirtualNetwork` service tag for resources in a subnet:
 * own address space, peered VNets, connected on-premises ranges, and prefixes used in
 * user-defined routes (so a 0.0.0.0/0 UDR makes the tag match everything — a real gotcha).
 */
export function virtualNetworkTag(topo: Topology, subnetId: string): Cidr[] {
  const subnet = topo.subnets.get(subnetId);
  const vnet = subnet ? topo.vnets.get(subnet.vnetId) : undefined;
  if (!subnet || !vnet) return [];
  const result = [...vnet.spaces];
  for (const peering of vnet.peerings) result.push(...(topo.vnets.get(peering.remoteVnetId)?.spaces ?? []));
  result.push(...gatewayRoutesForVnet(topo, vnet.id).map((route) => route.prefix));
  const routeTable = subnet.routeTableId ? topo.routeTables.get(subnet.routeTableId) : undefined;
  for (const route of routeTable?.routes ?? []) {
    const prefix = parseCidr(route.prefix);
    if (prefix) result.push(prefix);
  }
  return result;
}

export interface AddressContext {
  vnetTag: Cidr[];
}

export function addressMatches(expression: string, ip: number, ctx: AddressContext): boolean {
  return expression
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .some((part) => {
      const lower = part.toLowerCase();
      if (lower === '*' || lower === 'any') return true;
      if (lower === 'virtualnetwork') return ctx.vnetTag.some((cidr) => cidrContainsIp(cidr, ip));
      if (lower === 'internet') {
        // 168.63.129.16 (health probes, DNS) is a platform address, not part of the Internet tag.
        return !isPrivateIp(ip) && ip !== AZURE_LB_UINT && !ctx.vnetTag.some((cidr) => cidrContainsIp(cidr, ip));
      }
      if (lower === 'azureloadbalancer') return part === AZURE_LB_IP || cidrContainsIp(parseCidr(AZURE_LB_IP) as Cidr, ip);
      const cidr = parseCidr(part);
      return cidr ? cidrContainsIp(cidr, ip) : false;
    });
}

export function portMatches(expression: string, port: number): boolean {
  return expression
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .some((part) => {
      if (part === '*' || part.toLowerCase() === 'any') return true;
      const range = /^(\d+)\s*-\s*(\d+)$/.exec(part);
      if (range) return port >= Number(range[1]) && port <= Number(range[2]);
      return /^\d+$/.test(part) && Number(part) === port;
    });
}

function protocolMatches(ruleProtocol: Protocol, flow: Flow): boolean {
  return ruleProtocol === 'Any' || ruleProtocol === flow.protocol;
}

function ruleMatches(
  rule: { protocol: Protocol; source: string; destination: string; destinationPorts: string },
  flow: Flow,
  ctx: AddressContext
): boolean {
  return (
    protocolMatches(rule.protocol, flow) &&
    addressMatches(rule.source, flow.srcIp, ctx) &&
    addressMatches(rule.destination, flow.dstIp, ctx) &&
    (flow.protocol === 'ICMP' || portMatches(rule.destinationPorts, flow.port))
  );
}

export interface RuleVerdict {
  allowed: boolean;
  ruleName: string;
  priority: number;
  isDefault: boolean;
}

export function evaluateNsg(
  rules: NsgRule[],
  direction: 'Inbound' | 'Outbound',
  flow: Flow,
  ctx: AddressContext
): RuleVerdict {
  const custom = rules
    .filter((rule) => rule.direction === direction)
    .sort((a, b) => a.priority - b.priority);
  const defaults = DEFAULT_NSG_RULES.filter((rule) => rule.direction === direction);
  for (const rule of custom) {
    if (ruleMatches(rule, flow, ctx)) {
      return { allowed: rule.access === 'Allow', ruleName: rule.name, priority: rule.priority, isDefault: false };
    }
  }
  for (const rule of defaults) {
    if (ruleMatches(rule, flow, ctx)) {
      return { allowed: rule.access === 'Allow', ruleName: rule.name, priority: rule.priority, isDefault: true };
    }
  }
  return { allowed: false, ruleName: 'DenyAll', priority: 65500, isDefault: true };
}

export function evaluateFirewall(rules: FirewallRule[], flow: Flow, ctx: AddressContext): RuleVerdict {
  const sorted = [...rules].sort((a, b) => a.priority - b.priority);
  for (const rule of sorted) {
    if (ruleMatches(rule, flow, ctx)) {
      return { allowed: rule.action === 'Allow', ruleName: rule.name, priority: rule.priority, isDefault: false };
    }
  }
  return { allowed: false, ruleName: 'Default deny (no rule matched)', priority: 0, isDefault: true };
}
