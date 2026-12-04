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
    const bend = Math.min(36, length * 0.1);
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

const length = (points: Point[]) =>
  points.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - points[i].x, point.y - points[i].y), 0);

/**
 * A single packet: out along the request path, then back along the reply path,
 * changing colour at the turnaround. Moves at a constant speed.
 */
function Packet({
  forward,
  back,
  forwardPath,
  returnPath,
  forwardColor,
  returnColor,
}: {
  forward: Point[];
  back: Point[];
  forwardPath: string;
  returnPath: string;
  forwardColor: string;
  returnColor: string;
}) {
  const out = length(forward);
  const home = returnPath ? length(back) : 0;
  const total = out + home;
  if (total === 0) return null;
  const path = returnPath ? `${forwardPath} ${returnPath}` : forwardPath;
  const dur = `${Math.max(2, total / 170)}s`;
  const turn = (out / total).toFixed(4);
  return (
    <circle key={path} r={3.5} fill={forwardColor} stroke="#fff" strokeWidth={1.5}>
      <animateMotion dur={dur} repeatCount="indefinite" path={path} calcMode="paced" />
      {returnPath && (
        <animate attributeName="fill" dur={dur} repeatCount="indefinite" calcMode="discrete" values={`${forwardColor};${returnColor}`} keyTimes={`0;${turn}`} />
      )}
    </circle>
  );
}

/**
 * `resolve` maps a node to the one actually on screen: a resource inside a collapsed
 * VNet or subnet is drawn at that container.
 */
export function PathOverlay({ result, resolve }: { result: TraceResult | null; resolve: (id: string) => string }) {
  const { getInternalNode } = useReactFlow<FlowNode>();
  if (!result?.forward) return null;

  const anchor = (id: string): Point | null => {
    const internal = getInternalNode(resolve(id));
    if (!internal) return null;
    const { x, y } = internal.internals.positionAbsolute;
    const width = internal.measured.width ?? internal.width ?? 0;
    const height = internal.measured.height ?? internal.height ?? 0;
    if (CONTAINER_KINDS.includes(internal.type as never)) return { x: x + width / 2, y: y + height / 2 };
    return { x: x + width / 2, y: y + 33 };
  };
  // Hops inside the same collapsed container land on the same point; keep one.
  const points = (ids: string[]) =>
    ids
      .map(anchor)
      .filter((p): p is Point => p !== null)
      .filter((p, i, list) => i === 0 || p.x !== list[i - 1].x || p.y !== list[i - 1].y);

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
          <marker id="netsim-arrow-fwd" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill={forwardColor} />
          </marker>
          <marker id="netsim-arrow-ret" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill={returnColor} />
          </marker>
        </defs>
        {returnPath && (
          <g>
            <path
              d={returnPath}
              fill="none"
              stroke={returnColor}
              strokeOpacity={0.7}
              strokeWidth={1.5}
              strokeDasharray="2 5"
              strokeLinecap="round"
              className="netsim-flow"
              markerEnd="url(#netsim-arrow-ret)"
            />
          </g>
        )}
        {forwardPath && (
          <g>
            <path
              d={forwardPath}
              fill="none"
              stroke={forwardColor}
              strokeWidth={2}
              strokeDasharray="6 5"
              strokeLinecap="round"
              className="netsim-flow"
              markerEnd="url(#netsim-arrow-fwd)"
            />
          </g>
        )}
        {forwardPath && <Packet forward={forward} back={back} forwardPath={forwardPath} returnPath={returnPath} forwardColor={forwardColor} returnColor={returnColor} />}
        {forward.length === 1 && (
          <circle cx={forward[0].x} cy={forward[0].y} r={36} fill="none" stroke={forwardColor} strokeWidth={1.5} strokeDasharray="3 5" />
        )}
      </svg>
    </ViewportPortal>
  );
}
