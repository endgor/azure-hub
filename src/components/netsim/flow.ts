import { useRef } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { applyCollapsedVisibility } from '@/lib/netsim/collapse';
import { sortParentsFirst } from '@/lib/netsim/editor';
import {
  DESIGN_VERSION,
  type DataByKind,
  type Design,
  type DesignEdge,
  type DesignNode,
  type EdgeKind,
  type ResourceKind,
} from '@/lib/netsim/types';

export type FlowNode = Node<Record<string, unknown>, ResourceKind>;
export type FlowEdge = Edge<Record<string, unknown>, EdgeKind>;

export function dataOf<K extends ResourceKind>(node: { data: unknown }): DataByKind[K] {
  return node.data as DataByKind[K];
}

export const CONTAINER_KINDS: ResourceKind[] = ['vnet', 'subnet'];

export function toFlowNodes(design: Design): FlowNode[] {
  const nodes: FlowNode[] = sortParentsFirst(design.nodes).map((node) => ({
    id: node.id,
    type: node.type,
    parentId: node.parentId,
    position: node.position,
    ...(node.width && node.height ? { width: node.width, height: node.height } : {}),
    data: node.data as unknown as Record<string, unknown>,
    zIndex: node.type === 'vnet' ? 0 : node.type === 'subnet' ? 1 : 2,
  }));
  return applyCollapsedVisibility(nodes, design.edges);
}

export function toFlowEdges(design: Design): FlowEdge[] {
  return design.edges.map((edge) => ({
    id: edge.id,
    type: edge.type,
    source: edge.source,
    target: edge.target,
    data: edge.data as unknown as Record<string, unknown>,
    zIndex: edge.type === 'association' ? 3 : 4,
  }));
}

export function toDesign(name: string, nodes: FlowNode[], edges: FlowEdge[]): Design {
  return {
    version: DESIGN_VERSION,
    name,
    nodes: nodes.map(
      (node) =>
        ({
          id: node.id,
          type: node.type,
          ...(node.parentId ? { parentId: node.parentId } : {}),
          position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
          ...(CONTAINER_KINDS.includes(node.type as ResourceKind)
            ? {
                width: Math.round(node.width ?? node.measured?.width ?? 0) || undefined,
                height: Math.round(node.height ?? node.measured?.height ?? 0) || undefined,
              }
            : {}),
          data: node.data,
        }) as unknown as DesignNode
    ),
    edges: edges.map(
      (edge) =>
        ({
          id: edge.id,
          type: edge.type,
          source: edge.source,
          target: edge.target,
          data: edge.data ?? {},
        }) as DesignEdge
    ),
  };
}

function sameNodes(a: FlowNode[], b: FlowNode[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x !== y && (x.id !== y.id || x.type !== y.type || x.parentId !== y.parentId || x.data !== y.data)) return false;
  }
  return true;
}

function sameEdges(a: FlowEdge[], b: FlowEdge[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x !== y && (x.id !== y.id || x.type !== y.type || x.source !== y.source || x.target !== y.target || x.data !== y.data)) return false;
  }
  return true;
}

/**
 * A number that changes whenever something the simulation depends on changes
 * (ids, kinds, parents, data, connections) and stays put for moves, resizes and
 * selection. Edits always replace `data` objects, so comparing references is
 * enough and costs a pointer check per node, instead of serialising the design.
 */
export function useStructureRevision(nodes: FlowNode[], edges: FlowEdge[]): number {
  const state = useRef({ nodes: [] as FlowNode[], edges: [] as FlowEdge[], revision: 0 });
  const current = state.current;
  if (current.nodes !== nodes || current.edges !== edges) {
    if (!sameNodes(current.nodes, nodes) || !sameEdges(current.edges, edges)) current.revision++;
    current.nodes = nodes;
    current.edges = edges;
  }
  return current.revision;
}
