import { memo, useEffect, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, useViewportStore, type NodeProps } from '@xyflow/react';
import { COLORS, colorOf } from '@/lib/netsim/colors';
import type {
  ColorId,
  DataByKind,
  NsgData,
  OnPremisesData,
  ResourceKind,
  RouteTableData,
  SubnetData,
  VnetData,
} from '@/lib/netsim/types';
import { useSimActions, useSimSelect, type Attachment, type CollapsedSummary, type TraceMark } from './context';
import type { FlowNode } from './flow';
import { cx, KindIcon } from './ui';

/**
 * Invisible anchors. Edges are drawn by the floating edge component, but React Flow
 * still needs a source and a target handle on every node to render them.
 */
/** Below this zoom, nodes drop labels, shadows and hover affordances so thousands of them stay cheap to draw. */
export const DETAIL_ZOOM = 0.45;
const useZoomedOut = () => useViewportStore((s) => s.transform[2] < DETAIL_ZOOM);

const NO_ATTACHMENTS: Attachment[] = [];

function Anchors() {
  return (
    <>
      <Handle type="source" position={Position.Right} isConnectable={false} className="netsim-anchor" />
      <Handle type="target" position={Position.Left} isConnectable={false} className="netsim-anchor" />
    </>
  );
}

type Side = 'top' | 'right' | 'bottom' | 'left';

const PLUS_POSITION: Record<Side, string> = {
  top: 'left-1/2 -top-3 -translate-x-1/2',
  bottom: 'left-1/2 -bottom-3 -translate-x-1/2',
  left: '-left-3 top-1/2 -translate-y-1/2',
  right: '-right-3 top-1/2 -translate-y-1/2',
};

/**
 * A "+" on the side of the node nearest the pointer (snapped to the middle of that side).
 * Only shown while the node can still be linked to something. Clicking it starts link mode.
 */
function LinkButton({ nodeId }: { nodeId: string }) {
  const linkSourceId = useSimSelect((s) => s.linkSourceId);
  const { canLink, startLink } = useSimActions();
  const anchor = useRef<HTMLSpanElement>(null);
  const [side, setSide] = useState<Side | null>(null);

  useEffect(() => {
    const box = anchor.current?.parentElement;
    const node = box?.closest('.react-flow__node');
    if (!box || !(node instanceof HTMLElement)) return;
    const onMove = (event: PointerEvent) => {
      if ((event.target as HTMLElement).closest('.netsim-plus')) return;
      const rect = box.getBoundingClientRect();
      const distances: Record<Side, number> = {
        top: Math.abs(event.clientY - rect.top),
        bottom: Math.abs(rect.bottom - event.clientY),
        left: Math.abs(event.clientX - rect.left),
        right: Math.abs(rect.right - event.clientX),
      };
      const nearest = (Object.keys(distances) as Side[]).reduce((best, key) => (distances[key] < distances[best] ? key : best), 'right');
      setSide((current) => (current === nearest ? current : nearest));
    };
    const onLeave = () => setSide(null);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerleave', onLeave);
    return () => {
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  // Only asked while the pointer is over the node, so it costs nothing for the rest.
  const visible = side !== null && !linkSourceId && canLink(nodeId);
  return (
    <>
      <span ref={anchor} hidden />
      {visible && (
        <button
          type="button"
          title="Link to…"
          aria-label="Link to another resource"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            startLink(nodeId);
          }}
          className={cx(
            'netsim-plus nodrag nopan absolute z-20 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-sky-500 text-white shadow-[0_0_0_2.5px_#fff,0_4px_12px_-2px_rgba(14,165,233,0.55)] transition-colors hover:bg-sky-600',
            PLUS_POSITION[side]
          )}
        >
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      )}
    </>
  );
}

/** How a node looks while another node is choosing what to link to. */
function useLinkState(id: string): 'source' | 'target' | 'dim' | null {
  return useSimSelect((s) => {
    if (!s.linkSourceId) return null;
    if (id === s.linkSourceId) return 'source';
    return s.linkTargetIds.has(id) ? 'target' : 'dim';
  });
}

const toolIcon = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, className: 'h-[15px] w-[15px]', 'aria-hidden': true };

