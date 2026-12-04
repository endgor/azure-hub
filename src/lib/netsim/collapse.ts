import type { ResourceKind } from './types';

/**
 * Collapsing VNets and subnets. A collapsed container shrinks to a summary box
 * and hides everything inside it; the simulation still uses the hidden
 * resources. Neighbours move aside (or close up) so the layout keeps its shape:
 * expanding a VNet in a grid pushes the rest of its row right and the rows
 * below down, and collapsing it pulls them back.
 */

export interface CollapsibleNode {
  id: string;
  type?: string;
  parentId?: string;
  position: { x: number; y: number };
  width?: number | null;
  height?: number | null;
  measured?: { width?: number; height?: number };
  hidden?: boolean;
  data: Record<string, unknown>;
}

export const COLLAPSIBLE: ResourceKind[] = ['vnet', 'subnet'];
export const COLLAPSED_SIZE: Record<'vnet' | 'subnet', { width: number; height: number }> = {
  vnet: { width: 340, height: 132 },
  subnet: { width: 250, height: 112 },
};

interface Size {
  width: number;
  height: number;
}

const sizeOf = (node: CollapsibleNode): Size => ({
  width: node.width ?? node.measured?.width ?? 0,
  height: node.height ?? node.measured?.height ?? 0,
});

export const isCollapsed = (node: { data: Record<string, unknown> } | undefined) => Boolean(node?.data.collapsed);

function childrenIndex<T extends CollapsibleNode>(nodes: T[]): Map<string, T[]> {
  const children = new Map<string, T[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId);
    if (list) list.push(node);
    else children.set(node.parentId, [node]);
  }
  return children;
}

export interface AssociationLike {
  type?: string;
  source: string;
  target: string;
}

const ATTACHABLE = new Set(['nsg', 'routeTable', 'natGateway']);

/**
 * Sets `hidden` on every node inside a collapsed container, and on NSGs, route tables
 * and NAT gateways whose subnets and NICs are all hidden (they still show as badges).
 * Keeps object identity where nothing changes.
 */
export function applyCollapsedVisibility<T extends CollapsibleNode>(nodes: T[], edges: AssociationLike[] = []): T[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const hiddenCache = new Map<string, boolean>();
  const isHidden = (node: T): boolean => {
    const cached = hiddenCache.get(node.id);
    if (cached !== undefined) return cached;
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    const result = parent ? isCollapsed(parent) || isHidden(parent) : false;
    hiddenCache.set(node.id, result);
    return result;
  };
  const targets = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.type !== 'association') continue;
    const list = targets.get(edge.source);
    if (list) list.push(edge.target);
    else targets.set(edge.source, [edge.target]);
  }
  const attachableHidden = (node: T) => {
    const attached = targets.get(node.id);
    return Boolean(attached?.length) && attached!.every((id) => {
      const target = byId.get(id);
      return !target || isHidden(target);
    });
  };
  return nodes.map((node) => {
    const hidden = isHidden(node) || (ATTACHABLE.has(node.type ?? '') && attachableHidden(node));
    return Boolean(node.hidden) === hidden ? node : { ...node, hidden };
  });
}

export interface Summary {
  subnets: number;
  resources: number;
  kinds: [string, number][];
}

/** What each collapsed container holds. */
export function collapsedSummaries(nodes: CollapsibleNode[]): Map<string, Summary> {
  const result = new Map<string, Summary>();
  const children = childrenIndex(nodes);
  for (const node of nodes) {
    if (!isCollapsed(node)) continue;
    const kinds = new Map<string, number>();
    let subnets = 0;
    let resources = 0;
    const stack = [...(children.get(node.id) ?? [])];
    while (stack.length) {
      const child = stack.pop()!;
      if (child.type === 'subnet') subnets++;
      else {
        resources++;
        kinds.set(child.type ?? '', (kinds.get(child.type ?? '') ?? 0) + 1);
      }
      stack.push(...(children.get(child.id) ?? []));
    }
    result.set(node.id, { subnets, resources, kinds: [...kinds.entries()].sort((a, b) => b[1] - a[1]) });
  }
  return result;
}

/** The node that represents `id` on screen: itself, or its outermost collapsed ancestor. */
export function visibleAncestor(byId: Map<string, CollapsibleNode>, id: string): string {
  let visible = id;
  let current = byId.get(id);
  while (current?.parentId) {
    const parent = byId.get(current.parentId);
    if (!parent) break;
    if (isCollapsed(parent)) visible = parent.id;
    current = parent;
  }
  return visible;
}

