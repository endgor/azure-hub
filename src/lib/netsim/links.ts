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
export function linkTargets(nodes: NodeLike[], edges: EdgeLike[], sourceId: string): LinkTarget[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const source = byId.get(sourceId);
  if (!source?.type) return [];
  const result: LinkTarget[] = [];

  for (const node of nodes) {
    if (node.id === sourceId || !node.type) continue;
    const inferred = inferEdge(source.type as ResourceKind, node.type as ResourceKind);
    if ('error' in inferred) continue;
    const [from, to] = inferred.swap ? [node, source] : [source, node];

    const linked = edges.some(
      (edge) =>
        edge.type === inferred.kind &&
        ((edge.source === from.id && edge.target === to.id) || (edge.source === to.id && edge.target === from.id))
    );
    if (linked) continue;

    // A virtual network connects to at most one Virtual WAN hub.
    if (inferred.kind === 'hubConnection' && edges.some((edge) => edge.type === 'hubConnection' && edge.target === to.id)) continue;

    if (inferred.kind === 'association') {
      const slotTaken = edges.some(
        (edge) => edge.type === 'association' && edge.target === to.id && byId.get(edge.source)?.type === from.type
      );
      if (slotTaken) continue;
    }
    result.push({ id: node.id, kind: inferred.kind });
  }
  return result;
}
