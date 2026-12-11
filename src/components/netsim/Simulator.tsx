import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import Link from 'next/link';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  ViewportPortal,
  type Connection,
  type EdgeChangeset,
  type NodeChangeset,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { ATTACHABLE_KINDS, CATALOG, IP_KINDS, inferEdge } from '@/lib/netsim/catalog';
import { colorOf } from '@/lib/netsim/colors';
import {
  SPECIAL_SUBNET_PREFIX,
  allocateIp,
  defaultData,
  descendantsOf,
  newId,
  sortParentsFirst,
  suggestSubnetCidr,
} from '@/lib/netsim/editor';
import { EXAMPLES, getExample, type SuggestedTrace } from '@/lib/netsim/examples';
import { cidrContainsIp, cidrsOverlap, parseCidr, parseIp } from '@/lib/netsim/ip';
import { deleteSaved, isDesign, listSaved, loadDraft, saveDraft, upsertSaved, type SavedDesign } from '@/lib/netsim/storage';
import { buildTopology } from '@/lib/netsim/topology';
import { generateBicep } from '@/lib/netsim/bicep';
import type { ImportResult } from '@/lib/netsim/azure/mapper';
import { decodeShareFragment, encodeShareFragment, hasShareFragment } from '@/lib/netsim/share';
import { copyToClipboard } from '@/lib/clipboard';
import { knownNames } from '@/lib/netsim/dns';
import { buildLinkIndex, linkTargets } from '@/lib/netsim/links';
import { collapsedSummaries, toggleCollapsed, visibleAncestor } from '@/lib/netsim/collapse';
import { traceFlow, type TraceRequest } from '@/lib/netsim/trace';
import type { ColorId, Design, EdgeKind, ResourceKind } from '@/lib/netsim/types';
import { validateDesign, type Severity } from '@/lib/netsim/validate';

import { SimContext, SimStore, type Attachment, type TraceMark } from './context';
import { EDGE_TYPES } from './edges';
import { CONTAINER_KINDS, toDesign, toFlowEdges, toFlowNodes, useStructureRevision, type FlowEdge, type FlowNode } from './flow';
import { AzureImportModal } from './AzureImport';
import { InspectPanel } from './InspectPanel';
import { NODE_TYPES } from './nodes';
import { DRAG_MIME, Palette } from './Palette';
import { PathOverlay } from './PathOverlay';
import { endpointOptions, IssuesPanel, RoutesPanel, SimulatePanel } from './ResultPanels';
import {
  ArrowLeftIcon,
  BookIcon,
  Button,
  CloudIcon,
  CodeIcon,
  CopyIcon,
  cx,
  DotsIcon,
  DownloadIcon,
  ExpandIcon,
  FileIcon,
  IconButton,
  KindIcon,
  Menu,
  MenuItem,
  Modal,
  PanelIcon,
  PlayIcon,
  PlusIcon,
  RedoIcon,
  SaveIcon,
  ShareIcon,
  TrashIcon,
  UndoIcon,
  UploadIcon,
} from './ui';

type Tab = 'inspect' | 'simulate' | 'routes' | 'issues';

interface Snapshot {
  nodes: FlowNode[];
  edges: FlowEdge[];
  name: string;
}

interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'success';
}

const RESOURCE_SIZE = CATALOG.vm.size;
const PAD = 20;
const HEADER = { vnet: 64, subnet: 48 };
const EMPTY_REQUEST: TraceRequest = { sourceId: '', destinationId: '', protocol: 'TCP', port: 443 };

function sizeOf(node: FlowNode) {
  const fallback = CATALOG[node.type as ResourceKind]?.size ?? RESOURCE_SIZE;
  return {
    width: node.width ?? node.measured?.width ?? fallback.width,
    height: node.height ?? node.measured?.height ?? fallback.height,
  };
}

/** Clamps a child inside its parent's content area and grows ancestors to fit. */
function growToFit(nodes: FlowNode[], childId: string): FlowNode[] {
  let result = nodes;
  let current = result.find((n) => n.id === childId);
  while (current?.parentId) {
    const parent = result.find((n) => n.id === current!.parentId);
    if (!parent) break;
    const header = HEADER[parent.type as 'vnet' | 'subnet'] ?? 40;
    const x = Math.max(12, current.position.x);
    const y = Math.max(header, current.position.y);
    if (x !== current.position.x || y !== current.position.y) {
      const id = current.id;
      result = result.map((n) => (n.id === id ? { ...n, position: { x, y } } : n));
    }
    const child = sizeOf(current);
    const parentSize = sizeOf(parent);
    const needWidth = x + child.width + PAD;
    const needHeight = y + child.height + PAD;
    if (needWidth > parentSize.width || needHeight > parentSize.height) {
      result = result.map((n) =>
        n.id === parent.id ? { ...n, width: Math.max(parentSize.width, needWidth), height: Math.max(parentSize.height, needHeight) } : n
      );
    }
    current = result.find((n) => n.id === parent.id);
  }
  return result;
}

/** Moves a new node until it no longer overlaps any sibling at the same level. */
function freeSpot(
  nodes: FlowNode[],
  parentId: string | undefined,
  position: { x: number; y: number },
  size: { width: number; height: number },
  direction: 'right' | 'down' = 'right'
) {
  const siblings = nodes.filter((n) => n.parentId === parentId);
  const pos = { ...position };
  for (let i = 0; i < 60; i++) {
    const hit = siblings.find((n) => {
      const s = sizeOf(n);
      return pos.x < n.position.x + s.width && pos.x + size.width > n.position.x && pos.y < n.position.y + s.height && pos.y + size.height > n.position.y;
    });
    if (!hit) break;
    if (direction === 'right') pos.x = hit.position.x + sizeOf(hit).width + 16;
    else pos.y = hit.position.y + sizeOf(hit).height + 16;
  }
  return pos;
}

function nextVnetSpace(nodes: FlowNode[]): string {
  const taken = nodes
    .filter((n) => n.type === 'vnet')
    .flatMap((n) => (n.data.addressSpaces as string[]) ?? [])
    .map((s) => parseCidr(s))
    .filter((c) => c !== null);
  for (let i = 0; i < 256; i++) {
    const candidate = parseCidr(`10.${i}.0.0/16`)!;
    if (!taken.some((t) => cidrsOverlap(t!, candidate))) return candidate.text;
  }
  return '10.0.0.0/16';
}

const EMPTY_SET = new Set<string>();

/** Dashed line from the linking resource to the pointer while choosing a target. */
function LinkPreview({ sourceId }: { sourceId: string }) {
  const rf = useReactFlow();
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const onMove = (event: PointerEvent) => setPointer(rf.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [rf]);
  const internal = rf.getInternalNode(sourceId);
  if (!internal || !pointer) return null;
  const { x, y } = internal.internals.positionAbsolute;
  const width = internal.measured.width ?? 0;
  const height = internal.measured.height ?? 0;
  const isContainer = internal.type === 'vnet' || internal.type === 'subnet';
  const from = { x: x + width / 2, y: isContainer ? y + height / 2 : y + 33 };
  return (
    <ViewportPortal>
      <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" style={{ zIndex: 1001 }} width={1} height={1}>
        <line x1={from.x} y1={from.y} x2={pointer.x} y2={pointer.y} stroke="#0ea5e9" strokeWidth={2} strokeDasharray="6 5" strokeLinecap="round" />
        <circle cx={pointer.x} cy={pointer.y} r={4} fill="#0ea5e9" stroke="#fff" strokeWidth={1.5} />
      </svg>
    </ViewportPortal>
  );
}

const EDGE_VERB: Record<EdgeKind, string> = {
  association: 'Detach',
  peering: 'Remove peering with',
  vpn: 'Disconnect VPN to',
  expressroute: 'Disconnect ExpressRoute to',
  backend: 'Remove from backend pool:',
  bgp: 'Remove BGP peering with',
  dnsLink: 'Unlink DNS zone from',
  zoneGroup: 'Remove zone group with',
  hubConnection: 'Disconnect hub from',
  hubSite: 'Disconnect hub from',
};

