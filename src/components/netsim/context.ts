import { createContext, useContext, useSyncExternalStore } from 'react';
import type { ColorId } from '@/lib/netsim/types';
import type { Severity } from '@/lib/netsim/validate';

export type TraceMark = 'source' | 'destination' | 'path' | 'blocked' | 'return';

export interface Attachment {
  id: string;
  /** The association edge, so it can be removed from the badge. */
  edgeId: string;
  kind: 'nsg' | 'routeTable' | 'natGateway';
  name: string;
}

/** Canvas state that nodes and edges read. */
export interface SimState {
  /** Trace highlight per node id. */
  traceMarks: Map<string, TraceMark>;
  /** Worst issue severity per node id. */
  issueLevels: Map<string, Severity>;
  /** NSG / route table / NAT attached to a subnet or NIC. */
  attachments: Map<string, Attachment[]>;
  /** Node currently being renamed inline. */
  renamingId: string | null;
  hoveredEdgeId: string | null;
  /** Node choosing what to link to, while link mode is active. */
  linkSourceId: string | null;
  linkTargetIds: Set<string>;
  /** Containers that are collapsed, with how many resources they hide. */
  collapsed: Map<string, CollapsedSummary>;
}

export interface CollapsedSummary {
  subnets: number;
  resources: number;
  /** Resource counts by kind, most common first. */
  kinds: [string, number][];
}

export interface SimActions {
  startRename: (id: string) => void;
  rename: (id: string, name: string | null) => void;
  removeEdge: (id: string) => void;
  removeNode: (id: string) => void;
  setColor: (id: string, color: ColorId) => void;
  setHoveredEdge: (id: string | null) => void;
  /** Whether the node can still be linked to something (it gets a + on hover). Evaluated lazily. */
  canLink: (id: string) => boolean;
  startLink: (id: string) => void;
  toggleCollapse: (id: string) => void;
}

const noop = () => {};

const EMPTY_STATE: SimState = {
  traceMarks: new Map(),
  issueLevels: new Map(),
  attachments: new Map(),
  renamingId: null,
  hoveredEdgeId: null,
  linkSourceId: null,
  linkTargetIds: new Set(),
  collapsed: new Map(),
};

/**
 * A tiny external store. Nodes subscribe with selectors (`useSimSelect`), so a
 * change re-renders only the nodes whose selected value changed. With a single
 * React context every node re-rendered on every hover, which does not scale to
 * thousands of nodes.
 */
export class SimStore {
  state: SimState = EMPTY_STATE;
  private listeners = new Set<() => void>();
  /** Latest implementations; `actions` stays the same object so it never triggers renders. */
  impl: SimActions = {
    startRename: noop,
    rename: noop,
    removeEdge: noop,
    removeNode: noop,
    setColor: noop,
    setHoveredEdge: noop,
    canLink: () => false,
    startLink: noop,
    toggleCollapse: noop,
  };
  readonly actions: SimActions = {
    startRename: (id) => this.impl.startRename(id),
    rename: (id, name) => this.impl.rename(id, name),
    removeEdge: (id) => this.impl.removeEdge(id),
    removeNode: (id) => this.impl.removeNode(id),
    setColor: (id, color) => this.impl.setColor(id, color),
    setHoveredEdge: (id) => this.impl.setHoveredEdge(id),
    canLink: (id) => this.impl.canLink(id),
    startLink: (id) => this.impl.startLink(id),
    toggleCollapse: (id) => this.impl.toggleCollapse(id),
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  set(patch: Partial<SimState>) {
    let changed = false;
    for (const key of Object.keys(patch) as (keyof SimState)[]) {
      if (this.state[key] !== patch[key]) changed = true;
    }
    if (!changed) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}

export const SimContext = createContext<SimStore>(new SimStore());

/** Reads one slice of the canvas state. Return primitives or stable references from `selector`. */
export function useSimSelect<T>(selector: (state: SimState) => T): T {
  const store = useContext(SimContext);
  const get = () => selector(store.state);
  return useSyncExternalStore(store.subscribe, get, get);
}

export const useSimActions = () => useContext(SimContext).actions;