/** Floating actions above the selected node: rename, color and delete. */
function NodeToolbar({ nodeId, color, align = 'center' }: { nodeId: string; color?: ColorId; align?: 'center' | 'left' }) {
  const { startRename, removeNode, setColor } = useSimActions();
  const [palette, setPalette] = useState(false);
  const button = 'flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-800';
  return (
    <div
      className={cx('netsim-toolbar nodrag nopan absolute bottom-full z-10 pb-4', align === 'center' ? 'left-1/2 -translate-x-1/2' : 'left-3')}
      onMouseLeave={() => setPalette(false)}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-0.5 rounded-xl border border-slate-200/80 bg-white/95 p-0.5 shadow-[0_6px_20px_-8px_rgba(15,23,42,0.35)] backdrop-blur">
        <button type="button" title="Rename (F2)" aria-label="Rename" className={button} onClick={() => startRename(nodeId)}>
          <svg {...toolIcon}>
            <path d="M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16v4z" />
            <path d="M13.5 6.5l4 4" />
          </svg>
        </button>
        <button type="button" title="Color" aria-label="Color" className={button} onClick={() => setPalette((v) => !v)}>
          <span className="h-3.5 w-3.5 rounded-full ring-1 ring-slate-300" style={{ background: color && color !== 'none' ? colorOf(color).accent : '#fff' }} />
        </button>
        <button type="button" title="Delete" aria-label="Delete" className={cx(button, 'hover:bg-rose-50 hover:text-rose-500')} onClick={() => removeNode(nodeId)}>
          <svg {...toolIcon}>
            <path d="M5 7h14M10 11v6M14 11v6M7 7l1 12a2 2 0 002 2h4a2 2 0 002-2l1-12M9.5 7V5h5v2" />
          </svg>
        </button>
      </div>
      {palette && (
        <div className="absolute left-0 top-full mt-[-4px] flex gap-1 rounded-xl border border-slate-200/80 bg-white p-1.5 shadow-[0_6px_20px_-8px_rgba(15,23,42,0.35)]">
          {COLORS.map((option) => (
            <button
              key={option.id}
              type="button"
              title={option.label}
              aria-label={`Color ${option.label}`}
              onClick={() => {
                setColor(nodeId, option.id);
                setPalette(false);
              }}
              className={cx('h-5 w-5 rounded-full transition hover:scale-110', (color ?? 'none') === option.id ? 'ring-2 ring-slate-700 ring-offset-1' : 'ring-1 ring-slate-200')}
              style={{ background: option.id === 'none' ? '#fff' : option.tint }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function InlineName({ id, name, className }: { id: string; name: string; className?: string }) {
  const editing = useSimSelect((s) => s.renamingId === id);
  const { rename } = useSimActions();
  const [value, setValue] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setValue(name);
      requestAnimationFrame(() => inputRef.current?.select());
    }
  }, [editing, name]);

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => rename(id, value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') rename(id, value);
          if (event.key === 'Escape') rename(id, null);
          event.stopPropagation();
        }}
        className={cx('nodrag nopan w-full min-w-0 rounded-md border border-sky-300 bg-white px-1 outline-none ring-2 ring-sky-100', className)}
        aria-label="Rename"
      />
    );
  }
  return (
    <span
      className={cx('truncate', className)}
      title={`${name} (double-click to rename)`}
    >
      {name}
    </span>
  );
}

const ISSUE_DOT: Record<string, string> = { error: 'bg-rose-500', warning: 'bg-amber-400', info: 'bg-sky-400' };

function markRing(mark: TraceMark | undefined): string {
  switch (mark) {
    case 'blocked':
      return 'ring-2 ring-rose-400 netsim-pulse';
    case 'source':
    case 'destination':
      return 'ring-2 ring-sky-400/70';
    case 'path':
      return 'ring-2 ring-emerald-400/60';
    case 'return':
      return 'ring-2 ring-indigo-300/70';
    default:
      return '';
  }
}

/* ------------------------------------------------------------------ */
/* Containers                                                         */
/* ------------------------------------------------------------------ */

function CollapseToggle({ id, collapsed }: { id: string; collapsed: boolean }) {
  const { toggleCollapse } = useSimActions();
  return (
    <button
      type="button"
      title={collapsed ? 'Expand' : 'Collapse'}
      aria-label={collapsed ? 'Expand' : 'Collapse'}
      aria-expanded={!collapsed}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        toggleCollapse(id);
      }}
      className="nodrag nopan flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white hover:text-slate-700"
    >
      <svg viewBox="0 0 24 24" className={cx('h-4 w-4 transition-transform', collapsed && '-rotate-90')} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>
  );
}

