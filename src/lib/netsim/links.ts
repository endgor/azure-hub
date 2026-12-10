import { inferEdge } from './catalog';
import type { EdgeKind, ResourceKind } from './types';

interface NodeLike {
  id: string;
  type?: string;
}

interface EdgeLike {
  source: string;
  target: string;
  type?: string;
}

export interface LinkTarget {
  id: string;
  kind: EdgeKind;
}

/**
 * Resources that `sourceId` can still be linked to.
 *
 * Azure limits sit on the holder side: a subnet takes one NSG, one route table and
 * one NAT gateway, and a NIC takes one NSG. The attachable resource itself can be
 * associated with many subnets. Pairs that are already linked are left out, so a
 * resource with nothing left to link returns an empty list.
 */
/** Existing connections, indexed so a link check doesn't scan every edge. Build once per structural change. */
export interface LinkIndex {
  byId: Map<string, NodeLike>;
  /** `kind|a|b` for both directions of every edge. */
  pairs: Set<string>;
  /** Virtual networks already connected to a Virtual WAN hub. */
  hubConnected: Set<string>;
  /** `target|attachableKind` for every association. */
  slots: Set<string>;
}

export function buildLinkIndex(nodes: NodeLike[], edges: EdgeLike[]): LinkIndex {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const pairs = new Set<string>();
  const hubConnected = new Set<string>();
  const slots = new Set<string>();
  for (const edge of edges) {
    pairs.add(`${edge.type}|${edge.source}|${edge.target}`);
    pairs.add(`${edge.type}|${edge.target}|${edge.source}`);
    if (edge.type === 'hubConnection') hubConnected.add(edge.target);
    if (edge.type === 'association') slots.add(`${edge.target}|${byId.get(edge.source)?.type}`);
  }
  return { byId, pairs, hubConnected, slots };
}

export function linkTargets(
  nodes: NodeLike[],
  edges: EdgeLike[],
  sourceId: string,
  index: LinkIndex = buildLinkIndex(nodes, edges),
  limit = Infinity
): LinkTarget[] {
  const source = index.byId.get(sourceId);
  if (!source?.type) return [];
  const result: LinkTarget[] = [];

  for (const node of nodes) {
    if (node.id === sourceId || !node.type) continue;
    const inferred = inferEdge(source.type as ResourceKind, node.type as ResourceKind);
    if ('error' in inferred) continue;
    const [from, to] = inferred.swap ? [node, source] : [source, node];

    if (index.pairs.has(`${inferred.kind}|${from.id}|${to.id}`)) continue;

    // A virtual network connects to at most one Virtual WAN hub.
    if (inferred.kind === 'hubConnection' && index.hubConnected.has(to.id)) continue;

    // A subnet or NIC holds one NSG, one route table and one NAT gateway.
    if (inferred.kind === 'association' && index.slots.has(`${to.id}|${from.type}`)) continue;

    result.push({ id: node.id, kind: inferred.kind });
    if (result.length >= limit) break;
  }
  return result;
}
