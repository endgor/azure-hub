import { createContext, useContext } from 'react';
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

export interface SimContextValue {
  /** Trace highlight per node id. */
  traceMarks: Map<string, TraceMark>;
  /** Worst issue severity per node id. */
  issueLevels: Map<string, Severity>;
  /** NSG / route table / NAT attached to a subnet or NIC. */
  attachments: Map<string, Attachment[]>;
  /** Node currently being renamed inline. */
  renamingId: string | null;
  startRename: (id: string) => void;
  rename: (id: string, name: string | null) => void;
  removeEdge: (id: string) => void;
  removeNode: (id: string) => void;
  setColor: (id: string, color: ColorId) => void;
  hoveredEdgeId: string | null;
  setHoveredEdge: (id: string | null) => void;
  /** Nodes that can still be linked to something (they get a + on hover). */
  linkable: Set<string>;
  /** Node choosing what to link to, while link mode is active. */
  linkSourceId: string | null;
  linkTargetIds: Set<string>;
  startLink: (id: string) => void;
}

export const SimContext = createContext<SimContextValue>({
  traceMarks: new Map(),
  issueLevels: new Map(),
  attachments: new Map(),
  renamingId: null,
  startRename: () => {},
  rename: () => {},
  removeEdge: () => {},
  removeNode: () => {},
  setColor: () => {},
  hoveredEdgeId: null,
  setHoveredEdge: () => {},
  linkable: new Set(),
  linkSourceId: null,
  linkTargetIds: new Set(),
  startLink: () => {},
});

export const useSim = () => useContext(SimContext);
