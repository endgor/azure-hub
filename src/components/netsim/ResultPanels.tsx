import { useEffect, useMemo, useRef, useState } from 'react';
import { CATALOG, ENDPOINT_KINDS } from '@/lib/netsim/catalog';
import type { SuggestedTrace } from '@/lib/netsim/examples';
import { formatIp } from '@/lib/netsim/ip';
import { effectiveRoutes } from '@/lib/netsim/routes';
import type { Topology } from '@/lib/netsim/topology';
import type { Hop, PathResult, TraceRequest, TraceResult } from '@/lib/netsim/trace';
import type { Issue } from '@/lib/netsim/validate';
import type { ResourceKind } from '@/lib/netsim/types';
import type { FlowNode } from './flow';
import { cx, Field, inputClass, KindIcon, SearchIcon, Segmented, SwapIcon } from './ui';

/* ------------------------------------------------------------------ */
/* Simulate                                                           */
/* ------------------------------------------------------------------ */

const QUICK_PORTS = [
  { port: 22, label: 'SSH' },
  { port: 80, label: 'HTTP' },
  { port: 443, label: 'HTTPS' },
  { port: 1433, label: 'SQL' },
  { port: 3389, label: 'RDP' },
];

const HOP_DOT: Record<Hop['status'], string> = {
  ok: 'bg-emerald-400',
  blocked: 'bg-rose-500',
  warn: 'bg-amber-400',
  info: 'bg-slate-300',
};

export interface EndpointOption {
  id: string;
  kind: ResourceKind;
  name: string;
}

/** Everything that can send or receive a trace, sorted by kind then name. Compute once per structural change. */
export function endpointOptions(nodes: FlowNode[]): EndpointOption[] {
  return nodes
    .filter((node) => ENDPOINT_KINDS.includes(node.type as ResourceKind))
    .map((node) => ({ id: node.id, kind: node.type as ResourceKind, name: String(node.data.name) }))
    .sort((a, b) => ENDPOINT_KINDS.indexOf(a.kind) - ENDPOINT_KINDS.indexOf(b.kind) || a.name.localeCompare(b.name));
}

const PICKER_LIMIT = 50;

/**
 * A searchable resource picker. A native select with thousands of options is slow to
 * render and impossible to scan, so this shows at most 50 matches for what you type.
 */
function ResourcePicker({ options, value, onPick, label }: { options: EndpointOption[]; value: string; onPick: (id: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => options.find((option) => option.id === value), [options, value]);
  const matches = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const result: EndpointOption[] = [];
    for (const option of options) {
      const text = `${option.name} ${CATALOG[option.kind].label}`.toLowerCase();
      if (words.every((word) => text.includes(word))) result.push(option);
      if (result.length > PICKER_LIMIT) break;
    }
    return result;
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const pick = (option: EndpointOption) => {
    onPick(option.id);
    setOpen(false);
    setQuery('');
  };

  return (
    <Field label={label}>
      <div ref={box} className="relative">
        {open ? (
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
              <SearchIcon />
            </span>
            <input
              autoFocus
              className={cx(inputClass, 'pl-9')}
              placeholder={selected ? selected.name : 'Type to search…'}
              value={query}
              role="combobox"
              aria-expanded
              aria-controls={`${label}-options`}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setActive((i) => Math.min(i + 1, Math.min(matches.length, PICKER_LIMIT) - 1));
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setActive((i) => Math.max(i - 1, 0));
                } else if (event.key === 'Enter' && matches[active]) {
                  event.preventDefault();
                  pick(matches[active]);
                } else if (event.key === 'Escape') {
                  setOpen(false);
                  setQuery('');
                }
              }}
            />
          </div>
        ) : (
          <button type="button" className={cx(inputClass, 'flex items-center gap-2 text-left')} onClick={() => setOpen(true)}>
            {selected ? (
              <>
                <KindIcon kind={selected.kind} className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  {selected.name} <span className="text-slate-400">· {CATALOG[selected.kind].label}</span>
                </span>
              </>
            ) : (
              <span className="flex-1 text-slate-400">Choose a resource…</span>
            )}
          </button>
        )}
        {open && (
          <ul
            id={`${label}-options`}
            role="listbox"
            className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-auto rounded-2xl border border-slate-200 bg-white p-1 shadow-[0_16px_40px_-16px_rgba(15,23,42,0.35)]"
          >
            {matches.slice(0, PICKER_LIMIT).map((option, index) => (
              <li
                key={option.id}
                role="option"
                aria-selected={option.id === value}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => pick(option)}
                onMouseEnter={() => setActive(index)}
                className={cx(
                  'flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-1.5 text-[13px]',
                  index === active ? 'bg-sky-50 text-sky-700' : 'text-slate-600',
                  option.id === value && 'font-semibold'
                )}
              >
                <KindIcon kind={option.kind} className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{option.name}</span>
                <span className="shrink-0 text-[11px] text-slate-400">{CATALOG[option.kind].label}</span>
              </li>
            ))}
            {matches.length === 0 && <li className="px-3 py-3 text-center text-[12px] text-slate-400">Nothing matches.</li>}
            {matches.length > PICKER_LIMIT && (
              <li className="px-3 py-2 text-center text-[11.5px] text-slate-400">
                Showing the first {PICKER_LIMIT} of {options.length.toLocaleString()} resources. Type to narrow it down.
              </li>
            )}
          </ul>
        )}
      </div>
    </Field>
  );
}

