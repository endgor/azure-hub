import { CATALOG, IP_KINDS } from './catalog';
import { cidrsOverlap, formatIp, nextFreeIp, parseCidr, parseIp, type Cidr } from './ip';
import type { DataByKind, ResourceKind } from './types';

/** Structural node shape shared by design nodes and React Flow nodes. */
export interface NodeLike {
  id: string;
  type?: string;
  parentId?: string;
  data: unknown;
}

const field = (node: NodeLike, key: string): unknown => (node.data as Record<string, unknown>)[key];

export function newId(kind: string): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${kind}-${Date.now().toString(36)}${random}`;
}

export function uniqueName(nodes: NodeLike[], prefix: string): string {
  const taken = new Set(nodes.map((node) => String(field(node, 'name') ?? '').toLowerCase()));
  for (let i = 1; ; i++) {
    const candidate = `${prefix}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Default prefix length per special subnet. */
export const SPECIAL_SUBNET_PREFIX: Record<string, number> = {
  AzureFirewallSubnet: 26,
  GatewaySubnet: 27,
  AzureBastionSubnet: 26,
  RouteServerSubnet: 26,
};

/** Finds the first free block of `/prefix` inside the VNet's address spaces. */
export function suggestSubnetCidr(nodes: NodeLike[], vnetId: string, prefix = 24): string {
  const vnet = nodes.find((node) => node.id === vnetId);
  const spaces = ((vnet ? (field(vnet, 'addressSpaces') as string[]) : undefined) ?? []).map((s) => parseCidr(s)).filter((s): s is Cidr => s !== null);
  const taken = nodes
    .filter((node) => node.type === 'subnet' && node.parentId === vnetId)
    .map((node) => parseCidr(String(field(node, 'cidr') ?? '')))
    .filter((c): c is Cidr => c !== null);
  for (const space of spaces) {
    const size = 2 ** (32 - Math.max(prefix, space.prefix));
    const count = 2 ** (Math.max(prefix, space.prefix) - space.prefix);
    for (let i = 0; i < Math.min(count, 4096); i++) {
      const candidate = parseCidr(`${formatIp((space.base + i * size) >>> 0)}/${Math.max(prefix, space.prefix)}`)!;
      if (!taken.some((t) => cidrsOverlap(t, candidate))) return candidate.text;
    }
  }
  return spaces[0]?.text ?? '10.0.0.0/24';
}

/** Allocates the next free IP in a subnet, ignoring `excludeId`'s current IP. */
export function allocateIp(nodes: NodeLike[], subnetId: string, excludeId?: string): string {
  const subnet = nodes.find((node) => node.id === subnetId);
  const cidr = subnet ? parseCidr(String(field(subnet, 'cidr') ?? '')) : null;
  if (!cidr) return '';
  const taken = nodes
    .filter((node) => node.parentId === subnetId && node.id !== excludeId && IP_KINDS.includes(node.type as ResourceKind))
    .map((node) => parseIp(String(field(node, 'privateIp') ?? '')))
    .filter((ip): ip is number => ip !== null);
  const ip = nextFreeIp(cidr, taken);
  return ip === null ? '' : formatIp(ip);
}

export function defaultData<K extends ResourceKind>(kind: K, nodes: NodeLike[]): DataByKind[K] {
  const entry = CATALOG[kind];
  return { name: uniqueName(nodes, entry.namePrefix), ...entry.defaults() } as DataByKind[K];
}

/** Depth of a node in the parent chain (0 = root). */
export function depthOf(nodes: NodeLike[], id: string, byId: Map<string, NodeLike> = new Map(nodes.map((node) => [node.id, node]))): number {
  let depth = 0;
  let current = byId.get(id);
  while (current?.parentId && depth < 10) {
    depth++;
    current = byId.get(current.parentId);
  }
  return depth;
}

/** React Flow requires parents to come before their children. */
export function sortParentsFirst<T extends NodeLike>(nodes: T[]): T[] {
  const byId = new Map<string, NodeLike>(nodes.map((node) => [node.id, node]));
  const depth = new Map(nodes.map((node) => [node.id, depthOf(nodes, node.id, byId)]));
  return [...nodes].sort((a, b) => (depth.get(a.id) ?? 0) - (depth.get(b.id) ?? 0));
}

/** All descendants of a node. */
export function descendantsOf(nodes: NodeLike[], id: string): Set<string> {
  const result = new Set<string>();
  let frontier = new Set([id]);
  while (frontier.size > 0) {
    const next = new Set<string>();
    for (const node of nodes) {
      if (node.parentId && frontier.has(node.parentId) && !result.has(node.id)) {
        result.add(node.id);
        next.add(node.id);
      }
    }
    frontier = next;
  }
  return result;
}