const EPS = 1;

/**
 * Resizes `id` to `next` and moves its siblings so nothing overlaps or leaves a hole:
 * siblings to the right within its row shift by the width change, and siblings below
 * the row shift by the change in the row's height. Then refits the parent the same way.
 */
function resize<T extends CollapsibleNode>(nodes: T[], id: string, next: Size): T[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const target = byId.get(id);
  if (!target) return nodes;
  const before = sizeOf(target);
  const dw = next.width - before.width;
  if (dw === 0 && next.height === before.height) return nodes;

  const top = target.position.y;
  const left = target.position.x;
  // The row is what sits beside the container before the change; anything below it moves as a block.
  const bandBottom = top + before.height;
  const siblings = nodes.filter((node) => node.id !== id && node.parentId === target.parentId && !node.hidden);
  const inBand = (node: T) => node.position.y < bandBottom - EPS && node.position.y + sizeOf(node).height > top + EPS;
  const band = siblings.filter(inBand);
  const rowBottom = (heightOfTarget: number) =>
    Math.max(top + heightOfTarget, ...band.map((node) => node.position.y + sizeOf(node).height));
  const dh = rowBottom(next.height) - rowBottom(before.height);
  const moved = new Map<string, { x: number; y: number }>();
  for (const node of siblings) {
    let { x, y } = node.position;
    if (inBand(node) && x >= left + before.width - EPS) x += dw;
    else if (!inBand(node) && y >= rowBottom(before.height) - EPS) y += dh;
    if (x !== node.position.x || y !== node.position.y) moved.set(node.id, { x, y });
  }

  let result = nodes.map((node) => {
    if (node.id === id) return { ...node, width: next.width, height: next.height };
    const position = moved.get(node.id);
    return position ? { ...node, position } : node;
  });

  // The parent grows or shrinks by however much its contents' extent changed.
  const parent = target.parentId ? byId.get(target.parentId) : undefined;
  if (parent) {
    const extent = (list: T[]) => {
      let right = 0;
      let bottom = 0;
      for (const node of list) {
        if (node.parentId !== parent.id || node.hidden) continue;
        const size = sizeOf(node);
        right = Math.max(right, node.position.x + size.width);
        bottom = Math.max(bottom, node.position.y + size.height);
      }
      return { right, bottom };
    };
    const old = extent(nodes);
    const now = extent(result);
    const parentSize = sizeOf(parent);
    if (!isCollapsed(parent) && (old.right !== now.right || old.bottom !== now.bottom)) {
      result = resize(result, parent.id, {
        width: Math.max(COLLAPSED_SIZE.vnet.width, parentSize.width + now.right - old.right),
        height: Math.max(COLLAPSED_SIZE.vnet.height, parentSize.height + now.bottom - old.bottom),
      });
    }
  }
  return result;
}

/** Collapses or expands a VNet or subnet. Returns a new node list. */
export function toggleCollapsed<T extends CollapsibleNode>(nodes: T[], id: string, edges: AssociationLike[] = []): T[] {
  const node = nodes.find((n) => n.id === id);
  if (!node || (node.type !== 'vnet' && node.type !== 'subnet')) return nodes;
  const collapsing = !isCollapsed(node);
  const current = sizeOf(node);
  const data = collapsing
    ? { ...node.data, collapsed: true, expandedSize: current }
    : (({ collapsed: _c, expandedSize: _e, ...rest }) => rest)(node.data as { collapsed?: boolean; expandedSize?: Size });
  const target = collapsing ? COLLAPSED_SIZE[node.type] : ((node.data.expandedSize as Size | undefined) ?? current);
  const withData = nodes.map((n) => (n.id === id ? { ...n, data } : n));
  return applyCollapsedVisibility(resize(withData, id, target), edges);
}

/** Collapses every VNet. Used when a design is too large to show in full. */
export function collapseAll<T extends CollapsibleNode>(nodes: T[], edges: AssociationLike[] = [], kind: 'vnet' | 'subnet' = 'vnet'): T[] {
  let result = nodes;
  for (const node of nodes) {
    if (node.type === kind && !isCollapsed(node)) result = toggleCollapsed(result, node.id, edges);
  }
  return result;
}