function HopList({ path, title, onSelect }: { path: PathResult; title: string; onSelect: (id: string) => void }) {
  return (
    <div>
      <h4 className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">{title}</h4>
      <ol className="relative space-y-0.5">
        <span className="absolute bottom-3 left-[9px] top-3 w-px bg-slate-200" aria-hidden="true" />
        {path.hops.map((hop, index) => (
          <li key={index}>
            <button
              type="button"
              disabled={!hop.nodeId}
              onClick={() => hop.nodeId && onSelect(hop.nodeId)}
              className="relative flex w-full gap-3 rounded-xl py-1.5 pl-0 pr-2 text-left transition enabled:hover:bg-slate-50"
            >
              <span className="relative z-10 mt-1 flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-full bg-white">
                <span className={cx('h-2.5 w-2.5 rounded-full', HOP_DOT[hop.status])} />
              </span>
              <span className="min-w-0">
                <span className={cx('block text-[13px] leading-snug', hop.status === 'blocked' ? 'font-semibold text-rose-600' : hop.status === 'info' ? 'text-slate-500' : 'font-medium text-slate-700')}>
                  {hop.title}
                </span>
                {hop.detail && <span className="block text-[12px] leading-snug text-slate-400">{hop.detail}</span>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

const VERDICT_STYLE: Record<TraceResult['verdict'], { box: string; label: string; dot: string }> = {
  allowed: { box: 'border-emerald-200 bg-emerald-50/70', label: 'text-emerald-700', dot: 'bg-emerald-500' },
  blocked: { box: 'border-rose-200 bg-rose-50/70', label: 'text-rose-700', dot: 'bg-rose-500' },
  asymmetric: { box: 'border-amber-200 bg-amber-50/70', label: 'text-amber-700', dot: 'bg-amber-500' },
  invalid: { box: 'border-slate-200 bg-slate-50', label: 'text-slate-600', dot: 'bg-slate-400' },
};

const VERDICT_WORD: Record<TraceResult['verdict'], string> = {
  allowed: 'Reachable',
  blocked: 'Blocked',
  asymmetric: 'Breaks',
  invalid: 'Not ready',
};

export function SimulatePanel({
  endpoints,
  request,
  onChange,
  result,
  suggestions,
  onSelectNode,
  names,
}: {
  endpoints: EndpointOption[];
  request: TraceRequest;
  onChange: (request: TraceRequest) => void;
  result: TraceResult | null;
  suggestions: SuggestedTrace[];
  onSelectNode: (id: string) => void;
  /** DNS names worth suggesting (private endpoints, zone records). */
  names: string[];
}) {
  const byName = request.destinationName !== undefined;
  const select = (value: string, onPick: (id: string) => void, label: string) => (
    <ResourcePicker options={endpoints} value={value} onPick={onPick} label={label} />
  );

  if (endpoints.length < 2) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[14px] font-semibold text-slate-600">Add two resources to trace</p>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-400">
          VMs, appliances, gateways, on-premises sites and the internet can all send or receive traffic.
        </p>
      </div>
    );
  }

  const style = result ? VERDICT_STYLE[result.verdict] : null;

  return (
    <div className="space-y-5 px-5 py-5">
      {suggestions.length > 0 && (
        <div>
          <h4 className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">Try a scenario</h4>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => {
              const active =
                s.sourceId === request.sourceId &&
                s.destinationId === request.destinationId &&
                s.destinationName === request.destinationName &&
                s.port === request.port &&
                s.protocol === request.protocol;
              return (
                <button
                  key={s.label}
                  type="button"
                  onClick={() =>
                    onChange({ sourceId: s.sourceId, destinationId: s.destinationId, destinationName: s.destinationName, protocol: s.protocol, port: s.port })
                  }
                  className={cx(
                    'rounded-full border px-3 py-1 text-[12px] font-medium transition',
                    active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                  )}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="space-y-3">
        {select(request.sourceId, (sourceId) => onChange({ ...request, sourceId }), 'From')}
        <div className="-my-1 flex items-center justify-between">
          <Segmented
            value={byName ? 'name' : 'resource'}
            onChange={(mode) => onChange({ ...request, destinationName: mode === 'name' ? (request.destinationName ?? names[0] ?? '') : undefined })}
            options={[
              { value: 'resource', label: 'To a resource' },
              { value: 'name', label: 'To a DNS name' },
            ]}
          />
          {!byName && (
            <button
              type="button"
              onClick={() => onChange({ ...request, sourceId: request.destinationId, destinationId: request.sourceId })}
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <SwapIcon /> Swap
            </button>
          )}
        </div>
        {byName ? (
          <Field label="To (DNS name)" hint="Resolved from the source's VNet through linked private DNS zones, like Azure-provided DNS (168.63.129.16).">
            <input
              className={inputClass}
              list="netsim-dns-names"
              value={request.destinationName ?? ''}
              placeholder="mystorage.blob.core.windows.net"
              onChange={(e) => onChange({ ...request, destinationName: e.target.value })}
            />
            <datalist id="netsim-dns-names">
              {names.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </Field>
        ) : (
          select(request.destinationId, (destinationId) => onChange({ ...request, destinationId }), 'To')
        )}
        <div className="flex items-end gap-3">
          <Field label="Protocol">
            <Segmented
              value={request.protocol}
              onChange={(protocol) => onChange({ ...request, protocol })}
              options={[
                { value: 'TCP', label: 'TCP' },
                { value: 'UDP', label: 'UDP' },
                { value: 'ICMP', label: 'ICMP' },
              ]}
            />
          </Field>
          {request.protocol !== 'ICMP' && (
            <Field label="Port">
              <input
                type="number"
                min={1}
                max={65535}
                className={cx(inputClass, 'w-24 tabular-nums')}
                value={request.port}
                onChange={(e) => onChange({ ...request, port: Number(e.target.value) })}
              />
            </Field>
          )}
        </div>
        {request.protocol !== 'ICMP' && (
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PORTS.map((q) => (
              <button
                key={q.port}
                type="button"
                onClick={() => onChange({ ...request, port: q.port })}
                className={cx(
                  'rounded-lg px-2 py-1 text-[11.5px] font-semibold transition',
                  request.port === q.port ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                )}
              >
                {q.label} <span className="font-normal opacity-70">{q.port}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {result && style && (
        <div className="space-y-5">
          <div className={cx('rounded-2xl border p-4', style.box)}>
            <div className="flex items-center gap-2">
              <span className={cx('h-2.5 w-2.5 rounded-full', style.dot)} />
              <span className={cx('text-[12px] font-bold uppercase tracking-[0.08em]', style.label)}>{VERDICT_WORD[result.verdict]}</span>
            </div>
            <p className="mt-1.5 text-[14px] font-semibold leading-snug text-slate-800">{result.headline}</p>
            {result.flow && (
              <p className="mt-1 text-[12px] tabular-nums text-slate-500">
                {formatIp(result.flow.srcIp)} → {formatIp(result.flow.dstIp)} · {result.flow.protocol}
                {result.flow.protocol === 'ICMP' ? '' : `/${result.flow.port}`}
              </p>
            )}
          </div>
          {result.notes.length > 0 && (
            <div className="space-y-2">
              {result.notes.map((note, i) => (
                <div key={i} className={cx('rounded-xl px-3 py-2 text-[12.5px] leading-snug', note.status === 'blocked' ? 'bg-amber-50 text-amber-800' : 'bg-slate-50 text-slate-600')}>
                  <span className="font-semibold">{note.title}</span>
                  {note.detail && <span className="block text-[12px] opacity-80">{note.detail}</span>}
                </div>
              ))}
            </div>
          )}
          {result.forward && <HopList path={result.forward} title="Request path" onSelect={onSelectNode} />}
          {result.ret && <HopList path={result.ret} title="Reply path" onSelect={onSelectNode} />}
          {result.ret && (
            <p className="text-[12px] leading-relaxed text-slate-400">
              NSGs and firewalls are stateful: replies to an allowed request are not checked against rules again, but they must return through the same stateful devices.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Routes                                                             */
/* ------------------------------------------------------------------ */

export function RoutesPanel({ topo, selected, onSelectNode }: { topo: Topology; selected: FlowNode | null; onSelectNode: (id: string) => void }) {
  const subnetId = selected?.type === 'subnet' ? selected.id : selected ? topo.endpoints.get(selected.id)?.subnetId : undefined;
  const subnet = subnetId ? topo.subnets.get(subnetId) : undefined;
  const routes = useMemo(() => (subnet ? effectiveRoutes(topo, subnet) : []), [topo, subnet]);
  const subnets = [...topo.subnets.values()];

  if (!subnet) {
    return (
      <div className="px-5 py-6">
        <p className="text-[14px] font-semibold text-slate-600">Effective routes</p>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-400">Select a subnet or a resource inside one to see the routes Azure would program on it.</p>
        {subnets.length > 0 && (
          <div className="mt-4 space-y-1">
            {subnets.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onSelectNode(s.id)}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-slate-600 hover:bg-slate-50"
              >
                <KindIcon kind="subnet" className="h-4 w-4" />
                <span className="flex-1">{s.name}</span>
                <span className="text-[12px] text-slate-400">{topo.vnets.get(s.vnetId)?.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const nextHop = (route: (typeof routes)[number]) => {
    if (route.nextHopType === 'VirtualAppliance') return `Appliance ${route.nextHopIp !== undefined ? formatIp(route.nextHopIp) : '?'}`;
    if (route.nextHopType === 'VNetPeering') return 'VNet peering';
    if (route.nextHopType === 'VnetLocal') return 'Virtual network';
    if (route.nextHopType === 'VirtualNetworkGateway') return `Gateway ${topo.endpoints.get(route.gatewayId ?? '')?.name ?? ''}`;
    if (route.nextHopType === 'VirtualHub') return `Virtual WAN hub ${topo.hubs.get(route.hubId ?? '')?.name ?? ''}`;
    return route.nextHopType;
  };

  return (
    <div className="px-5 py-5">
      <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">Effective routes</p>
      <h3 className="mt-0.5 text-[16px] font-bold text-slate-800">{subnet.name}</h3>
      <p className="text-[12px] text-slate-400">Longest prefix wins. Greyed routes are overridden.</p>
      <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200">
        <table className="w-full text-left text-[12px]">
          <thead className="bg-slate-50 text-[10.5px] font-bold uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-3 py-2">Prefix</th>
              <th className="px-3 py-2">Next hop</th>
              <th className="px-3 py-2">Source</th>
            </tr>
          </thead>
          <tbody>
            {routes.map((route, i) => (
              <tr key={i} className={cx('border-t border-slate-100 align-top', route.state === 'Invalid' && 'opacity-40')} title={route.invalidReason ?? route.name}>
                <td className="px-3 py-2 font-medium tabular-nums text-slate-700">{route.prefix.text}</td>
                <td className={cx('px-3 py-2', route.nextHopType === 'None' ? 'text-rose-500' : 'text-slate-600')}>{nextHop(route)}</td>
                <td className="px-3 py-2 text-slate-400">
                  {route.source === 'VirtualNetworkGateway' ? (route.bgpPeerId ? 'Route Server' : route.hubId ? 'Virtual WAN' : 'Gateway') : route.source}
                  {route.state === 'Invalid' && <span className="block text-[10.5px]">overridden</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Issues                                                             */
/* ------------------------------------------------------------------ */

const ISSUE_STYLE = {
  error: { dot: 'bg-rose-500', label: 'Error' },
  warning: { dot: 'bg-amber-400', label: 'Warning' },
  info: { dot: 'bg-sky-400', label: 'Tip' },
};

export function IssuesPanel({ issues, onSelectNode }: { issues: Issue[]; onSelectNode: (id: string) => void }) {
  if (issues.length === 0) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[14px] font-semibold text-slate-600">No issues found</p>
        <p className="mt-1 text-[13px] text-slate-400">Address ranges, placements and routes all check out.</p>
      </div>
    );
  }
  return (
    <div className="space-y-1.5 px-3 py-4">
      {issues.map((issue) => (
        <button
          key={issue.id}
          type="button"
          onClick={() => issue.nodeId && onSelectNode(issue.nodeId)}
          className="flex w-full gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-50"
        >
          <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', ISSUE_STYLE[issue.severity].dot)} />
          <span className="min-w-0">
            <span className="block text-[13px] font-medium leading-snug text-slate-700">{issue.title}</span>
            {issue.detail && <span className="block text-[12px] leading-snug text-slate-400">{issue.detail}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}
