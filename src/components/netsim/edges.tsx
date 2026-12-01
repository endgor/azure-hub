import { memo } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getStraightPath,
  useInternalNode,
  type EdgeProps,
  type InternalNode,
} from '@xyflow/react';
import type { ConnectionData, PeeringData } from '@/lib/netsim/types';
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
};

export const FloatingEdge = memo(function FloatingEdge({ id, source, target, type, data, selected }: EdgeProps<FlowEdge>) {
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  if (!sourceNode || !targetNode) return null;

  const s = borderPoint(sourceNode, targetNode);
  const t = borderPoint(targetNode, sourceNode);
  const [path, labelX, labelY] = getStraightPath({ sourceX: s.x, sourceY: s.y, targetX: t.x, targetY: t.y });
  const kind = (type ?? 'association') as keyof typeof STYLE;
  const disabled = (kind === 'vpn' || kind === 'expressroute') && !(data as unknown as ConnectionData)?.enabled;
  const style = { ...STYLE[kind], ...(selected ? { stroke: '#0ea5e9' } : {}), opacity: disabled ? 0.35 : 1 };

  let label: string | null = null;
  if (kind === 'peering') {
    const peering = data as unknown as PeeringData;
    label = peering?.gatewayTransit && peering.gatewayTransit !== 'none' ? 'Peering · gateway transit' : 'Peering';
  } else if (kind === 'vpn') label = disabled ? 'VPN (off)' : 'Site-to-site VPN';
  else if (kind === 'expressroute') label = disabled ? 'ExpressRoute (off)' : 'ExpressRoute';

  return (
    <>
      <BaseEdge id={id} path={path} style={style} interactionWidth={18} />
      {label && (
        <EdgeLabelRenderer>
          <div
            className={cx(
              'nodrag nopan absolute rounded-full border bg-white/95 px-2.5 py-0.5 text-[10.5px] font-semibold shadow-sm backdrop-blur',
              selected ? 'border-sky-300 text-sky-600' : 'border-slate-200 text-slate-500'
            )}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: 'all' }}
          >
            {label}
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
};
