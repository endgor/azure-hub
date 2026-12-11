import { memo } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getStraightPath,
  useInternalNode,
  useViewportStore,
  type EdgeProps,
  type InternalNode,
} from '@xyflow/react';
import type { ConnectionData, PeeringData } from '@/lib/netsim/types';
import { useSimActions, useSimSelect } from './context';
import { DETAIL_ZOOM } from './nodes';
import type { FlowEdge } from './flow';
import { cx } from './ui';

function center(node: InternalNode) {
  const { x, y } = node.internals.positionAbsolute;
  return { x: x + (node.measured.width ?? 0) / 2, y: y + (node.measured.height ?? 0) / 2 };
}

/** Point where the line from `node`'s centre towards `other` crosses `node`'s border. */
function borderPoint(node: InternalNode, other: InternalNode) {
  const w = (node.measured.width ?? 0) / 2;
  const h = (node.measured.height ?? 0) / 2;
  const c = center(node);
  const o = center(other);
  if (w === 0 || h === 0) return c;
  const xx1 = (o.x - c.x) / (2 * w) - (o.y - c.y) / (2 * h);
  const yy1 = (o.x - c.x) / (2 * w) + (o.y - c.y) / (2 * h);
  const a = 1 / (Math.abs(xx1) + Math.abs(yy1) || 1);
  const xx3 = a * xx1;
  const yy3 = a * yy1;
  return { x: w * (xx3 + yy3) + c.x, y: h * (-xx3 + yy3) + c.y };
}

const STYLE = {
  peering: { stroke: '#a78bfa', strokeWidth: 2.25 },
  vpn: { stroke: '#f59e0b', strokeWidth: 2.25, strokeDasharray: '7 5' },
  expressroute: { stroke: '#f97316', strokeWidth: 3.5 },
  association: { stroke: '#94a3b8', strokeWidth: 1.5, strokeDasharray: '2 5', strokeLinecap: 'round' as const },
  backend: { stroke: '#2dd4bf', strokeWidth: 1.75, strokeDasharray: '6 4', strokeLinecap: 'round' as const },
  bgp: { stroke: '#c084fc', strokeWidth: 1.75, strokeDasharray: '1 5', strokeLinecap: 'round' as const },
  dnsLink: { stroke: '#64748b', strokeWidth: 1.5, strokeDasharray: '8 4', strokeLinecap: 'round' as const },
  zoneGroup: { stroke: '#94a3b8', strokeWidth: 1.25, strokeDasharray: '1 4', strokeLinecap: 'round' as const },
  hubConnection: { stroke: '#38bdf8', strokeWidth: 2.25 },
  hubSite: { stroke: '#f59e0b', strokeWidth: 2.25, strokeDasharray: '7 5' },
};

export const FloatingEdge = memo(function FloatingEdge({ id, source, target, type, data, selected }: EdgeProps<FlowEdge>) {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  const hovered = useSimSelect((s) => s.hoveredEdgeId === id);
  const zoomedOut = useViewportStore((s) => s.transform[2] < DETAIL_ZOOM);
  const { setHoveredEdge, removeEdge } = useSimActions();
  if (!sourceNode || !targetNode) return null;
  const showControls = selected || hovered;
  const removeLabel =
    type === 'association' || type === 'zoneGroup' ? 'Detach' : type === 'backend' ? 'Remove from backend pool' : 'Remove connection';
  const removeButton = (
    <button
      type="button"
      title={removeLabel}
      aria-label={removeLabel}
      onClick={(event) => {
        event.stopPropagation();
        removeEdge(id);
      }}
      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-slate-800 text-white transition hover:bg-rose-500"
    >
      <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round">
        <path d="M7 7l10 10M17 7L7 17" />
      </svg>
    </button>
  );
  const hoverProps = {
    onMouseEnter: () => setHoveredEdge(id),
    onMouseLeave: () => setHoveredEdge(null),
  };

  const s = borderPoint(sourceNode, targetNode);
  const t = borderPoint(targetNode, sourceNode);
  const [path, labelX, labelY] = getStraightPath({ sourceX: s.x, sourceY: s.y, targetX: t.x, targetY: t.y });
  const kind = (type ?? 'association') as keyof typeof STYLE;
  const disabled = (kind === 'vpn' || kind === 'expressroute') && !(data as unknown as ConnectionData)?.enabled;
  const style = {
    ...STYLE[kind],
    ...(showControls && kind === 'association' ? { stroke: '#64748b', strokeWidth: 2 } : {}),
    ...(showControls && kind === 'backend' ? { stroke: '#0d9488', strokeWidth: 2.25 } : {}),
    ...(selected ? { stroke: '#0ea5e9' } : {}),
    opacity: disabled ? 0.35 : 1,
  };

  let label: string | null = null;
  if (kind === 'peering') {
    const peering = data as unknown as PeeringData;
    label = peering?.gatewayTransit && peering.gatewayTransit !== 'none' ? 'Peering · gateway transit' : 'Peering';
  } else if (kind === 'vpn') label = disabled ? 'VPN (off)' : 'Site-to-site VPN';
  else if (kind === 'expressroute') label = disabled ? 'ExpressRoute (off)' : 'ExpressRoute';
  else if (kind === 'bgp') label = 'BGP';
  else if (kind === 'dnsLink') label = (data as { autoRegistration?: boolean })?.autoRegistration ? 'DNS link · autoregistration' : 'DNS link';
  else if (kind === 'hubConnection') label = 'Hub connection';
  else if (kind === 'hubSite') label = (data as { type?: string })?.type === 'expressroute' ? 'ExpressRoute' : 'Site-to-site VPN';

  return (
    <>
      <BaseEdge id={id} path={path} style={style} interactionWidth={18} />
      {label && (!zoomedOut || showControls) && (
        <EdgeLabelRenderer>
          <div
            {...hoverProps}
            className={cx(
              'nodrag nopan absolute flex items-center gap-1.5 rounded-full border bg-white/95 py-0.5 pl-2.5 text-[10.5px] font-semibold shadow-sm backdrop-blur',
              showControls ? 'pr-0.5' : 'pr-2.5',
              selected ? 'border-sky-300 text-sky-600' : 'border-slate-200 text-slate-500'
            )}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: 'all' }}
          >
            {label}
            {showControls && removeButton}
          </div>
        </EdgeLabelRenderer>
      )}
      {!label && showControls && (
        <EdgeLabelRenderer>
          <div
            {...hoverProps}
            className="nodrag nopan absolute flex items-center gap-1 rounded-full border border-slate-200 bg-white py-0.5 pl-2 pr-0.5 text-[10.5px] font-semibold text-slate-500 shadow-sm"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: 'all' }}
          >
            {kind === 'backend' ? 'Backend pool' : kind === 'zoneGroup' ? 'Zone group' : 'Detach'}
            {removeButton}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

export const EDGE_TYPES = {
  peering: FloatingEdge,
  vpn: FloatingEdge,
  expressroute: FloatingEdge,
  association: FloatingEdge,
  backend: FloatingEdge,
  bgp: FloatingEdge,
  dnsLink: FloatingEdge,
  zoneGroup: FloatingEdge,
  hubConnection: FloatingEdge,
  hubSite: FloatingEdge,
};
