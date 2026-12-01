import { ViewportPortal, useReactFlow } from '@xyflow/react';
import type { TraceResult } from '@/lib/netsim/trace';
import { CONTAINER_KINDS, type FlowNode } from './flow';

interface Point {
  x: number;
  y: number;
}

function buildPath(points: Point[]): string {
  if (points.length < 2) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    // Bend each segment slightly to the left of its direction, so forward and
    // return paths between the same two nodes curve apart instead of overlapping.
    const bend = Math.min(60, length * 0.18);
    const cx = (a.x + b.x) / 2 + (-dy / length) * bend;
    const cy = (a.y + b.y) / 2 + (dx / length) * bend;
    d += ` Q ${cx} ${cy} ${b.x} ${b.y}`;
  }
  return d;
}

const COLORS = {
  allowed: '#10b981',
  blocked: '#f43f5e',
  asymmetric: '#f59e0b',
  return: '#818cf8',
};

export function PathOverlay({ result, nodes }: { result: TraceResult | null; nodes: FlowNode[] }) {
  const { getInternalNode } = useReactFlow();
  if (!result?.forward) return null;

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const anchor = (id: string): Point | null => {
    const internal = getInternalNode(id);
    const node = byId.get(id);
    if (!internal || !node) return null;
    const { x, y } = internal.internals.positionAbsolute;
    const width = internal.measured.width ?? 0;
    const height = internal.measured.height ?? 0;
    if (CONTAINER_KINDS.includes(node.type as never)) return { x: x + width / 2, y: y + height / 2 };
    return { x: x + width / 2, y: y + 33 };
  };
  const points = (ids: string[]) => ids.map(anchor).filter((p): p is Point => p !== null);

  const forward = points(result.forward.nodeIds);
  const back = result.ret ? points(result.ret.nodeIds) : [];
  const forwardColor =
    result.verdict === 'blocked' && !result.ret ? COLORS.blocked : result.verdict === 'asymmetric' ? COLORS.asymmetric : COLORS.allowed;
  const forwardPath = buildPath(forward);
  const returnPath = buildPath(back);
  const returnColor = result.verdict === 'blocked' ? COLORS.blocked : COLORS.return;

  return (
    <ViewportPortal>
      <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" style={{ zIndex: 1000 }} width={1} height={1}>
        <defs>
          <marker id="netsim-arrow-fwd" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={forwardColor} />
          </marker>
          <marker id="netsim-arrow-ret" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={returnColor} />
          </marker>
        </defs>
        {returnPath && (
          <g>
            <path d={returnPath} fill="none" stroke={returnColor} strokeOpacity={0.18} strokeWidth={10} strokeLinecap="round" />
            <path
              d={returnPath}
              fill="none"
              stroke={returnColor}
              strokeWidth={2.5}
              strokeDasharray="4 8"
              strokeLinecap="round"
              className="netsim-flow"
              markerEnd="url(#netsim-arrow-ret)"
            />
          </g>
        )}
        {forwardPath && (
          <g>
            <path d={forwardPath} fill="none" stroke={forwardColor} strokeOpacity={0.18} strokeWidth={12} strokeLinecap="round" />
            <path
              d={forwardPath}
              fill="none"
              stroke={forwardColor}
              strokeWidth={3}
              strokeDasharray="10 8"
              strokeLinecap="round"
              className="netsim-flow"
              markerEnd="url(#netsim-arrow-fwd)"
            />
            <circle r={5.5} fill="#fff" stroke={forwardColor} strokeWidth={3}>
              <animateMotion dur={`${Math.max(1.6, forward.length * 0.9)}s`} repeatCount="indefinite" path={forwardPath} />
            </circle>
          </g>
        )}
        {forward.length === 1 && (
          <circle cx={forward[0].x} cy={forward[0].y} r={36} fill="none" stroke={forwardColor} strokeWidth={2} strokeDasharray="4 6" />
        )}
      </svg>
    </ViewportPortal>
  );
}