const KIND_LABEL: Record<string, [string, string]> = {
  vm: ['VM', 'VMs'],
  nva: ['NVA', 'NVAs'],
  privateEndpoint: ['private endpoint', 'private endpoints'],
  loadBalancer: ['load balancer', 'load balancers'],
  appGateway: ['app gateway', 'app gateways'],
  firewall: ['firewall', 'firewalls'],
  vpnGateway: ['VPN gateway', 'VPN gateways'],
  erGateway: ['ER gateway', 'ER gateways'],
  bastion: ['Bastion', 'Bastions'],
  routeServer: ['Route Server', 'Route Servers'],
};

/** What a collapsed container holds, e.g. "4 subnets · 100 VMs · 1 load balancer". */
function CollapsedChips({ summary, showSubnets }: { summary: CollapsedSummary; showSubnets: boolean }) {
  const parts: string[] = [];
  if (showSubnets) parts.push(`${summary.subnets} subnet${summary.subnets === 1 ? '' : 's'}`);
  for (const [kind, count] of summary.kinds) {
    const label = KIND_LABEL[kind] ?? [kind, kind];
    parts.push(`${count} ${label[count === 1 ? 0 : 1]}`);
  }
  if (parts.length === 0) parts.push('empty');
  return (
    <div className="flex flex-wrap gap-1 px-4 pt-2">
      {parts.map((part) => (
        <span key={part} className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-500 ring-1 ring-slate-200/70">
          {part}
        </span>
      ))}
    </div>
  );
}

export const VnetNode = memo(function VnetNode({ id, data, selected }: NodeProps<FlowNode>) {
  const vnet = data as unknown as VnetData;
  const color = colorOf(vnet.color ?? 'sky');
  const issue = useSimSelect((s) => s.issueLevels.get(id));
  const summary = useSimSelect((s) => s.collapsed.get(id));
  const marked = useSimSelect((s) => s.traceMarks.get(id));
  const zoomedOut = useZoomedOut();
  const link = useLinkState(id);
  return (
    <>
      {!summary && (
        <NodeResizer
          isVisible={selected}
          minWidth={280}
          minHeight={180}
          color={color.accent}
          handleClassName="netsim-resize-handle"
          lineClassName="netsim-resize-line"
        />
      )}
      <div
        className={cx(
          'relative h-full w-full rounded-[26px] border-[1.5px]',
          !zoomedOut && 'transition-[box-shadow,opacity]',
          selected && 'shadow-[0_0_0_4px_rgba(14,165,233,0.12)]',
          link === 'target' && 'netsim-candidate',
          link === 'dim' && 'opacity-40',
          summary && markRing(marked)
        )}
        style={{ background: color.fill, borderColor: `${color.accent}66` }}
      >
        <div className="flex items-center gap-2.5 px-4 pt-3.5">
          <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white', !zoomedOut && 'shadow-sm')}>
            <KindIcon kind="vnet" className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {zoomedOut ? (
                <span className="truncate text-[22px] font-bold text-slate-800">{vnet.name}</span>
              ) : (
                <InlineName id={id} name={vnet.name} className="text-[14px] font-bold text-slate-800" />
              )}
              {issue && <span className={cx('h-2 w-2 shrink-0 rounded-full', ISSUE_DOT[issue])} />}
            </div>
            {!zoomedOut && (
              <div className="flex flex-wrap gap-1">
                {vnet.addressSpaces.map((space) => (
                  <span key={space} className="text-[11.5px] font-medium tabular-nums text-slate-500">
                    {space}
                  </span>
                ))}
                <span className="text-[11.5px] text-slate-400">· {vnet.region}</span>
              </div>
            )}
          </div>
          {!zoomedOut && <CollapseToggle id={id} collapsed={Boolean(summary)} />}
        </div>
        {summary && <CollapsedChips summary={summary} showSubnets />}
        <Anchors />
        {!zoomedOut && <LinkButton nodeId={id} />}
        {!zoomedOut && <NodeToolbar nodeId={id} color={vnet.color} align="left" />}
      </div>
    </>
  );
});

const SPECIAL_SUBNET_TINT: Record<string, string> = {
  azurefirewallsubnet: '#fff1f2',
  gatewaysubnet: '#fffbeb',
  azurebastionsubnet: '#f0fdf4',
};

