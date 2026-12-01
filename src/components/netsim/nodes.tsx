import { memo, useEffect, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, useConnection, type NodeProps } from '@xyflow/react';
import { colorOf } from '@/lib/netsim/colors';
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
import { useSim, type TraceMark } from './context';
import type { FlowNode } from './flow';
import { cx, KindIcon } from './ui';

function ConnectHandles({ nodeId, rounded = 'rounded-2xl' }: { nodeId: string; rounded?: string }) {
  const connection = useConnection();
  const isDropTarget = connection.inProgress && connection.fromNode?.id !== nodeId;
  return (
    <>
      <Handle type="source" position={Position.Right} className="netsim-source" title="Drag to connect" />
      <Handle
        type="target"
        position={Position.Left}
        isConnectableStart={false}
        className={cx('netsim-target', rounded, isDropTarget && 'netsim-target-active')}
      />
    </>
  );
}

function InlineName({ id, name, className }: { id: string; name: string; className?: string }) {
  const { renamingId, rename } = useSim();
  const [value, setValue] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);
  const editing = renamingId === id;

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

export const VnetNode = memo(function VnetNode({ id, data, selected }: NodeProps<FlowNode>) {
  const vnet = data as unknown as VnetData;
  const color = colorOf(vnet.color ?? 'sky');
  const { issueLevels } = useSim();
  const issue = issueLevels.get(id);
  return (
    <>
      <NodeResizer
        isVisible={selected}
        minWidth={280}
        minHeight={180}
        color={color.accent}
        handleClassName="netsim-resize-handle"
        lineClassName="netsim-resize-line"
      />
      <div
        className={cx('relative h-full w-full rounded-[26px] border-[1.5px] transition-shadow', selected && 'shadow-[0_0_0_4px_rgba(14,165,233,0.12)]')}
        style={{ background: color.fill, borderColor: `${color.accent}66` }}
      >
        <div className="flex items-center gap-2.5 px-4 pt-3.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white shadow-sm">
            <KindIcon kind="vnet" className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <InlineName id={id} name={vnet.name} className="text-[14px] font-bold text-slate-800" />
              {issue && <span className={cx('h-2 w-2 shrink-0 rounded-full', ISSUE_DOT[issue])} />}
            </div>
            <div className="flex flex-wrap gap-1">
              {vnet.addressSpaces.map((space) => (
                <span key={space} className="text-[11.5px] font-medium tabular-nums text-slate-500">
                  {space}
                </span>
              ))}
              <span className="text-[11.5px] text-slate-400">· {vnet.region}</span>
            </div>
          </div>
        </div>
        <ConnectHandles nodeId={id} rounded="rounded-[26px]" />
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
  const { attachments, issueLevels, removeEdge } = useSim();
  const attached = attachments.get(id) ?? [];
  const issue = issueLevels.get(id);
  const color = subnet.color && subnet.color !== 'none' ? colorOf(subnet.color) : null;
  const background = color?.fill ?? SPECIAL_SUBNET_TINT[subnet.name.toLowerCase()] ?? '#ffffff';
  return (
    <>
      <NodeResizer
        isVisible={selected}
        minWidth={190}
        minHeight={140}
        color="#0ea5e9"
        handleClassName="netsim-resize-handle"
        lineClassName="netsim-resize-line"
      />
      <div
        className={cx(
          'relative h-full w-full rounded-[18px] border bg-white/90 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-shadow',
          selected ? 'border-sky-300 shadow-[0_0_0_4px_rgba(14,165,233,0.12)]' : 'border-slate-200'
        )}
        style={{ background, borderColor: color && !selected ? `${color.accent}80` : undefined }}
      >
        <div className="flex items-start gap-2 px-3 pt-2.5">
          <KindIcon kind="subnet" className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="flex items-center gap-1.5">
              <InlineName id={id} name={subnet.name} className="text-[12.5px] font-semibold text-slate-700" />
              {issue && <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', ISSUE_DOT[issue])} />}
            </div>
            <span className="text-[11px] tabular-nums text-slate-400">{subnet.cidr}</span>
          </div>
          {attached.length > 0 && (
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
        </div>
        <ConnectHandles nodeId={id} rounded="rounded-[18px]" />
      </div>
    </>
  );
});

/* ------------------------------------------------------------------ */
/* Resources                                                          */
/* ------------------------------------------------------------------ */

function subtitle(kind: ResourceKind, data: Record<string, unknown>): string {
  switch (kind) {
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

export const ResourceNode = memo(function ResourceNode({ id, type, data, selected }: NodeProps<FlowNode>) {
  const kind = type as ResourceKind;
  const named = data as unknown as DataByKind['vm'] & { color?: ColorId };
  const { traceMarks, issueLevels } = useSim();
  const mark = traceMarks.get(id);
  const issue = issueLevels.get(id);
  const color = named.color && named.color !== 'none' ? colorOf(named.color) : null;
  const hasPublicIp = 'publicIp' in named && named.publicIp && kind !== 'firewall';

  return (
    <div className="group relative flex w-[104px] flex-col items-center pt-1">
      <div
        className={cx(
          'relative flex h-[58px] w-[58px] items-center justify-center rounded-[18px] border bg-white transition-all duration-200',
          'shadow-[0_1px_2px_rgba(15,23,42,0.06),0_6px_16px_-8px_rgba(15,23,42,0.18)] group-hover:-translate-y-0.5 group-hover:shadow-[0_2px_4px_rgba(15,23,42,0.06),0_12px_24px_-10px_rgba(15,23,42,0.25)]',
          selected ? 'border-sky-400 ring-4 ring-sky-100' : 'border-slate-200/90',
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
        <ConnectHandles nodeId={id} rounded="rounded-[18px]" />
      </div>
      <div className="mt-1.5 w-full px-0.5 text-center leading-tight">
        <InlineName id={id} name={named.name} className="block text-[12px] font-semibold text-slate-700" />
        <span className="block truncate text-[10.5px] tabular-nums text-slate-400">{subtitle(kind, data)}</span>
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
  nsg: ResourceNode,
  routeTable: ResourceNode,
  natGateway: ResourceNode,
  onPremises: ResourceNode,
  internet: ResourceNode,
};
