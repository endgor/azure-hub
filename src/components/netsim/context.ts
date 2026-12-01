import { createContext, useContext } from 'react';
import type { Severity } from '@/lib/netsim/validate';

export type TraceMark = 'source' | 'destination' | 'path' | 'blocked' | 'return';

export interface Attachment {
  id: string;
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
}

export const SimContext = createContext<SimContextValue>({
  traceMarks: new Map(),
  issueLevels: new Map(),
  attachments: new Map(),
  renamingId: null,
  startRename: () => {},
  rename: () => {},
});

export const useSim = () => useContext(SimContext);