export const SubnetNode = memo(function SubnetNode({ id, data, selected }: NodeProps<FlowNode>) {
  const subnet = data as unknown as SubnetData;
  const attached = useSimSelect((s) => s.attachments.get(id)) ?? NO_ATTACHMENTS;
  const issue = useSimSelect((s) => s.issueLevels.get(id));
  const summary = useSimSelect((s) => s.collapsed.get(id));
  const marked = useSimSelect((s) => s.traceMarks.get(id));
  const { removeEdge } = useSimActions();
  const zoomedOut = useZoomedOut();
  const link = useLinkState(id);
  const color = subnet.color && subnet.color !== 'none' ? colorOf(subnet.color) : null;
  const background = color?.fill ?? SPECIAL_SUBNET_TINT[subnet.name.toLowerCase()] ?? '#ffffff';
  return (
    <>
      {!summary && (
        <NodeResizer
          isVisible={selected}
          minWidth={190}
          minHeight={140}
          color="#0ea5e9"
          handleClassName="netsim-resize-handle"
          lineClassName="netsim-resize-line"
        />
      )}
      <div
        className={cx(
          'relative h-full w-full rounded-[18px] border bg-white/90',
          !zoomedOut && 'shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-[box-shadow,opacity]',
          selected ? 'border-sky-300 shadow-[0_0_0_4px_rgba(14,165,233,0.12)]' : 'border-slate-200',
          link === 'target' && 'netsim-candidate',
          link === 'dim' && 'opacity-40',
          summary && markRing(marked)
        )}
        style={{ background, borderColor: color && !selected ? `${color.accent}80` : undefined }}
      >
        <div className="flex items-start gap-2 px-3 pt-2.5">
          <KindIcon kind="subnet" className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="flex items-center gap-1.5">
              {zoomedOut ? (
                <span className="truncate text-[16px] font-semibold text-slate-700">{subnet.name}</span>
              ) : (
                <InlineName id={id} name={subnet.name} className="text-[12.5px] font-semibold text-slate-700" />
              )}
              {issue && <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', ISSUE_DOT[issue])} />}
            </div>
            {!zoomedOut && <span className="text-[11px] tabular-nums text-slate-400">{subnet.cidr}</span>}
          </div>
          {!zoomedOut && attached.length > 0 && (
            <div className="flex gap-1">
              {attached.map((item) => (
                <span
                  key={item.id}
                  title={`${item.name} attached`}
                  className="group/badge relative flex h-6 w-6 items-center justify-center rounded-lg border border-slate-200 bg-white shadow-sm"
                >
                  <KindIcon kind={item.kind} className="h-3.5 w-3.5" />
                  <button
                    type="button"
                    title={`Detach ${item.name}`}
                    aria-label={`Detach ${item.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      removeEdge(item.edgeId);
                    }}
                    className="nodrag nopan absolute -right-1.5 -top-1.5 hidden h-4 w-4 items-center justify-center rounded-full bg-slate-800 text-white shadow ring-2 ring-white transition hover:bg-rose-500 group-hover/badge:flex"
                  >
                    <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round">
                      <path d="M7 7l10 10M17 7L7 17" />
                    </svg>
                  </button>
                </span>
              ))}
            </div>
          )}
          {!zoomedOut && <CollapseToggle id={id} collapsed={Boolean(summary)} />}
        </div>
        {summary && (
          <div className="-mx-1">
            <CollapsedChips summary={summary} showSubnets={false} />
          </div>
        )}
        <Anchors />
        {!zoomedOut && <LinkButton nodeId={id} />}
        {!zoomedOut && <NodeToolbar nodeId={id} color={subnet.color} align="left" />}
      </div>
    </>
  );
});

/* ------------------------------------------------------------------ */
/* Resources                                                          */
/* ------------------------------------------------------------------ */

function subtitle(kind: ResourceKind, data: Record<string, unknown>, internal: boolean): string {
  switch (kind) {
    case 'routeServer':
      return 'ASN 65515';
    case 'privateDnsZone':
      return String(data.zoneName ?? '');
    case 'vwanHub':
      return `${String(data.addressPrefix ?? '')}${data.secured ? ' · secured' : ''}`;
    case 'loadBalancer':
      return internal ? `${String(data.privateIp ?? '')} · internal` : `${String(data.publicFrontendIp ?? '')} · public`;
    case 'nsg': {
      const count = (data as unknown as NsgData).rules.length;
      return `${count} rule${count === 1 ? '' : 's'}`;
    }
    case 'routeTable': {
      const count = (data as unknown as RouteTableData).routes.length;
      return `${count} route${count === 1 ? '' : 's'}`;
    }
    case 'natGateway':
      return 'Outbound SNAT';
    case 'onPremises':
      return (data as unknown as OnPremisesData).addressPrefixes.join(', ');
    case 'internet':
      return String(data.hostIp ?? '');
    default:
      return String(data.privateIp ?? '');
  }
}

export const ResourceNode = memo(function ResourceNode({ id, type, data, selected, parentId }: NodeProps<FlowNode>) {
  const kind = type as ResourceKind;
  const named = data as unknown as DataByKind['vm'] & { color?: ColorId };
  const mark = useSimSelect((s) => s.traceMarks.get(id));
  const issue = useSimSelect((s) => s.issueLevels.get(id));
  const zoomedOut = useZoomedOut();
  const link = useLinkState(id);
  const color = named.color && named.color !== 'none' ? colorOf(named.color) : null;

  if (zoomedOut) {
    // Same footprint as the detailed node, so switching levels never re-measures anything.
    return (
      <div className={cx('flex h-[96px] w-[104px] justify-center pt-1', link === 'dim' && 'opacity-35')}>
        <div
          className={cx(
            'relative flex h-[58px] w-[58px] items-center justify-center rounded-[18px] border bg-white',
            selected ? 'border-sky-400' : 'border-slate-200',
            link === 'target' && 'netsim-candidate',
            markRing(mark)
          )}
          style={color && !selected ? { borderColor: color.accent, background: color.fill } : undefined}
        >
          <KindIcon kind={kind} className="h-8 w-8" />
          {issue && <span className={cx('absolute -right-1 -top-1 h-3 w-3 rounded-full', ISSUE_DOT[issue])} />}
          <Anchors />
        </div>
      </div>
    );
  }

  const hasPublicIp =
    (kind === 'loadBalancer' && !parentId) ||
    (kind === 'appGateway' && Boolean(data.publicFrontend)) ||
    ('publicIp' in named && named.publicIp && kind !== 'firewall');

  return (
    <div className={cx('group relative flex h-[96px] w-[104px] flex-col items-center pt-1 transition-opacity', link === 'dim' && 'opacity-35')}>
      <NodeToolbar nodeId={id} color={named.color} />
      <div
        className={cx(
          'relative flex h-[58px] w-[58px] items-center justify-center rounded-[18px] border bg-white transition-all duration-200',
          'shadow-[0_1px_2px_rgba(15,23,42,0.06),0_6px_16px_-8px_rgba(15,23,42,0.18)] group-hover:-translate-y-0.5 group-hover:shadow-[0_2px_4px_rgba(15,23,42,0.06),0_12px_24px_-10px_rgba(15,23,42,0.25)]',
          selected ? 'border-sky-400 ring-4 ring-sky-100' : 'border-slate-200/90',
          link === 'source' && 'border-sky-400 ring-4 ring-sky-100',
          link === 'target' && 'netsim-candidate',
          markRing(mark)
        )}
        style={color && !selected ? { borderColor: color.accent, background: color.fill } : undefined}
      >
        <KindIcon kind={kind} className="h-8 w-8" />
        {issue && <span className={cx('absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-white', ISSUE_DOT[issue])} />}
        {hasPublicIp && (
          <span title="Has a public IP" className="absolute -bottom-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-white shadow ring-1 ring-slate-200">
            <KindIcon kind="internet" className="h-3 w-3" />
          </span>
        )}
        {(mark === 'source' || mark === 'destination') && (
          <span className="absolute -left-2 -top-2 rounded-full bg-sky-500 px-1.5 text-[8.5px] font-bold uppercase leading-[15px] tracking-wide text-white shadow-sm">
            {mark === 'source' ? 'From' : 'To'}
          </span>
        )}
        <Anchors />
        <LinkButton nodeId={id} />
      </div>
      <div className="mt-1.5 w-full px-0.5 text-center leading-tight">
        <InlineName id={id} name={named.name} className="block text-[12px] font-semibold text-slate-700" />
        <span className="block truncate text-[10.5px] tabular-nums text-slate-400">{subtitle(kind, data, Boolean(parentId))}</span>
      </div>
    </div>
  );
});

export const NODE_TYPES = {
  vnet: VnetNode,
  subnet: SubnetNode,
  vm: ResourceNode,
  firewall: ResourceNode,
  nva: ResourceNode,
  vpnGateway: ResourceNode,
  erGateway: ResourceNode,
  bastion: ResourceNode,
  privateEndpoint: ResourceNode,
  loadBalancer: ResourceNode,
  appGateway: ResourceNode,
  routeServer: ResourceNode,
  privateDnsZone: ResourceNode,
  vwanHub: ResourceNode,
  nsg: ResourceNode,
  routeTable: ResourceNode,
  natGateway: ResourceNode,
  onPremises: ResourceNode,
  internet: ResourceNode,
};