function CanvasMenu({
  menu,
  nodes,
  edges,
  onClose,
  onRename,
  onSettings,
  onRemoveEdge,
  onRemoveNode,
}: {
  menu: { x: number; y: number; nodeId?: string; edgeId?: string };
  nodes: FlowNode[];
  edges: FlowEdge[];
  onClose: () => void;
  onRename: (id: string) => void;
  onSettings: () => void;
  onRemoveEdge: (id: string) => void;
  onRemoveNode: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: menu.x, top: menu.y });

  useEffect(() => {
    const el = ref.current;
    if (el) {
      const { width, height } = el.getBoundingClientRect();
      setPosition({
        left: Math.min(menu.x, window.innerWidth - width - 8),
        top: Math.min(menu.y, window.innerHeight - height - 8),
      });
    }
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as globalThis.Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu, onClose]);

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const nameOf = (id: string) => String(byId.get(id)?.data.name ?? '?');
  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  let title = '';
  const items: { label: string; action: () => void; danger?: boolean }[] = [];
  if (menu.edgeId) {
    const edge = edges.find((e) => e.id === menu.edgeId);
    if (!edge) return null;
    const directed = edge.type !== 'peering' && edge.type !== 'vpn' && edge.type !== 'expressroute';
    const hasSettings = ['peering', 'vpn', 'expressroute', 'dnsLink', 'hubSite'].includes(edge.type as string);
    title = directed ? `${nameOf(edge.source)} → ${nameOf(edge.target)}` : `${nameOf(edge.source)} ↔ ${nameOf(edge.target)}`;
    if (hasSettings) items.push({ label: 'Edit settings', action: onSettings });
    items.push({
      label: edge.type === 'association' ? 'Detach' : edge.type === 'backend' ? 'Remove from backend pool' : 'Remove connection',
      action: () => onRemoveEdge(edge.id),
      danger: true,
    });
  } else if (menu.nodeId) {
    const node = byId.get(menu.nodeId);
    if (!node) return null;
    title = String(node.data.name);
    items.push({ label: 'Edit settings', action: onSettings });
    items.push({ label: 'Rename', action: () => onRename(node.id) });
    for (const edge of edges.filter((e) => e.source === node.id || e.target === node.id)) {
      const other = edge.source === node.id ? edge.target : edge.source;
      const label =
        edge.type === 'association'
          ? edge.source === node.id
            ? `Detach from ${nameOf(other)}`
            : `Detach ${nameOf(other)}`
          : edge.type === 'backend'
            ? edge.source === node.id
              ? `Remove ${nameOf(other)} from backend pool`
              : `Remove from ${nameOf(other)}’s backend pool`
            : `${EDGE_VERB[edge.type as EdgeKind]} ${nameOf(other)}`;
      items.push({ label, action: () => onRemoveEdge(edge.id) });
    }
    items.push({
      label: node.type === 'vnet' || node.type === 'subnet' ? 'Delete with contents' : 'Delete',
      action: () => onRemoveNode(node.id),
      danger: true,
    });
  }

  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-[90] w-60 rounded-2xl border border-slate-200/80 bg-white/95 p-1.5 shadow-[0_12px_40px_-12px_rgba(15,23,42,0.3)] backdrop-blur"
      style={position}
      onContextMenu={(event) => event.preventDefault()}
    >
      <p className="truncate px-3 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">{title}</p>
      {items.map((item, index) => (
        <button
          key={index}
          type="button"
          role="menuitem"
          onClick={run(item.action)}
          className={cx(
            'flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium transition',
            item.danger ? 'text-rose-600 hover:bg-rose-50' : 'text-slate-700 hover:bg-slate-100'
          )}
        >
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Longer links get cut off by chat apps and email clients. */
const SHARE_LINK_LIMIT = 32_000;

/** Above this many nodes the minimap is left out. */
const MINIMAP_LIMIT = 3000;

function SimulatorInner({ teaser = false }: { teaser?: boolean }) {
  const rf = useReactFlow<FlowNode, FlowEdge>();
  /** Canvas state nodes subscribe to (see SimStore). */
  const store = useMemo(() => new SimStore(), []);
  const [linkMode, setLinkMode] = useState<{ sourceId: string; targets: Set<string> } | null>(null);
  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [edges, setEdges] = useState<FlowEdge[]>([]);
  const [name, setName] = useState('Untitled network');
  const [savedId, setSavedId] = useState<string | undefined>();
  const [loaded, setLoaded] = useState(false);
  const [selection, setSelection] = useState<{ nodeId: string | null; edgeId: string | null }>({ nodeId: null, edgeId: null });
  const [tab, setTab] = useState<Tab>('inspect');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [request, setRequest] = useState<TraceRequest>(EMPTY_REQUEST);
  const [suggestions, setSuggestions] = useState<SuggestedTrace[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [modal, setModal] = useState<
    | null
    | { type: 'designs' }
    | { type: 'replace'; action: () => void; title: string }
    | { type: 'bicep'; code: string; notes: string[] }
    | { type: 'azure' }
    | { type: 'importReport'; result: ImportResult }
  >(null);
  const [savedList, setSavedList] = useState<SavedDesign[]>([]);
  const [autosaved, setAutosaved] = useState<'idle' | 'saved' | 'unavailable'>('idle');
  const [lastSavedJson, setLastSavedJson] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; nodeId?: string; edgeId?: string } | null>(null);

  /** Hover leaves are delayed so the pointer can travel from the line to its remove button. */
  const setHoveredEdge = useCallback((id: string | null) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    if (id) setHoveredEdgeId(id);
    else hoverTimer.current = setTimeout(() => setHoveredEdgeId(null), 180);
  }, []);

  /* ---------------- refs for history ---------------- */
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const nameRef = useRef(name);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  nameRef.current = name;
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const coalesce = useRef<{ key: string; at: number } | null>(null);
  const resizing = useRef(false);
  const dragStart = useRef<{ id: string; position: { x: number; y: number } } | null>(null);
  const [, setHistoryTick] = useState(0);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((list) => [...list.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 3800);
  }, []);

  const record = useCallback((key?: string) => {
    const now = Date.now();
    if (key && coalesce.current?.key === key && now - coalesce.current.at < 1200) {
      coalesce.current.at = now;
      return;
    }
    past.current.push({ nodes: nodesRef.current, edges: edgesRef.current, name: nameRef.current });
    if (past.current.length > 80) past.current.shift();
    future.current = [];
    coalesce.current = key ? { key, at: now } : null;
    setHistoryTick((t) => t + 1);
  }, []);

  const restore = useCallback((snapshot: Snapshot) => {
    setNodes(snapshot.nodes);
    setEdges(snapshot.edges);
    setName(snapshot.name);
  }, []);

  const undo = useCallback(() => {
    const previous = past.current.pop();
    if (!previous) return;
    future.current.push({ nodes: nodesRef.current, edges: edgesRef.current, name: nameRef.current });
    coalesce.current = null;
    restore(previous);
    setHistoryTick((t) => t + 1);
  }, [restore]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push({ nodes: nodesRef.current, edges: edgesRef.current, name: nameRef.current });
    coalesce.current = null;
    restore(next);
    setHistoryTick((t) => t + 1);
  }, [restore]);

  /* ---------------- loading ---------------- */
  const loadDesign = useCallback(
    (design: Design, options: { savedId?: string; suggestions?: SuggestedTrace[] } = {}) => {
      setNodes(toFlowNodes(design));
      setEdges(toFlowEdges(design));
      setName(design.name);
      setSavedId(options.savedId);
      setSuggestions(options.suggestions ?? []);
      const first = options.suggestions?.[0];
      setRequest(
        first
          ? { sourceId: first.sourceId, destinationId: first.destinationId, destinationName: first.destinationName, protocol: first.protocol, port: first.port }
          : EMPTY_REQUEST
      );
      if (first) {
        setTab('simulate');
        setRightOpen(true);
      }
      setSelection({ nodeId: null, edgeId: null });
      past.current = [];
      future.current = [];
      setHistoryTick((t) => t + 1);
      setLastSavedJson(JSON.stringify(design));
      setTimeout(() => rf.fitView({ padding: '6.521739130434782%', duration: 450 }), 60);
    },
    [rf]
  );

  const initialLoad = useRef(false);
  useEffect(() => {
    // Effects run twice in Strict Mode; load the initial design once.
    if (initialLoad.current) return;
    initialLoad.current = true;
    const params = new URLSearchParams(window.location.search);
    const exampleId = teaser ? TEASER_EXAMPLE_ID : params.get('example');
    const example = exampleId ? getExample(exampleId) : undefined;
    if (example) {
      loadDesign(example.build(), { suggestions: example.traces });
    } else if (!teaser && hasShareFragment(window.location.hash)) {
      // Drop the fragment so a refresh reopens the draft rather than the original link.
      const hash = window.location.hash;
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      void decodeShareFragment(hash).then((shared) => {
        if (shared) {
          loadDesign(shared);
          toast(`Opened “${shared.name}” from a share link. Save it to keep it in My designs.`, 'success');
        } else {
          toast('That share link is damaged or from a newer version.', 'error');
        }
        setLoaded(true);
      });
      return;
    } else {
      void (async () => {
        const draft = await loadDraft();
        if (draft) {
          loadDesign(draft.design, { savedId: draft.savedId });
          const saved = draft.savedId ? (await listSaved()).find((s) => s.id === draft.savedId) : undefined;
          setLastSavedJson(saved ? JSON.stringify(saved.design) : '');
        }
        setLoaded(true);
      })();
      return;
    }
    setLoaded(true);
  }, [loadDesign, teaser, toast]);

  /* ---------------- autosave draft ---------------- */
  useEffect(() => {
    if (!loaded || teaser) return;
    const timer = setTimeout(() => {
      void saveDraft({ design: toDesign(name, nodes, edges), savedId, updatedAt: Date.now() }).then((ok) => setAutosaved(ok ? 'saved' : 'unavailable'));
    }, 600);
    return () => clearTimeout(timer);
  }, [loaded, teaser, nodes, edges, name, savedId]);

  /* ---------------- keep light theme while open ---------------- */
  useEffect(() => {
    const root = document.documentElement;
    const wasDark = root.classList.contains('dark');
    root.classList.remove('dark');
    return () => {
      if (wasDark) root.classList.add('dark');
    };
  }, []);

  /* ---------------- engine ---------------- */
  const key = useStructureRevision(nodes, edges);
  const design = useMemo(() => toDesign(name, nodes, edges), [key, name]);
  const topo = useMemo(() => buildTopology(design), [design]);
  const issues = useMemo(() => validateDesign(design, topo), [design, topo]);
  const dnsNames = useMemo(() => knownNames(topo), [topo]);
  const trace = useMemo(
    () => {
      if (!request.sourceId || !topo.endpoints.has(request.sourceId)) return null;
      if (request.destinationName !== undefined) return request.destinationName.trim() ? traceFlow(topo, request) : null;
      return request.destinationId && topo.endpoints.has(request.destinationId) ? traceFlow(topo, request) : null;
    },
    [topo, request]
  );

  // Only structure matters here, so these are rebuilt on edits, not on every drag frame.
  const nodesById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [key]);
  const collapsed = useMemo(() => collapsedSummaries(nodes), [key]);
  const resolveVisible = useCallback((id: string) => visibleAncestor(nodesById, id), [nodesById]);
  // React Flow only gets what is on screen: nodes inside collapsed containers (and their
  // edges) stay in our state for the simulation, but React Flow would otherwise process
  // all of them on every frame.
  const hiddenIds = useMemo(() => new Set(nodes.filter((n) => n.hidden).map((n) => n.id)), [key]);
  const viewNodes = useMemo(() => (hiddenIds.size ? nodes.filter((n) => !hiddenIds.has(n.id)) : nodes), [nodes, hiddenIds]);
  // A connection to something inside a collapsed container is drawn to the container
  // instead (a VPN to a gateway in a collapsed hub ends at the hub). Connections that
  // would start and end on the same box are dropped, as are detail links (see below).
  const proxyEdges = useRef(new WeakMap<FlowEdge, FlowEdge>());
  const viewEdges = useMemo(() => {
    if (!hiddenIds.size) return edges;
    const result: FlowEdge[] = [];
    const seen = new Set<string>();
    for (const edge of edges) {
      if (!hiddenIds.has(edge.source) && !hiddenIds.has(edge.target)) {
        result.push(edge);
        continue;
      }
      // Backend pools, zone groups and NSG/UDR attachments are details of what's inside; they stay hidden.
      if (edge.type === 'backend' || edge.type === 'zoneGroup' || edge.type === 'association') continue;
      const source = resolveVisible(edge.source);
      const target = resolveVisible(edge.target);
      if (source === target || hiddenIds.has(source) || hiddenIds.has(target)) continue;
      const pair = `${edge.type}|${source}|${target}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      let proxy = proxyEdges.current.get(edge);
      if (!proxy || proxy.source !== source || proxy.target !== target) {
        proxy = { ...edge, source, target, selectable: false, deletable: false };
        proxyEdges.current.set(edge, proxy);
      }
      result.push(proxy);
    }
    return result;
  }, [edges, hiddenIds, resolveVisible]);
  const endpoints = useMemo(() => endpointOptions(nodes), [key]);

  const traceMarks = useMemo(() => {
    const marks = new Map<string, TraceMark>();
    if (!trace) return marks;
    for (const id of trace.ret?.nodeIds ?? []) marks.set(id, 'return');
    for (const id of trace.forward?.nodeIds ?? []) marks.set(id, 'path');
    marks.set(request.sourceId, 'source');
    const destinationId = request.destinationName !== undefined ? trace.forward?.nodeIds.at(-1) : request.destinationId;
    if (destinationId && destinationId !== request.sourceId) marks.set(destinationId, 'destination');
    for (const id of [trace.forward?.blockedAt, trace.ret?.blockedAt, ...trace.notes.filter((n) => n.status === 'blocked').map((n) => n.nodeId)]) {
      if (id) marks.set(id, 'blocked');
    }
    // A collapsed VNet or subnet shows the strongest mark of what it hides.
    const strength: Record<TraceMark, number> = { blocked: 4, source: 3, destination: 3, path: 2, return: 1 };
    for (const [id, mark] of [...marks]) {
      const shown = visibleAncestor(nodesById, id);
      if (shown === id) continue;
      const current = marks.get(shown);
      if (!current || strength[mark] > strength[current]) marks.set(shown, mark);
    }
    return marks;
  }, [trace, request.sourceId, request.destinationId, nodesById]);

  const issueLevels = useMemo(() => {
    const rank: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
    const levels = new Map<string, Severity>();
    for (const issue of issues) {
      if (!issue.nodeId || issue.severity === 'info') continue;
      const current = levels.get(issue.nodeId);
      if (!current || rank[issue.severity] < rank[current]) levels.set(issue.nodeId, issue.severity);
    }
    return levels;
  }, [issues]);

  const attachments = useMemo(() => {
    const byId = nodesById;
    const map = new Map<string, Attachment[]>();
    for (const edge of edges) {
      if (edge.type !== 'association') continue;
      const source = byId.get(edge.source);
      if (!source) continue;
      const list = map.get(edge.target) ?? [];
      list.push({ id: source.id, edgeId: edge.id, kind: source.type as Attachment['kind'], name: String(source.data.name) });
      map.set(edge.target, list);
    }
    return map;
  }, [key]);

  /* ---------------- mutations ---------------- */
  const updateNode = useCallback(
    (id: string, patch: Record<string, unknown>) => {
      record(`node:${id}:${Object.keys(patch).join(',')}`);
      setNodes((list) => list.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)));
    },
    [record]
  );

  const updateEdge = useCallback(
    (id: string, patch: Record<string, unknown>) => {
      record(`edge:${id}`);
      setEdges((list) => list.map((e) => (e.id === id ? { ...e, data: { ...e.data, ...patch } } : e)));
    },
    [record]
  );

  const removeNode = useCallback(
    (id: string) => {
      record();
      const doomed = new Set([id, ...descendantsOf(nodesRef.current, id)]);
      setNodes((list) => list.filter((n) => !doomed.has(n.id)));
      setEdges((list) => list.filter((e) => !doomed.has(e.source) && !doomed.has(e.target)));
      setSelection({ nodeId: null, edgeId: null });
    },
    [record]
  );

  const removeEdge = useCallback(
    (id: string) => {
      const edge = edgesRef.current.find((e) => e.id === id);
      if (!edge) return;
      record();
      setEdges((list) => list.filter((e) => e.id !== id));
      setSelection((s) => (s.edgeId === id ? { nodeId: null, edgeId: null } : s));
      setHoveredEdgeId(null);
      const nameOf = (nodeId: string) => String(nodesRef.current.find((n) => n.id === nodeId)?.data.name ?? '');
      toast(
        edge.type === 'association'
          ? `Detached ${nameOf(edge.source)} from ${nameOf(edge.target)}. Ctrl+Z to undo.`
          : edge.type === 'backend'
            ? `Removed ${nameOf(edge.target)} from ${nameOf(edge.source)}’s backend pool. Ctrl+Z to undo.`
            : `Removed the link between ${nameOf(edge.source)} and ${nameOf(edge.target)}. Ctrl+Z to undo.`
      );
    },
    [record, toast]
  );

  const autoIp = useCallback(
    (id: string) => {
      const node = nodesRef.current.find((n) => n.id === id);
      if (!node?.parentId) return toast('Place the resource in a subnet first.', 'error');
      const ip = allocateIp(nodesRef.current, node.parentId, id);
      if (!ip) return toast('No free addresses in this subnet.', 'error');
      updateNode(id, { privateIp: ip });
    },
    [toast, updateNode]
  );

  /** Selects a node and centres it, first opening any collapsed VNet or subnet it is in. */
  const selectNode = useCallback(
    (id: string) => {
      let list = nodesRef.current;
      const byId = new Map(list.map((n) => [n.id, n]));
      if (!byId.has(id)) return;
      const closed: string[] = [];
      for (let current = byId.get(id); current?.parentId; current = byId.get(current.parentId)) {
        if (byId.get(current.parentId)?.data.collapsed) closed.unshift(current.parentId);
      }
      if (closed.length) {
        record();
        for (const container of closed) list = toggleCollapsed(list, container, edgesRef.current);
      }
      setNodes(list.map((n) => (Boolean(n.selected) === (n.id === id) ? n : { ...n, selected: n.id === id })));
      setEdges((edgeList) => edgeList.map((e) => (e.selected ? { ...e, selected: false } : e)));
      setSelection({ nodeId: id, edgeId: null });
      const center = () => {
        const internal = rf.getInternalNode(id);
        if (!internal) return;
        const { x, y } = internal.internals.positionAbsolute;
        const { width = 0, height = 0 } = internal.measured;
        rf.setCenter(x + width / 2, y + height / 2, { zoom: Math.max(rf.getZoom(), 0.9), duration: 350 });
      };
      // Freshly revealed nodes need a frame to be measured.
      if (closed.length) setTimeout(center, 80);
      else center();
    },
    [rf, record]
  );

  /** Selects one node or edge without moving the viewport. */
  const selectOnly = useCallback((nodeId: string | null, edgeId: string | null) => {
    setNodes((list) => list.map((n) => (n.selected === (n.id === nodeId) ? n : { ...n, selected: n.id === nodeId })));
    setEdges((list) => list.map((e) => (e.selected === (e.id === edgeId) ? e : { ...e, selected: e.id === edgeId })));
    setSelection({ nodeId, edgeId });
  }, []);

  /* ---------------- adding resources ---------------- */
  const absolute = useCallback((id: string) => rf.getInternalNode(id)?.internals.positionAbsolute ?? { x: 0, y: 0 }, [rf]);

  const containerAt = useCallback(
    (point: { x: number; y: number }, kind: 'vnet' | 'subnet' | 'any', exclude = new Set<string>()) => {
      const hits = rf
        .getIntersectingNodes({ x: point.x, y: point.y, width: 1, height: 1 })
        .filter((n) => !exclude.has(n.id) && (kind === 'any' ? CONTAINER_KINDS.includes(n.type as ResourceKind) : n.type === kind));
      return hits.sort((a, b) => {
        const sa = sizeOf(a as FlowNode);
        const sb = sizeOf(b as FlowNode);
        return sa.width * sa.height - sb.width * sb.height;
      })[0] as FlowNode | undefined;
    },
    [rf]
  );

  const viewportCenter = useCallback(() => {
    const pane = document.querySelector('.netsim-canvas')?.getBoundingClientRect();
    if (!pane) return { x: 0, y: 0 };
    return rf.screenToFlowPosition({ x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 });
  }, [rf]);

  /** Ensures a subnet with `subnetName` exists in the VNet. Returns [nodes, subnetId]. */
  const ensureSubnet = useCallback((list: FlowNode[], vnetId: string, subnetName: string): [FlowNode[], string] => {
    const existing = list.find((n) => n.type === 'subnet' && n.parentId === vnetId && String(n.data.name) === subnetName);
    if (existing) return [list, existing.id];
    const siblings = list.filter((n) => n.parentId === vnetId);
    const x = siblings.reduce((max, n) => Math.max(max, n.position.x + sizeOf(n).width), 0) + (siblings.length ? 20 : 20);
    const id = newId('subnet');
    const subnet: FlowNode = {
      id,
      type: 'subnet',
      parentId: vnetId,
      position: { x, y: HEADER.vnet },
      width: CATALOG.subnet.size.width,
      height: CATALOG.subnet.size.height,
      zIndex: 1,
      data: { name: subnetName, cidr: suggestSubnetCidr(list, vnetId, SPECIAL_SUBNET_PREFIX[subnetName] ?? 24), privateSubnet: true },
    };
    return [growToFit([...list, subnet], id), id];
  }, []);

  const addResource = useCallback(
    (kind: ResourceKind, dropPoint?: { x: number; y: number }) => {
      const entry = CATALOG[kind];
      let list = nodesRef.current;
      const point = dropPoint ?? viewportCenter();
      const selected = selection.nodeId ? list.find((n) => n.id === selection.nodeId) : undefined;
      const id = newId(kind);
      const data = defaultData(kind, list) as unknown as Record<string, unknown>;
      let newEdge: FlowEdge | null = null;
      let note: string | null = null;

      // A load balancer outside any subnet becomes a public load balancer.
      const selectedSubnet = selected && (selected.type === 'subnet' || list.find((n) => n.id === selected.parentId)?.type === 'subnet');
      const atRoot = Boolean(entry.optionalParent) && (dropPoint ? !containerAt(point, 'subnet') : !selectedSubnet);
      if (atRoot) note = `${String(data.name)} is public. Drop it inside a subnet for an internal load balancer.`;

      if (entry.parent === 'vnet') {
        let vnet = dropPoint ? containerAt(point, 'vnet') : undefined;
        if (!vnet && !dropPoint && selected) vnet = selected.type === 'vnet' ? selected : list.find((n) => n.id === selected.parentId && n.type === 'vnet');
        if (!vnet && !dropPoint) {
          const vnets = list.filter((n) => n.type === 'vnet');
          if (vnets.length === 1) vnet = vnets[0];
        }
        if (!vnet) return toast(dropPoint ? 'Drop subnets inside a virtual network.' : 'Select a virtual network first, or drag the subnet onto one.', 'error');
        const vnetAbs = absolute(vnet.id);
        const siblings = list.filter((n) => n.parentId === vnet!.id);
        const position = freeSpot(
          list,
          vnet.id,
          dropPoint
            ? { x: point.x - vnetAbs.x - 30, y: Math.max(HEADER.vnet, point.y - vnetAbs.y - 20) }
            : { x: siblings.reduce((max, n) => Math.max(max, n.position.x + sizeOf(n).width), 0) + 20, y: HEADER.vnet },
          entry.size
        );
        data.cidr = suggestSubnetCidr(list, vnet.id, 24);
        list = [
          ...list,
          { id, type: kind, parentId: vnet.id, position, width: entry.size.width, height: entry.size.height, data, zIndex: 1 },
        ];
        list = growToFit(list, id);
      } else if (entry.parent === 'subnet' && !atRoot) {
        let subnet = dropPoint ? containerAt(point, 'subnet') : undefined;
        let vnet = dropPoint && !subnet ? containerAt(point, 'vnet') : undefined;
        if (!dropPoint && selected) {
          if (selected.type === 'subnet') subnet = selected;
          else if (selected.type === 'vnet') vnet = selected;
          else if (selected.parentId) subnet = list.find((n) => n.id === selected.parentId && n.type === 'subnet');
        }
        if (!subnet && !vnet && !dropPoint) {
          const subnets = list.filter((n) => n.type === 'subnet');
          if (subnets.length === 1) subnet = subnets[0];
        }
        if (subnet && entry.requiredSubnet && String(subnet.data.name) !== entry.requiredSubnet) {
          vnet = list.find((n) => n.id === subnet!.parentId);
          subnet = undefined;
        }
        if (!subnet && vnet && entry.requiredSubnet) {
          const existed = list.some((n) => n.parentId === vnet!.id && String(n.data.name) === entry.requiredSubnet);
          let subnetId: string;
          [list, subnetId] = ensureSubnet(list, vnet.id, entry.requiredSubnet);
          subnet = list.find((n) => n.id === subnetId);
          if (!existed) note = `${entry.label} needs ${entry.requiredSubnet}, so one was added to ${String(vnet.data.name)}.`;
        }
        if (!subnet) {
          return toast(
            dropPoint ? `Drop ${entry.label.toLowerCase()}s inside a subnet.` : `Select a subnet first, or drag the ${entry.label.toLowerCase()} onto one.`,
            'error'
          );
        }
        const subnetId = subnet.id;
        const siblings = list.filter((n) => n.parentId === subnetId);
        const subnetAbs = list.some((n) => n.id === subnetId && rf.getInternalNode(subnetId)) ? absolute(subnetId) : null;
        const position = freeSpot(
          list,
          subnetId,
          dropPoint && subnetAbs && containerAt(point, 'subnet')?.id === subnetId
            ? { x: point.x - subnetAbs.x - RESOURCE_SIZE.width / 2, y: Math.max(HEADER.subnet, point.y - subnetAbs.y - 34) }
            : { x: 20 + siblings.length * (RESOURCE_SIZE.width + 8), y: HEADER.subnet + 6 },
          RESOURCE_SIZE
        );
        list = [...list, { id, type: kind, parentId: subnetId, position, data, zIndex: 2 }];
        if (IP_KINDS.includes(kind)) {
          const ip = allocateIp(list, subnetId, id);
          list = list.map((n) => (n.id === id ? { ...n, data: { ...n.data, privateIp: ip } } : n));
        }
        list = growToFit(list, id);
      } else {
        let position = { x: point.x - RESOURCE_SIZE.width / 2, y: point.y - 40 };
        if (kind === 'vnet') {
          data.addressSpaces = [nextVnetSpace(list)];
          position = { x: point.x - entry.size.width / 2, y: point.y - entry.size.height / 2 };
        }
        if (ATTACHABLE_KINDS.includes(kind)) {
          const allowedTargets = kind === 'nsg' ? ['subnet', 'vm', 'nva'] : ['subnet'];
          let target: FlowNode | undefined;
          if (dropPoint) {
            target = rf
              .getIntersectingNodes({ x: point.x, y: point.y, width: 1, height: 1 })
              .filter((n) => allowedTargets.includes(n.type as string))
              .sort((a, b) => sizeOf(a as FlowNode).width * sizeOf(a as FlowNode).height - sizeOf(b as FlowNode).width * sizeOf(b as FlowNode).height)[0] as FlowNode | undefined;
          } else if (selected && allowedTargets.includes(selected.type as string)) {
            target = selected;
          }
          if (target) {
            // Park the attachable just outside the VNet, level with the target.
            let vnetId = target.parentId;
            while (vnetId && list.find((n) => n.id === vnetId)?.type !== 'vnet') vnetId = list.find((n) => n.id === vnetId)?.parentId;
            const targetAbs = absolute(target.id);
            if (vnetId) {
              const vnetAbs = absolute(vnetId);
              const vnetNode = list.find((n) => n.id === vnetId)!;
              position = freeSpot(list, undefined, { x: vnetAbs.x + sizeOf(vnetNode).width + 50, y: targetAbs.y }, RESOURCE_SIZE, 'down');
            } else {
              position = { x: targetAbs.x + 140, y: targetAbs.y };
            }
            newEdge = { id: newId('edge'), type: 'association', source: id, target: target.id, data: {}, zIndex: 3 };
            note = `${String(data.name)} attached to ${String(target.data.name)}.`;
          }
        }
        if (!newEdge) position = freeSpot(list, undefined, position, kind === 'vnet' ? entry.size : RESOURCE_SIZE);
        list = [...list, { id, type: kind, position, data, zIndex: kind === 'vnet' ? 0 : 2, ...(kind === 'vnet' ? { width: entry.size.width, height: entry.size.height } : {}) }];
      }

      record();
      setNodes(sortParentsFirst(list.map((n) => ({ ...n, selected: n.id === id }))));
      if (newEdge) {
        const edge = newEdge;
        setEdges((current) => [
          ...current.filter(
            (e) => !(e.type === 'association' && e.target === edge.target && nodesRef.current.find((n) => n.id === e.source)?.type === kind)
          ),
          edge,
        ]);
      }
      setSelection({ nodeId: id, edgeId: null });
      if (tab === 'issues') setTab('inspect');
      if (note) toast(note, 'success');
    },
    [absolute, containerAt, ensureSubnet, record, rf, selection.nodeId, tab, toast, viewportCenter]
  );

  const onDragOver = useCallback((event: DragEvent) => {
    if (event.dataTransfer.types.includes(DRAG_MIME)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    }
  }, []);

  const onDrop = useCallback(
    (event: DragEvent) => {
      const kind = event.dataTransfer.getData(DRAG_MIME) as ResourceKind;
      if (!kind || !CATALOG[kind]) return;
      event.preventDefault();
      addResource(kind, rf.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
    },
    [addResource, rf]
  );

  /* ---------------- React Flow handlers ---------------- */
  const onNodesChange = useCallback(
    (changeset: NodeChangeset<FlowNode>) => {
      const changes = Array.from(changeset);
      const isResize = changes.some((c) => c.type === 'dimensions' && c.resizing);
      if (isResize && !resizing.current) {
        resizing.current = true;
        record();
      }
      if (changes.some((c) => c.type === 'dimensions' && c.resizing === false)) resizing.current = false;
      if (changes.some((c) => c.type === 'remove')) record();
      setNodes((list) => {
        let next = changeset.applyTo(list);
        const removed = changes.filter((c) => c.type === 'remove').map((c) => c.id);
        if (removed.length > 0) {
          const doomed = new Set(removed.flatMap((id) => [id, ...descendantsOf(list, id)]));
          next = next.filter((n) => !doomed.has(n.id));
          setEdges((current) => current.filter((e) => !doomed.has(e.source) && !doomed.has(e.target)));
        }
        return next;
      });
    },
    [record]
  );

  const onEdgesChange = useCallback(
    (changeset: EdgeChangeset<FlowEdge>) => {
      const changes = Array.from(changeset);
      if (changes.some((c) => c.type === 'remove')) record();
      setEdges((list) => changeset.applyTo(list));
    },
    [record]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      const list = nodesRef.current;
      const source = list.find((n) => n.id === connection.source);
      const target = list.find((n) => n.id === connection.target);
      if (!source || !target || source.id === target.id) return;
      const inferred = inferEdge(source.type as ResourceKind, target.type as ResourceKind);
      if ('error' in inferred) return toast(inferred.error, 'error');
      const [from, to] = inferred.swap ? [target, source] : [source, target];
      const exists = edgesRef.current.some(
        (e) => e.type === inferred.kind && ((e.source === from.id && e.target === to.id) || (e.source === to.id && e.target === from.id))
      );
      if (exists) return toast('Those two are already connected.', 'error');
      const defaults: Record<EdgeKind, Record<string, unknown>> = {
        peering: { allowForwardedTraffic: true, gatewayTransit: 'none' },
        vpn: { enabled: true },
        expressroute: { enabled: true },
        association: {},
        backend: {},
        bgp: {},
        dnsLink: { autoRegistration: false },
        zoneGroup: {},
        hubConnection: {},
        hubSite: { type: 'vpn' },
      };
      record();
      const edge: FlowEdge = {
        id: newId('edge'),
        type: inferred.kind,
        source: from.id,
        target: to.id,
        data: defaults[inferred.kind],
        zIndex: ['association', 'backend', 'zoneGroup', 'dnsLink', 'bgp'].includes(inferred.kind) ? 3 : 4,
      };
      setEdges((current) => {
        let next = current;
        if (inferred.kind === 'association') {
          // A subnet or NIC holds one NSG, one route table and one NAT gateway.
          const replaced = current.filter((e) => e.type === 'association' && e.target === to.id && list.find((n) => n.id === e.source)?.type === from.type);
          if (replaced.length) toast(`Replaced ${replaced.map((e) => String(list.find((n) => n.id === e.source)?.data.name)).join(', ')} on ${String(to.data.name)}.`);
          next = current.filter((e) => !replaced.includes(e));
        }
        return [...next, edge];
      });
      if (inferred.kind === 'peering') toast('Peered. Select the link to set forwarding and gateway transit.', 'success');
      if (inferred.kind === 'backend') toast(`Added ${String(to.data.name)} to ${String(from.data.name)}’s backend pool.`, 'success');
      if (inferred.kind === 'bgp') toast(`${String(from.data.name)} now peers with ${String(to.data.name)}. Set the NVA’s ASN and prefixes.`, 'success');
      if (inferred.kind === 'dnsLink') toast(`Linked ${String(from.data.name)} to ${String(to.data.name)}. Select the link to turn on autoregistration.`, 'success');
      if (inferred.kind === 'hubConnection') toast(`${String(to.data.name)} is connected to ${String(from.data.name)}.`, 'success');
    },
    [record, toast]
  );

  const onNodeDragStart = useCallback(
    (_: unknown, node: FlowNode) => {
      record();
      dragStart.current = { id: node.id, position: node.position };
    },
    [record]
  );

  const onNodeDragStop = useCallback(
    (_: unknown, node: FlowNode) => {
      const entry = CATALOG[node.type as ResourceKind];

      // Dropping an NSG / route table / NAT gateway onto a subnet (or an NSG onto a VM/NVA) attaches it,
      // then the resource returns to where it was so it stays outside the VNet.
      if (ATTACHABLE_KINDS.includes(node.type as ResourceKind)) {
        const internal = rf.getInternalNode(node.id);
        if (!internal) return;
        const abs = internal.internals.positionAbsolute;
        const point = { x: abs.x + (internal.measured.width ?? 0) / 2, y: abs.y + 34 };
        const allowed = node.type === 'nsg' ? ['subnet', 'vm', 'nva'] : ['subnet'];
        const target = rf
          .getIntersectingNodes({ x: point.x, y: point.y, width: 1, height: 1 })
          .filter((n) => n.id !== node.id && allowed.includes(n.type as string))
          .sort((a, b) => sizeOf(a as FlowNode).width * sizeOf(a as FlowNode).height - sizeOf(b as FlowNode).width * sizeOf(b as FlowNode).height)[0];
        if (target) {
          const start = dragStart.current;
          if (start?.id === node.id) setNodes((list) => list.map((n) => (n.id === node.id ? { ...n, position: start.position } : n)));
          const already = edgesRef.current.some((e) => e.type === 'association' && e.source === node.id && e.target === target.id);
          if (already) toast(`${String(node.data.name)} is already attached to ${String(target.data.name)}.`);
          else {
            onConnect({ source: node.id, target: target.id, sourceHandle: null, targetHandle: null });
            toast(`${String(node.data.name)} attached to ${String(target.data.name)}.`, 'success');
          }
        }
        return;
      }

      if (!entry?.parent) return;
      const internal = rf.getInternalNode(node.id);
      if (!internal) return;
      const abs = internal.internals.positionAbsolute;
      const size = { width: internal.measured.width ?? 0, height: internal.measured.height ?? 0 };
      const center = { x: abs.x + size.width / 2, y: abs.y + Math.min(size.height / 2, 34) };
      const exclude = new Set([node.id, ...descendantsOf(nodesRef.current, node.id)]);
      const target = containerAt(center, entry.parent, exclude);

      if (!target && entry.optionalParent) {
        // Dragged out of its subnet: an internal load balancer becomes public.
        if (node.parentId) {
          setNodes((list) =>
            sortParentsFirst(list.map((n) => (n.id === node.id ? { ...n, parentId: undefined, position: { x: abs.x, y: abs.y } } : n)))
          );
          toast(`${String(node.data.name)} is now a public load balancer.`);
        }
        return;
      }
      if (!target) {
        const start = dragStart.current;
        if (start?.id === node.id) setNodes((list) => list.map((n) => (n.id === node.id ? { ...n, position: start.position } : n)));
        toast(`${entry.label} must stay inside a ${entry.parent === 'vnet' ? 'virtual network' : 'subnet'}.`, 'error');
        return;
      }
      if (target.id === node.parentId) {
        setNodes((list) => growToFit(list, node.id));
        return;
      }
      const targetAbs = absolute(target.id);
      setNodes((list) => {
        let next = list.map((n) =>
          n.id === node.id ? { ...n, parentId: target.id, position: { x: abs.x - targetAbs.x, y: abs.y - targetAbs.y } } : n
        );
        if (IP_KINDS.includes(node.type as ResourceKind)) {
          const cidr = parseCidr(String(target.data.cidr ?? ''));
          const ip = parseIp(String(node.data.privateIp ?? ''));
          if (cidr && (ip === null || !cidrContainsIp(cidr, ip))) {
            const fresh = allocateIp(next, target.id, node.id);
            next = next.map((n) => (n.id === node.id ? { ...n, data: { ...n.data, privateIp: fresh } } : n));
          }
        }
        return growToFit(sortParentsFirst(next), node.id);
      });
      toast(
        entry.optionalParent && !node.parentId
          ? `${String(node.data.name)} is now internal, in ${String(target.data.name)}.`
          : `Moved ${String(node.data.name)} to ${String(target.data.name)}.`
      );
    },
    [absolute, containerAt, onConnect, rf, toast]
  );

  const onSelectionChange = useCallback(({ nodes: selNodes, edges: selEdges }: OnSelectionChangeParams<FlowNode, FlowEdge>) => {
    const nodeId = selNodes[0]?.id ?? null;
    const edgeId = nodeId ? null : selEdges[0]?.id ?? null;
    setSelection((current) => (current.nodeId === nodeId && current.edgeId === edgeId ? current : { nodeId, edgeId }));
  }, []);

  /** Clicking something always brings its settings into view (Routes follows the selection instead). */
  const showSettings = useCallback(() => {
    setRightOpen(true);
    setTab((current) => (current === 'routes' ? 'routes' : 'inspect'));
  }, []);

  const onNodeDoubleClick = useCallback(
    (_: unknown, node: FlowNode) => {
      // Double-clicking a collapsed VNet or subnet opens it (the arrow is hidden when zoomed out).
      if (node.data.collapsed) {
        store.actions.toggleCollapse(node.id);
        return;
      }
      showSettings();
      setRenamingId(node.id);
    },
    [showSettings, store]
  );

  /* ---------------- linking ---------------- */
  // Asked lazily, when the pointer is over a node; the index keeps each answer linear.
  const linkIndex = useMemo(() => ({ index: buildLinkIndex(nodes, edges), answers: new Map<string, boolean>() }), [key]);
  const canLink = useCallback(
    (id: string) => {
      const cached = linkIndex.answers.get(id);
      if (cached !== undefined) return cached;
      const answer = linkTargets(nodesRef.current, edgesRef.current, id, linkIndex.index, 1).length > 0;
      linkIndex.answers.set(id, answer);
      return answer;
    },
    [linkIndex]
  );

  const startLink = useCallback(
    (id: string) => {
      const targets = linkTargets(nodesRef.current, edgesRef.current, id, linkIndex.index);
      if (targets.length === 0) return toast('Nothing left to link this to.');
      setContextMenu(null);
      setLinkMode({ sourceId: id, targets: new Set(targets.map((t) => t.id)) });
    },
    [toast, linkIndex]
  );

  const onNodeClick = useCallback(
    (_: unknown, node: FlowNode) => {
      if (!linkMode) return showSettings();
      if (node.id === linkMode.sourceId) return setLinkMode(null);
      if (!linkMode.targets.has(node.id)) {
        const name = String(nodesRef.current.find((n) => n.id === linkMode.sourceId)?.data.name ?? '');
        return toast(`${String(node.data.name)} can’t be linked to ${name}. Pick a highlighted resource.`, 'error');
      }
      onConnect({ source: linkMode.sourceId, target: node.id, sourceHandle: null, targetHandle: null });
      const sourceId = linkMode.sourceId;
      setLinkMode(null);
      selectOnly(sourceId, null);
    },
    [linkMode, onConnect, selectOnly, showSettings, toast]
  );

  /* ---------------- rename ---------------- */
  const toggleCollapse = useCallback(
    (id: string) => {
      record();
      setNodes((list) => toggleCollapsed(list, id, edgesRef.current));
    },
    [record]
  );

  store.impl = {
    startRename: setRenamingId,
    rename: (id, value) => {
      if (value !== null && value.trim()) updateNode(id, { name: value.trim() });
      setRenamingId(null);
    },
    removeEdge,
    removeNode,
    setColor: (id, color) => updateNode(id, { color }),
    setHoveredEdge,
    canLink,
    startLink,
    toggleCollapse,
  };
  useLayoutEffect(() => {
    store.set({
      traceMarks,
      issueLevels,
      attachments,
      renamingId,
      hoveredEdgeId,
      linkSourceId: linkMode?.sourceId ?? null,
      linkTargetIds: linkMode?.targets ?? EMPTY_SET,
      collapsed,
    });
  }, [store, traceMarks, issueLevels, attachments, renamingId, hoveredEdgeId, linkMode, collapsed]);

  /* ---------------- keyboard ---------------- */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable]')) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
      } else if (event.key === 'Escape') {
        setLinkMode(null);
      } else if (event.key === 'F2' && selection.nodeId) {
        setRenamingId(selection.nodeId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, selection.nodeId]);

  /* ---------------- design-level actions ---------------- */
  const isDirty = useMemo(() => nodes.length > 0 && JSON.stringify(design) !== lastSavedJson, [design, lastSavedJson, nodes.length]);

  const guarded = useCallback(
    (title: string, action: () => void) => {
      if (isDirty) setModal({ type: 'replace', action, title });
      else action();
    },
    [isDirty]
  );

  const saveCurrent = useCallback(async () => {
    const id = savedId ?? newId('design');
    const current = toDesign(nameRef.current, nodesRef.current, edgesRef.current);
    if (await upsertSaved({ id, design: current, updatedAt: Date.now() })) {
      setSavedId(id);
      setLastSavedJson(JSON.stringify(current));
      toast(`Saved “${current.name}” to My designs.`, 'success');
      return true;
    }
    toast('Could not save to My designs: the browser refused the write (storage may be full or blocked). Use Export JSON to keep a copy.', 'error');
    return false;
  }, [savedId, toast]);

  const startNew = () =>
    guarded('Start a new design?', () => {
      loadDesign({ version: 1, name: 'Untitled network', nodes: [], edges: [] });
      window.history.replaceState(null, '', window.location.pathname);
    });

  const openExample = (id: string) => {
    const example = getExample(id);
    if (!example) return;
    guarded(`Open “${example.title}”?`, () => {
      loadDesign(example.build(), { suggestions: example.traces });
      window.history.replaceState(null, '', `${window.location.pathname}?example=${example.id}`);
    });
  };

  const exportJson = () => {
    downloadText(JSON.stringify(toDesign(name, nodes, edges), null, 2), `${fileSlug()}.azurehub-network.json`, 'application/json');
  };

  const copyShareLink = async () => {
    const fragment = await encodeShareFragment(toDesign(name, nodes, edges));
    const url = `${window.location.origin}${window.location.pathname}#${fragment}`;
    if (url.length > SHARE_LINK_LIMIT) {
      toast(`This design is too large for a link (${Math.round(url.length / 1000)} KB). Use Export JSON to share it instead.`, 'error');
      return;
    }
    try {
      await copyToClipboard(url);
      toast(
        url.length > 8000 ? 'Share link copied. It is long, so some chat apps may cut it off: Export JSON is safer.' : 'Share link copied. The design is in the link itself, nothing is uploaded.',
        'success'
      );
    } catch {
      toast('Could not copy the link.', 'error');
    }
  };

  const fileSlug = () => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'network';

  const openBicep = () => {
    const { code, notes } = generateBicep(toDesign(name, nodes, edges));
    setModal({ type: 'bicep', code, notes });
  };

  const downloadText = (text: string, filename: string, type: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      if (!isDesign(parsed)) throw new Error('not a design');
      guarded('Replace the canvas with the imported design?', () => {
        loadDesign(parsed);
        toast(`Imported “${parsed.name}”.`, 'success');
      });
    } catch {
      toast('That file is not an Azure Hub network design.', 'error');
    }
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => toast('Fullscreen is not available here.'));
  };

  /* ---------------- render ---------------- */
  const selectedNode = selection.nodeId ? nodes.find((n) => n.id === selection.nodeId) ?? null : null;
  const selectedEdge = selection.edgeId ? edges.find((e) => e.id === selection.edgeId) ?? null : null;
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  const tabs: { id: Tab; label: string; badge?: number; badgeTone?: string }[] = [
    { id: 'inspect', label: 'Inspect' },
    { id: 'simulate', label: 'Simulate' },
    { id: 'routes', label: 'Routes' },
    {
      id: 'issues',
      label: 'Issues',
      badge: errorCount + warningCount || undefined,
      badgeTone: errorCount ? 'bg-rose-500 text-white' : 'bg-amber-400 text-white',
    },
  ];

  return (
    <SimContext.Provider value={store}>
      <div className="netsim-root fixed inset-0 flex flex-col bg-[#f7f8fa] text-slate-800">
        {/* ---------- Top bar ---------- */}
        <header className="relative z-20 flex h-14 shrink-0 items-center gap-2 border-b border-slate-200/70 bg-white/90 px-3 backdrop-blur">
          <Link
            href="/"
            className="flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-[13px] font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
          >
            <ArrowLeftIcon /> Azure Hub
          </Link>
          <span className="h-6 w-px bg-slate-200" />
          <IconButton label={leftOpen ? 'Hide resources' : 'Show resources'} onClick={() => setLeftOpen((v) => !v)} active={leftOpen}>
            <PanelIcon side="left" />
          </IconButton>
          <div className="ml-1 flex min-w-0 items-center gap-2">
            <span className="hidden items-center gap-2 text-[13px] font-bold text-slate-800 sm:flex">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-indigo-500 text-white shadow-sm">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                  <circle cx="5" cy="12" r="2" />
                  <circle cx="19" cy="6" r="2" />
                  <circle cx="19" cy="18" r="2" />
                  <path d="M7 11l10-4M7 13l10 4" />
                </svg>
              </span>
              Network Simulator
            </span>
            <span className="hidden text-slate-300 sm:inline">/</span>
            <input
              value={name}
              onChange={(e) => {
                record('name');
                setName(e.target.value);
              }}
              aria-label="Design name"
              className="w-56 min-w-0 truncate rounded-lg border border-transparent bg-transparent px-2 py-1 text-[13px] font-semibold text-slate-600 outline-none transition hover:border-slate-200 focus:border-sky-300 focus:bg-white focus:ring-4 focus:ring-sky-100"
            />
            <span className="hidden whitespace-nowrap text-[11.5px] text-slate-400 lg:inline">
              {autosaved === 'unavailable' ? 'Draft not saved: use Export JSON' : isDirty ? 'Draft saved in this browser' : savedId ? 'Saved' : ''}
            </span>
          </div>

          <div className="ml-auto flex items-center gap-1">
            <IconButton label="Undo (Ctrl+Z)" onClick={undo} disabled={past.current.length === 0}>
              <UndoIcon />
            </IconButton>
            <IconButton label="Redo (Ctrl+Shift+Z)" onClick={redo} disabled={future.current.length === 0}>
              <RedoIcon />
            </IconButton>
            <span className="mx-1 h-6 w-px bg-slate-200" />
            <Menu
              width="w-80"
              align="right"
              trigger={({ toggle, open }) => (
                <Button variant="ghost" onClick={toggle} className={open ? 'bg-slate-100' : ''}>
                  <BookIcon /> Examples
                </Button>
              )}
            >
              {(close) => (
                <div>
                  {EXAMPLES.map((example) => (
                    <button
                      key={example.id}
                      type="button"
                      onClick={() => {
                        close();
                        openExample(example.id);
                      }}
                      className="block w-full rounded-xl px-3 py-2.5 text-left transition hover:bg-slate-100"
                    >
                      <span className="block text-[13px] font-semibold text-slate-700">{example.title}</span>
                      <span className="block text-[12px] leading-snug text-slate-400">{example.description}</span>
                    </button>
                  ))}
                </div>
              )}
            </Menu>
            <Button variant="ghost" onClick={startNew}>
              <PlusIcon /> New
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                void listSaved().then(setSavedList);
                setModal({ type: 'designs' });
              }}
            >
              <FileIcon /> My designs
            </Button>
            <Button variant="primary" onClick={() => void saveCurrent()} disabled={nodes.length === 0}>
              <SaveIcon /> Save
            </Button>
            <Menu
              align="right"
              trigger={({ toggle, open }) => (
                <IconButton label="More" onClick={toggle} active={open}>
                  <DotsIcon />
                </IconButton>
              )}
            >
              {(close) => (
                <div>
                  <MenuItem
                    onClick={() => {
                      close();
                      exportJson();
                    }}
                  >
                    <DownloadIcon /> Export JSON
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      close();
                      fileInput.current?.click();
                    }}
                  >
                    <UploadIcon /> Import JSON
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      close();
                      setModal({ type: 'azure' });
                    }}
                  >
                    <CloudIcon /> Import from Azure
                  </MenuItem>
                  <div className="my-1 h-px bg-slate-100" />
                  <MenuItem
                    disabled={nodes.length === 0}
                    onClick={() => {
                      close();
                      void copyShareLink();
                    }}
                  >
                    <ShareIcon /> Copy share link
                  </MenuItem>
                  <MenuItem
                    disabled={nodes.length === 0}
                    onClick={() => {
                      close();
                      openBicep();
                    }}
                  >
                    <CodeIcon /> Export Bicep
                  </MenuItem>
                  <div className="my-1 h-px bg-slate-100" />
                  <MenuItem
                    onClick={() => {
                      close();
                      toggleFullscreen();
                    }}
                  >
                    <ExpandIcon /> Toggle fullscreen
                  </MenuItem>
                </div>
              )}
            </Menu>
            <IconButton label={rightOpen ? 'Hide results panel' : 'Show results panel'} onClick={() => setRightOpen((v) => !v)} active={rightOpen}>
              <PanelIcon side="right" />
            </IconButton>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importJson(file);
              e.target.value = '';
            }}
          />
        </header>

        <div className="relative flex min-h-0 flex-1">
          {/* ---------- Palette ---------- */}
          <aside
            className={cx(
              'z-10 shrink-0 overflow-hidden border-r border-slate-200/70 bg-white transition-[width] duration-300 ease-out',
              leftOpen ? 'w-[284px]' : 'w-0 border-r-0'
            )}
          >
            <div className="h-full w-[284px]">
              <Palette onAdd={(kind) => addResource(kind)} />
            </div>
          </aside>

          {/* ---------- Canvas ---------- */}
          <main className="netsim-canvas relative min-w-0 flex-1 bg-white" onDragOver={onDragOver} onDrop={onDrop}>
            <ReactFlow<FlowNode, FlowEdge>
              className={linkMode ? 'netsim-linking' : undefined}
              forceColorMode="light"
              elevateEdgesOnSelect={false}
              nodesConnectable={false}
              nodes={viewNodes}
              edges={viewEdges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeDragStart={onNodeDragStart}
              onNodeDragStop={onNodeDragStop}
              onSelectionChange={onSelectionChange}
              onNodeClick={onNodeClick}
              onEdgeClick={showSettings}
              onNodeDoubleClick={onNodeDoubleClick}
              zoomOnDoubleClick={false}
              onEdgeMouseEnter={(_, edge) => setHoveredEdge(edge.id)}
              onEdgeMouseLeave={() => setHoveredEdge(null)}
              onNodeContextMenu={(event, node) => {
                event.preventDefault();
                selectOnly(node.id, null);
                setContextMenu({ x: event.clientX, y: event.clientY, nodeId: node.id });
              }}
              onEdgeContextMenu={(event, edge) => {
                event.preventDefault();
                selectOnly(null, edge.id);
                setContextMenu({ x: event.clientX, y: event.clientY, edgeId: edge.id });
              }}
              onPaneContextMenu={(event) => {
                event.preventDefault();
                setContextMenu(null);
              }}
              onMoveStart={() => setContextMenu(null)}
              onPaneClick={() => {
                setRenamingId(null);
                setContextMenu(null);
                setLinkMode(null);
              }}
              isValidConnection={(c) => c.source !== c.target}
              connectionLineStyle={{ stroke: '#0ea5e9', strokeWidth: 2, strokeDasharray: '6 5' }}
              deleteKeyCode={['Delete', 'Backspace']}
              snapToGrid
              snapGrid={[8, 8]}
              minZoom={0.03}
              maxZoom={2}
              fitView
              fitViewOptions={{ padding: '8.333333333333334%' }}
              onlyRenderVisibleElements
              proOptions={{ hideAttribution: false }}
            >
              <Background id="minor" variant={BackgroundVariant.Lines} gap={24} color="#f1f3f7" lineWidth={1} />
              <Background id="major" variant={BackgroundVariant.Lines} gap={120} color="#e6e9ef" lineWidth={1} />
              <Controls position="bottom-left" showInteractive={false} />
              {/* The minimap draws every node, which costs more than the canvas on very large designs. */}
              {nodes.length <= MINIMAP_LIMIT && (
                <MiniMap
                  position="bottom-right"
                  pannable
                  zoomable
                  maskColor="rgba(241,245,249,0.7)"
                  nodeBorderRadius={8}
                  nodeColor={(n) => (n.type === 'vnet' ? colorOf((n.data.color as ColorId) ?? 'sky').tint : n.type === 'subnet' ? '#ffffff' : '#94a3b8')}
                  nodeStrokeColor={(n) => (n.type === 'vnet' ? colorOf((n.data.color as ColorId) ?? 'sky').accent : '#cbd5e1')}
                  className="!rounded-2xl !border !border-slate-200 !shadow-sm"
                />
              )}
              <PathOverlay result={trace} resolve={resolveVisible} />
              {linkMode && <LinkPreview sourceId={linkMode.sourceId} />}
            </ReactFlow>

            {linkMode && (
              <div className="pointer-events-none absolute left-1/2 top-4 z-20 flex -translate-x-1/2 justify-center">
                <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-sky-200 bg-white/95 py-1.5 pl-3 pr-1.5 text-[12.5px] shadow-[0_8px_30px_-12px_rgba(15,23,42,0.3)] backdrop-blur">
                  <span className="h-2 w-2 rounded-full bg-sky-500" />
                  <span className="font-semibold text-slate-700">
                    Link {String(nodes.find((n) => n.id === linkMode.sourceId)?.data.name ?? '')} to… pick one of the {linkMode.targets.size} highlighted
                  </span>
                  <button
                    type="button"
                    onClick={() => setLinkMode(null)}
                    className="rounded-full px-2 py-0.5 font-semibold text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    Cancel <span className="font-normal opacity-70">Esc</span>
                  </button>
                </div>
              </div>
            )}

            {trace && !linkMode && (
              <div className="pointer-events-none absolute left-1/2 top-4 z-10 flex -translate-x-1/2 justify-center">
                <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-slate-200 bg-white/95 py-1.5 pl-3 pr-1.5 text-[12.5px] shadow-[0_8px_30px_-12px_rgba(15,23,42,0.3)] backdrop-blur">
                  <span
                    className={cx(
                      'h-2 w-2 rounded-full',
                      trace.verdict === 'allowed' ? 'bg-emerald-500' : trace.verdict === 'asymmetric' ? 'bg-amber-500' : 'bg-rose-500'
                    )}
                  />
                  <span className="max-w-[46ch] truncate font-semibold text-slate-700">{trace.headline}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('simulate');
                      setRightOpen(true);
                    }}
                    className="rounded-full px-2 py-0.5 font-semibold text-sky-600 hover:bg-sky-50"
                  >
                    Details
                  </button>
                  <button
                    type="button"
                    onClick={() => setRequest(EMPTY_REQUEST)}
                    className="rounded-full px-2 py-0.5 font-semibold text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            {loaded && nodes.length === 0 && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
                <div className="pointer-events-auto w-full max-w-xl rounded-[28px] border border-slate-200/80 bg-white/95 p-8 shadow-[0_24px_80px_-28px_rgba(15,23,42,0.35)] backdrop-blur">
                  <div className="flex -space-x-2">
                    {(['vnet', 'subnet', 'vm', 'firewall', 'nsg', 'routeTable'] as ResourceKind[]).map((kind) => (
                      <span key={kind} className="flex h-10 w-10 items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm">
                        <KindIcon kind={kind} className="h-5 w-5" />
                      </span>
                    ))}
                  </div>
                  <h1 className="mt-5 text-[22px] font-bold tracking-tight text-slate-900">Design an Azure network and watch the traffic</h1>
                  <p className="mt-2 text-[14px] leading-relaxed text-slate-500">
                    Drag virtual networks, subnets, firewalls, NSGs and route tables onto the canvas. Then pick a source and a destination to see the route each packet takes, and where it gets blocked.
                  </p>
                  <div className="mt-5 flex flex-wrap gap-2">
                    <Button variant="primary" onClick={() => addResource('vnet')}>
                      <PlusIcon /> Add a virtual network
                    </Button>
                    {EXAMPLES.slice(0, 3).map((example) => (
                      <Button key={example.id} onClick={() => openExample(example.id)}>
                        <PlayIcon /> {example.title}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Toasts */}
            <div className="pointer-events-none absolute bottom-5 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-2">
              {toasts.map((t) => (
                <div
                  key={t.id}
                  className={cx(
                    'netsim-toast pointer-events-auto max-w-md rounded-2xl px-4 py-2.5 text-[13px] font-medium shadow-[0_12px_40px_-12px_rgba(15,23,42,0.4)]',
                    t.tone === 'error' ? 'bg-rose-600 text-white' : t.tone === 'success' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'
                  )}
                >
                  {t.text}
                </div>
              ))}
            </div>
          </main>

          {/* ---------- Results panel ---------- */}
          <aside
            className={cx(
              'z-10 flex shrink-0 flex-col overflow-hidden border-l border-slate-200/70 bg-white transition-[width] duration-300 ease-out',
              rightOpen ? 'w-[384px]' : 'w-0 border-l-0'
            )}
          >
            <div className="flex h-full w-[384px] flex-col">
              <nav className="flex shrink-0 gap-1 border-b border-slate-100 px-3 pb-2 pt-3">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={cx(
                      'relative flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[13px] font-semibold transition',
                      tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                    )}
                  >
                    {t.label}
                    {t.badge !== undefined && (
                      <span className={cx('min-w-[18px] rounded-full px-1.5 text-center text-[10.5px] font-bold leading-[18px]', t.badgeTone)}>{t.badge}</span>
                    )}
                  </button>
                ))}
              </nav>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {tab === 'inspect' && (
                  <InspectPanel
                    node={selectedNode}
                    edge={selectedEdge}
                    nodes={nodes}
                    edges={edges}
                    updateNode={updateNode}
                    updateEdge={updateEdge}
                    removeNode={removeNode}
                    removeEdge={removeEdge}
                    autoIp={autoIp}
                    selectNode={selectNode}
                  />
                )}
                {tab === 'simulate' && (
                  <SimulatePanel
                    endpoints={endpoints}
                    request={request}
                    onChange={setRequest}
                    result={trace}
                    suggestions={suggestions}
                    onSelectNode={selectNode}
                    names={dnsNames}
                  />
                )}
                {tab === 'routes' && <RoutesPanel topo={topo} selected={selectedNode} onSelectNode={selectNode} />}
                {tab === 'issues' && <IssuesPanel issues={issues} onSelectNode={selectNode} />}
              </div>
            </div>
          </aside>
        </div>

        {contextMenu && (
          <CanvasMenu
            menu={contextMenu}
            nodes={nodes}
            edges={edges}
            onClose={() => setContextMenu(null)}
            onRename={(id) => {
              showSettings();
              setRenamingId(id);
            }}
            onSettings={showSettings}
            onRemoveEdge={removeEdge}
            onRemoveNode={removeNode}
          />
        )}

        {/* ---------- Modals ---------- */}
        {modal?.type === 'replace' && (
          <Modal
            title={modal.title}
            onClose={() => setModal(null)}
            footer={
              <>
                <Button variant="ghost" onClick={() => setModal(null)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  onClick={() => {
                    setModal(null);
                    modal.action();
                  }}
                >
                  Discard changes
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    const action = modal.action;
                    void saveCurrent().then((ok) => {
                      if (!ok) return;
                      setModal(null);
                      action();
                    });
                  }}
                >
                  Save, then continue
                </Button>
              </>
            }
          >
            <p className="text-[14px] leading-relaxed text-slate-500">
              “{name}” has changes that are not in My designs. The draft in this browser will be replaced.
            </p>
          </Modal>
        )}
        {modal?.type === 'azure' && (
          <AzureImportModal
            onClose={() => setModal(null)}
            onImport={(result) => {
              setModal(null);
              guarded('Replace the canvas with the imported networks?', () => {
                loadDesign(result.design);
                window.history.replaceState(null, '', window.location.pathname);
                setModal({ type: 'importReport', result });
              });
            }}
          />
        )}
        {modal?.type === 'importReport' && (
          <Modal
            title="Imported from Azure"
            onClose={() => setModal(null)}
            width="max-w-xl"
            footer={
              <Button variant="primary" onClick={() => setModal(null)}>
                Done
              </Button>
            }
          >
            <p className="text-[14px] leading-relaxed text-slate-500">
              {modal.result.counts.vnets} virtual network{modal.result.counts.vnets === 1 ? '' : 's'} and {modal.result.counts.resources} resource
              {modal.result.counts.resources === 1 ? '' : 's'}. The layout is automatic, so drag things where you want them. Save the design to keep it in My
              designs.
            </p>
            {modal.result.notes.length > 0 && (
              <>
                <p className="mb-2 mt-4 text-[13px] font-semibold text-slate-700">What the simulator left out or approximated</p>
                <ul className="max-h-[40vh] list-disc space-y-1 overflow-auto rounded-2xl bg-amber-50 px-4 py-3 pl-8 text-[13px] text-amber-800">
                  {modal.result.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </>
            )}
          </Modal>
        )}
        {modal?.type === 'bicep' && (
          <Modal
            title="Export Bicep"
            onClose={() => setModal(null)}
            width="max-w-3xl"
            footer={
              <>
                <Button
                  variant="ghost"
                  onClick={() => {
                    void copyToClipboard(modal.code).then(
                      () => toast('Bicep copied.', 'success'),
                      () => toast('Could not copy the Bicep.', 'error')
                    );
                  }}
                >
                  <CopyIcon /> Copy
                </Button>
                <Button variant="primary" onClick={() => downloadText(modal.code, `${fileSlug()}.bicep`, 'text/plain')}>
                  <DownloadIcon /> Download main.bicep
                </Button>
              </>
            }
          >
            <p className="mb-3 text-[13px] leading-relaxed text-slate-400">
              A starting point for a resource group deployment. Azure picks some values itself (firewall and gateway IPs), and VMs and NVAs
              deploy as plain Ubuntu VMs. Comments in the file mark what to check.
            </p>
            {modal.notes.length > 0 && (
              <ul className="mb-3 list-disc space-y-1 rounded-2xl bg-amber-50 px-4 py-3 pl-8 text-[13px] text-amber-800">
                {modal.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
            <pre className="max-h-[55vh] overflow-auto rounded-2xl bg-slate-900 p-4 font-mono text-[12px] leading-relaxed text-slate-100">
              {modal.code}
            </pre>
          </Modal>
        )}
        {modal?.type === 'designs' && (
          <Modal title="My designs" onClose={() => setModal(null)} width="max-w-xl">
            <p className="mb-4 text-[13px] leading-relaxed text-slate-400">
              Stored in this browser only. Your current canvas is always kept as a draft, even if you never press Save.
            </p>
            {savedList.length === 0 && <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-[13px] text-slate-400">No saved designs yet.</p>}
            <div className="space-y-2">
              {savedList.map((item) => (
                <div key={item.id} className={cx('flex items-center gap-3 rounded-2xl border px-4 py-3', item.id === savedId ? 'border-sky-200 bg-sky-50/50' : 'border-slate-200')}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-semibold text-slate-700">{item.design.name}</p>
                    <p className="text-[12px] text-slate-400">
                      {item.design.nodes.length} resources · {new Date(item.updatedAt).toLocaleString()}
                      {item.id === savedId && ' · open now'}
                    </p>
                  </div>
                  <Button
                    onClick={() => {
                      setModal(null);
                      guarded(`Open “${item.design.name}”?`, () => loadDesign(item.design, { savedId: item.id }));
                    }}
                  >
                    Open
                  </Button>
                  <IconButton
                    label="Delete"
                    onClick={() => {
                      void deleteSaved(item.id).then(async (ok) => {
                        if (ok) {
                          if (item.id === savedId) setSavedId(undefined);
                        } else {
                          toast(`Could not delete “${item.design.name}”: the browser refused the change.`, 'error');
                        }
                        setSavedList(await listSaved());
                      });
                    }}
                    className="hover:bg-rose-50 hover:text-rose-500"
                  >
                    <TrashIcon />
                  </IconButton>
                </div>
              ))}
            </div>
          </Modal>
        )}

        <style jsx global>{`
          .netsim-root .react-flow__node {
            font-family: inherit;
          }
          .netsim-root .react-flow__pane::before {
            cursor: default;
          }
          .netsim-root .react-flow__pane.dragging::before {
            cursor: grabbing;
          }
          .netsim-toolbar {
            opacity: 0;
            pointer-events: none;
            transform-origin: bottom center;
            transition: opacity 120ms ease;
          }
          .react-flow__node.selected > div > .netsim-toolbar,
          .react-flow__node.selected > div > div > .netsim-toolbar {
            opacity: 1;
            pointer-events: all;
          }
          .netsim-root .react-flow.netsim-linking .netsim-toolbar {
            opacity: 0 !important;
            pointer-events: none !important;
          }
          .netsim-root .react-flow.netsim-linking .react-flow__pane::before {
            cursor: crosshair;
          }
          .netsim-anchor {
            opacity: 0 !important;
            pointer-events: none !important;
            width: 1px !important;
            height: 1px !important;
            min-width: 0 !important;
            min-height: 0 !important;
            border: 0 !important;
          }
          .netsim-candidate {
            cursor: pointer;
            outline: 2px dashed #38bdf8;
            outline-offset: 3px;
            animation: netsim-candidate 1.4s ease-in-out infinite;
          }
          @keyframes netsim-candidate {
            50% {
              outline-color: rgba(56, 189, 248, 0.35);
            }
          }
          .netsim-resize-handle {
            width: 8px !important;
            height: 8px !important;
            border-radius: 2px !important;
            background: #fff !important;
            border: 1.5px solid #0ea5e9 !important;
          }
          .netsim-resize-line {
            border-color: rgba(14, 165, 233, 0.35) !important;
          }
          .netsim-root .react-flow__controls {
            border-radius: 14px;
            overflow: hidden;
            border: 1px solid #e2e8f0;
            box-shadow: 0 8px 24px -12px rgba(15, 23, 42, 0.25);
          }
          .netsim-root .react-flow__controls-button {
            width: 32px;
            height: 32px;
            border-bottom: 1px solid #f1f5f9;
            color: #475569;
          }
          .netsim-root .react-flow__edge.selected .react-flow__edge-path {
            stroke: #0ea5e9 !important;
          }
          /* Connection labels and their remove buttons sit above nodes and the trace overlay. */
          .netsim-root .react-flow__edgelabel-renderer {
            z-index: 3000;
          }
          .netsim-root .react-flow__attribution {
            background: transparent;
            opacity: 0.5;
          }
          .netsim-flow {
            animation: netsim-dash 1.2s linear infinite;
          }
          @keyframes netsim-dash {
            to {
              stroke-dashoffset: -22;
            }
          }
          .netsim-pulse {
            animation: netsim-pulse 1.6s ease-in-out infinite;
          }
          @keyframes netsim-pulse {
            0%,
            100% {
              box-shadow: 0 0 0 0 rgba(244, 63, 94, 0.35);
            }
            50% {
              box-shadow: 0 0 0 6px rgba(244, 63, 94, 0);
            }
          }
          .netsim-toast {
            animation: netsim-toast-in 220ms ease-out;
          }
          @keyframes netsim-toast-in {
            from {
              opacity: 0;
              transform: translateY(8px) scale(0.98);
            }
          }
        `}</style>
      </div>
    </SimContext.Provider>
  );
}

const TEASER_EXAMPLE_ID = 'hub-spoke-firewall';

/** `teaser` shows a fixed example and never writes the visitor's draft, for the coming-soon preview. */
export default function Simulator({ teaser = false }: { teaser?: boolean }) {
  return (
    <ReactFlowProvider>
      <SimulatorInner teaser={teaser} />
    </ReactFlowProvider>
  );
}
