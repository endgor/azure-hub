import { useMemo, useState, type ReactNode } from 'react';
import { CATALOG } from '@/lib/netsim/catalog';
import { COLORS } from '@/lib/netsim/colors';
import { newId } from '@/lib/netsim/editor';
import { DEFAULT_NSG_RULES } from '@/lib/netsim/rules';
import type {
  ColorId,
  ConnectionData,
  FirewallData,
  FirewallRule,
  GatewayData,
  InternetData,
  AppGatewayData,
  DnsLinkData,
  DnsRecord,
  EdgeKind,
  HubSiteData,
  PrivateDnsZoneData,
  RouteServerData,
  VwanHubData,
  LbRule,
  Listener,
  LoadBalancerData,
  NextHopType,
  NsgData,
  NsgRule,
  NvaData,
  OnPremisesData,
  PeeringData,
  PrivateEndpointData,
  Protocol,
  ResourceKind,
  RouteTableData,
  SubnetData,
  UserRoute,
  VmData,
  VnetData,
} from '@/lib/netsim/types';
import { dataOf, type FlowEdge, type FlowNode } from './flow';
import {
  Button,
  ChevronIcon,
  compactInputClass,
  cx,
  Field,
  inputClass,
  KindIcon,
  PlusIcon,
  Segmented,
  Toggle,
  TrashIcon,
} from './ui';

export interface InspectActions {
  updateNode: (id: string, patch: Record<string, unknown>) => void;
  updateEdge: (id: string, patch: Record<string, unknown>) => void;
  removeNode: (id: string) => void;
  removeEdge: (id: string) => void;
  autoIp: (id: string) => void;
  selectNode: (id: string) => void;
}

interface Props extends InspectActions {
  node: FlowNode | null;
  edge: FlowEdge | null;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

const REGIONS = ['westeurope', 'northeurope', 'swedencentral', 'germanywestcentral', 'uksouth', 'eastus', 'eastus2', 'westus3', 'centralus', 'southeastasia', 'australiaeast'];

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="border-t border-slate-100 px-5 py-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">{title}</h3>
        {action}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function ListEditor({
  values,
  onChange,
  placeholder,
  addLabel,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  addLabel: string;
}) {
  return (
    <div className="space-y-2">
      {values.map((value, index) => (
        <div key={index} className="flex gap-2">
          <input
            value={value}
            placeholder={placeholder}
            onChange={(event) => onChange(values.map((v, i) => (i === index ? event.target.value : v)))}
            className={cx(inputClass, 'tabular-nums')}
          />
          <button
            type="button"
            aria-label="Remove"
            onClick={() => onChange(values.filter((_, i) => i !== index))}
            className="rounded-xl px-2 text-slate-400 hover:bg-rose-50 hover:text-rose-500"
          >
            <TrashIcon />
          </button>
        </div>
      ))}
      <Button variant="ghost" className="px-2 py-1 text-[12px]" onClick={() => onChange([...values, ''])}>
        <PlusIcon /> {addLabel}
      </Button>
    </div>
  );
}

const PROTOCOLS: Protocol[] = ['Any', 'TCP', 'UDP', 'ICMP'];

function RuleCard({
  children,
  onRemove,
  tone,
}: {
  children: ReactNode;
  onRemove: () => void;
  tone: 'allow' | 'deny';
}) {
  return (
    <div className={cx('relative rounded-2xl border bg-white p-3 pl-4', tone === 'allow' ? 'border-emerald-100' : 'border-rose-100')}>
      <span className={cx('absolute bottom-3 left-0 top-3 w-1 rounded-r-full', tone === 'allow' ? 'bg-emerald-400' : 'bg-rose-400')} />
      <button
        type="button"
        aria-label="Delete rule"
        onClick={onRemove}
        className="absolute right-2 top-2 rounded-lg p-1 text-slate-300 hover:bg-rose-50 hover:text-rose-500"
      >
        <TrashIcon />
      </button>
      <div className="space-y-2 pr-6">{children}</div>
    </div>
  );
}

function MiniLabel({ children }: { children: ReactNode }) {
  return <span className="mb-0.5 block text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">{children}</span>;
}

function NsgRulesEditor({ rules, onChange }: { rules: NsgRule[]; onChange: (rules: NsgRule[]) => void }) {
  const [direction, setDirection] = useState<'Inbound' | 'Outbound'>('Inbound');
  const [showDefaults, setShowDefaults] = useState(false);
  const visible = rules.filter((rule) => rule.direction === direction).sort((a, b) => a.priority - b.priority);
  const update = (id: string, patch: Partial<NsgRule>) => onChange(rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));
  const add = () => {
    const used = rules.filter((r) => r.direction === direction).map((r) => r.priority);
    const priority = used.length ? Math.min(4096, Math.max(...used) + 10) : 100;
    onChange([
      ...rules,
      {
        id: newId('rule'),
        name: direction === 'Inbound' ? 'allow-https-in' : 'allow-https-out',
        priority,
        direction,
        access: 'Allow',
        protocol: 'TCP',
        source: direction === 'Inbound' ? '*' : 'VirtualNetwork',
        destination: '*',
        destinationPorts: '443',
      },
    ]);
  };
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Segmented
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'Inbound', label: `Inbound (${rules.filter((r) => r.direction === 'Inbound').length})` },
            { value: 'Outbound', label: `Outbound (${rules.filter((r) => r.direction === 'Outbound').length})` },
          ]}
        />
        <Button variant="ghost" className="px-2 py-1 text-[12px]" onClick={add}>
          <PlusIcon /> Rule
        </Button>
      </div>
      {visible.length === 0 && <p className="text-[12px] text-slate-400">No custom {direction.toLowerCase()} rules. The defaults below apply.</p>}
      {visible.map((rule) => (
        <RuleCard key={rule.id} tone={rule.access === 'Allow' ? 'allow' : 'deny'} onRemove={() => onChange(rules.filter((r) => r.id !== rule.id))}>
          <div className="grid grid-cols-[1fr_72px] gap-2">
            <div>
              <MiniLabel>Name</MiniLabel>
              <input className={compactInputClass} value={rule.name} onChange={(e) => update(rule.id, { name: e.target.value })} />
            </div>
            <div>
              <MiniLabel>Priority</MiniLabel>
              <input
                className={cx(compactInputClass, 'tabular-nums')}
                type="number"
                min={100}
                max={4096}
                value={rule.priority}
                onChange={(e) => update(rule.id, { priority: Number(e.target.value) })}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <MiniLabel>Action</MiniLabel>
              <select className={compactInputClass} value={rule.access} onChange={(e) => update(rule.id, { access: e.target.value as NsgRule['access'] })}>
                <option>Allow</option>
                <option>Deny</option>
              </select>
            </div>
            <div>
              <MiniLabel>Protocol</MiniLabel>
              <select className={compactInputClass} value={rule.protocol} onChange={(e) => update(rule.id, { protocol: e.target.value as Protocol })}>
                {PROTOCOLS.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <MiniLabel>Source</MiniLabel>
              <input className={compactInputClass} value={rule.source} list="netsim-tags" onChange={(e) => update(rule.id, { source: e.target.value })} />
            </div>
            <div>
              <MiniLabel>Destination</MiniLabel>
              <input className={compactInputClass} value={rule.destination} list="netsim-tags" onChange={(e) => update(rule.id, { destination: e.target.value })} />
            </div>
          </div>
          <div>
            <MiniLabel>Destination ports</MiniLabel>
            <input className={compactInputClass} value={rule.destinationPorts} placeholder="443, 8000-8100 or *" onChange={(e) => update(rule.id, { destinationPorts: e.target.value })} />
          </div>
        </RuleCard>
      ))}
      <button type="button" onClick={() => setShowDefaults((v) => !v)} className="flex items-center gap-1 text-[12px] font-semibold text-slate-400 hover:text-slate-600">
        <ChevronIcon open={showDefaults} /> Default rules
      </button>
      {showDefaults && (
        <div className="space-y-1 rounded-xl bg-slate-50 p-2.5">
          {DEFAULT_NSG_RULES.filter((rule) => rule.direction === direction).map((rule) => (
            <div key={rule.id} className="flex items-center justify-between text-[11.5px]">
              <span className="font-medium text-slate-500">{rule.name}</span>
              <span className={cx('tabular-nums', rule.access === 'Allow' ? 'text-emerald-600' : 'text-rose-500')}>
                {rule.priority} · {rule.access}
              </span>
            </div>
          ))}
        </div>
      )}
      <datalist id="netsim-tags">
        <option value="*" />
        <option value="VirtualNetwork" />
        <option value="Internet" />
        <option value="AzureLoadBalancer" />
      </datalist>
    </div>
  );
}

function FirewallRulesEditor({ rules, onChange }: { rules: FirewallRule[]; onChange: (rules: FirewallRule[]) => void }) {
  const update = (id: string, patch: Partial<FirewallRule>) => onChange(rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));
  const add = () => {
    const priority = rules.length ? Math.min(65000, Math.max(...rules.map((r) => r.priority)) + 10) : 100;
    onChange([...rules, { id: newId('fwrule'), name: 'allow-web', priority, action: 'Allow', protocol: 'TCP', source: '10.0.0.0/8', destination: '*', destinationPorts: '443' }]);
  };
  const sorted = [...rules].sort((a, b) => a.priority - b.priority);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[12px] text-slate-400">Network rules, lowest priority first. Anything unmatched is denied.</p>
        <Button variant="ghost" className="shrink-0 px-2 py-1 text-[12px]" onClick={add}>
          <PlusIcon /> Rule
        </Button>
      </div>
      {sorted.map((rule) => (
        <RuleCard key={rule.id} tone={rule.action === 'Allow' ? 'allow' : 'deny'} onRemove={() => onChange(rules.filter((r) => r.id !== rule.id))}>
          <div className="grid grid-cols-[1fr_72px] gap-2">
            <div>
              <MiniLabel>Name</MiniLabel>
              <input className={compactInputClass} value={rule.name} onChange={(e) => update(rule.id, { name: e.target.value })} />
            </div>
            <div>
              <MiniLabel>Priority</MiniLabel>
              <input className={cx(compactInputClass, 'tabular-nums')} type="number" value={rule.priority} onChange={(e) => update(rule.id, { priority: Number(e.target.value) })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <MiniLabel>Action</MiniLabel>
              <select className={compactInputClass} value={rule.action} onChange={(e) => update(rule.id, { action: e.target.value as FirewallRule['action'] })}>
                <option>Allow</option>
                <option>Deny</option>
              </select>
            </div>
            <div>
              <MiniLabel>Protocol</MiniLabel>
              <select className={compactInputClass} value={rule.protocol} onChange={(e) => update(rule.id, { protocol: e.target.value as Protocol })}>
                {PROTOCOLS.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <MiniLabel>Source</MiniLabel>
              <input className={compactInputClass} value={rule.source} onChange={(e) => update(rule.id, { source: e.target.value })} />
            </div>
            <div>
              <MiniLabel>Destination</MiniLabel>
              <input className={compactInputClass} value={rule.destination} onChange={(e) => update(rule.id, { destination: e.target.value })} />
            </div>
          </div>
          <div>
            <MiniLabel>Destination ports</MiniLabel>
            <input className={compactInputClass} value={rule.destinationPorts} onChange={(e) => update(rule.id, { destinationPorts: e.target.value })} />
          </div>
        </RuleCard>
      ))}
    </div>
  );
}

function LbRulesEditor({ rules, internal, onChange }: { rules: LbRule[]; internal: boolean; onChange: (rules: LbRule[]) => void }) {
  const update = (id: string, patch: Partial<LbRule>) => onChange(rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button
          variant="ghost"
          className="px-2 py-1 text-[12px]"
          onClick={() => onChange([...rules, { id: newId('lbrule'), name: `rule-${rules.length + 1}`, protocol: 'TCP', frontendPort: 80, backendPort: 80 }])}
        >
          <PlusIcon /> Rule
        </Button>
      </div>
      {rules.length === 0 && <p className="text-[12px] text-slate-400">No rules: the load balancer drops everything.</p>}
      {rules.map((rule) => (
        <RuleCard key={rule.id} tone="allow" onRemove={() => onChange(rules.filter((r) => r.id !== rule.id))}>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <MiniLabel>Name</MiniLabel>
              <input className={compactInputClass} value={rule.name} onChange={(e) => update(rule.id, { name: e.target.value })} />
            </div>
            <div>
              <MiniLabel>Protocol</MiniLabel>
              <select className={compactInputClass} value={rule.protocol} onChange={(e) => update(rule.id, { protocol: e.target.value as LbRule['protocol'] })}>
                <option value="TCP">TCP</option>
                <option value="UDP">UDP</option>
                {(internal || rule.protocol === 'All') && <option value="All">HA ports (all)</option>}
              </select>
            </div>
          </div>
          {rule.protocol !== 'All' ? (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <MiniLabel>Frontend port</MiniLabel>
                <input type="number" className={cx(compactInputClass, 'tabular-nums')} value={rule.frontendPort} onChange={(e) => update(rule.id, { frontendPort: Number(e.target.value) })} />
              </div>
              <div>
                <MiniLabel>Backend port</MiniLabel>
                <input type="number" className={cx(compactInputClass, 'tabular-nums')} value={rule.backendPort} onChange={(e) => update(rule.id, { backendPort: Number(e.target.value) })} />
              </div>
            </div>
          ) : (
            <p className="text-[12px] text-slate-400">Every protocol and port goes to the backends. Typical for NVAs.</p>
          )}
        </RuleCard>
      ))}
    </div>
  );
}

function ListenersEditor({ listeners, onChange }: { listeners: Listener[]; onChange: (listeners: Listener[]) => void }) {
  const update = (id: string, patch: Partial<Listener>) => onChange(listeners.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button
          variant="ghost"
          className="px-2 py-1 text-[12px]"
          onClick={() => onChange([...listeners, { id: newId('listener'), name: 'http', protocol: 'HTTP', port: 80 }])}
        >
          <PlusIcon /> Listener
        </Button>
      </div>
      {listeners.map((listener) => (
        <RuleCard key={listener.id} tone="allow" onRemove={() => onChange(listeners.filter((l) => l.id !== listener.id))}>
          <div className="grid grid-cols-[1fr_90px_72px] gap-2">
            <div>
              <MiniLabel>Name</MiniLabel>
              <input className={compactInputClass} value={listener.name} onChange={(e) => update(listener.id, { name: e.target.value })} />
            </div>
            <div>
              <MiniLabel>Protocol</MiniLabel>
              <select className={compactInputClass} value={listener.protocol} onChange={(e) => update(listener.id, { protocol: e.target.value as Listener['protocol'] })}>
                <option>HTTP</option>
                <option>HTTPS</option>
              </select>
            </div>
            <div>
              <MiniLabel>Port</MiniLabel>
              <input type="number" className={cx(compactInputClass, 'tabular-nums')} value={listener.port} onChange={(e) => update(listener.id, { port: Number(e.target.value) })} />
            </div>
          </div>
        </RuleCard>
      ))}
    </div>
  );
}

function RecordsEditor({ records, onChange }: { records: DnsRecord[]; onChange: (records: DnsRecord[]) => void }) {
  const update = (id: string, patch: Partial<DnsRecord>) => onChange(records.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      {records.map((record) => (
        <div key={record.id} className="flex gap-2">
          <input className={compactInputClass} value={record.name} placeholder="app" onChange={(e) => update(record.id, { name: e.target.value })} />
          <input className={cx(compactInputClass, 'tabular-nums')} value={record.ip} placeholder="10.0.1.4" onChange={(e) => update(record.id, { ip: e.target.value })} />
          <button type="button" aria-label="Remove record" onClick={() => onChange(records.filter((r) => r.id !== record.id))} className="rounded-lg px-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-500">
            <TrashIcon />
          </button>
        </div>
      ))}
      <Button variant="ghost" className="px-2 py-1 text-[12px]" onClick={() => onChange([...records, { id: newId('record'), name: '', ip: '' }])}>
        <PlusIcon /> Record
      </Button>
    </div>
  );
}

const NEXT_HOPS: NextHopType[] = ['VirtualAppliance', 'VirtualNetworkGateway', 'VnetLocal', 'Internet', 'None'];

function RoutesEditor({ routes, onChange, applianceIps }: { routes: UserRoute[]; onChange: (routes: UserRoute[]) => void; applianceIps: { ip: string; name: string }[] }) {
  const update = (id: string, patch: Partial<UserRoute>) => onChange(routes.map((route) => (route.id === id ? { ...route, ...patch } : route)));
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[12px] text-slate-400">Most specific prefix wins. Same prefix: user routes beat system routes.</p>
        <Button
          variant="ghost"
          className="shrink-0 px-2 py-1 text-[12px]"
          onClick={() =>
            onChange([
              ...routes,
              { id: newId('route'), name: `route-${routes.length + 1}`, prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: applianceIps[0]?.ip ?? '' },
            ])
          }
        >
          <PlusIcon /> Route
        </Button>
      </div>
      {routes.map((route) => (
        <RuleCard key={route.id} tone={route.nextHopType === 'None' ? 'deny' : 'allow'} onRemove={() => onChange(routes.filter((r) => r.id !== route.id))}>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <MiniLabel>Name</MiniLabel>
              <input className={compactInputClass} value={route.name} onChange={(e) => update(route.id, { name: e.target.value })} />
            </div>
            <div>
              <MiniLabel>Prefix</MiniLabel>
              <input className={cx(compactInputClass, 'tabular-nums')} value={route.prefix} onChange={(e) => update(route.id, { prefix: e.target.value })} />
            </div>
          </div>
          <div className={cx('grid gap-2', route.nextHopType === 'VirtualAppliance' ? 'grid-cols-2' : 'grid-cols-1')}>
            <div>
              <MiniLabel>Next hop</MiniLabel>
              <select className={compactInputClass} value={route.nextHopType} onChange={(e) => update(route.id, { nextHopType: e.target.value as NextHopType })}>
                {NEXT_HOPS.map((hop) => (
                  <option key={hop}>{hop}</option>
                ))}
              </select>
            </div>
            {route.nextHopType === 'VirtualAppliance' && (
              <div>
                <MiniLabel>Next hop IP</MiniLabel>
                <input
                  className={cx(compactInputClass, 'tabular-nums')}
                  value={route.nextHopIp ?? ''}
                  list="netsim-appliances"
                  onChange={(e) => update(route.id, { nextHopIp: e.target.value })}
                />
              </div>
            )}
          </div>
        </RuleCard>
      ))}
      <datalist id="netsim-appliances">
        {applianceIps.map((item) => (
          <option key={item.ip} value={item.ip}>
            {item.name}
          </option>
        ))}
      </datalist>
    </div>
  );
}

function ColorPicker({ value, onChange }: { value: ColorId | undefined; onChange: (value: ColorId) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {COLORS.map((color) => {
        const active = (value ?? 'none') === color.id;
        return (
          <button
            key={color.id}
            type="button"
            title={color.label}
            aria-label={`Color ${color.label}`}
            onClick={() => onChange(color.id)}
            className={cx('h-7 w-7 rounded-full border-2 transition', active ? 'scale-110 border-slate-800' : 'border-white shadow-[0_0_0_1px_rgba(15,23,42,0.1)] hover:scale-105')}
            style={{ background: color.id === 'none' ? 'linear-gradient(135deg,#fff 45%,#e2e8f0 45%)' : color.tint }}
          >
            <span className="sr-only">{color.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function IpField({ value, onChange, onAuto, hint }: { value: string; onChange: (value: string) => void; onAuto: () => void; hint?: string }) {
  return (
    <Field label="Private IP" hint={hint}>
      <div className="flex gap-2">
        <input className={cx(inputClass, 'tabular-nums')} value={value} onChange={(e) => onChange(e.target.value)} />
        <Button onClick={onAuto} title="Pick the next free address in the subnet">
          Auto
        </Button>
      </div>
    </Field>
  );
}

function AttachmentList({
  nodeId,
  nodes,
  edges,
  actions,
  kind = 'association',
  empty,
}: {
  nodeId: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  actions: InspectActions;
  kind?: EdgeKind;
  empty?: string;
}) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const related = edges.filter((edge) => edge.type === kind && (edge.target === nodeId || edge.source === nodeId));
  if (related.length === 0) {
    return (
      <p className="text-[12px] text-slate-400">
        {empty ?? 'Nothing attached. Hover the resource and click + to link an NSG, route table or NAT gateway.'}
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      {related.map((edge) => {
        const otherId = edge.source === nodeId ? edge.target : edge.source;
        const other = byId.get(otherId);
        if (!other) return null;
        return (
          <div key={edge.id} className="flex items-center gap-2.5 rounded-xl border border-slate-100 bg-slate-50/60 px-2.5 py-1.5">
            <KindIcon kind={other.type as ResourceKind} className="h-4 w-4" />
            <button type="button" className="flex-1 truncate text-left text-[13px] font-medium text-slate-700 hover:text-sky-600" onClick={() => actions.selectNode(otherId)}>
              {String(other.data.name)}
            </button>
            <button type="button" onClick={() => actions.removeEdge(edge.id)} className="text-[12px] font-semibold text-slate-400 hover:text-rose-500">
              {kind === 'association' ? 'Detach' : kind === 'dnsLink' ? 'Unlink' : 'Remove'}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function InspectPanel({ node, edge, nodes, edges, ...actions }: Props) {
  const applianceIps = useMemo(
    () =>
      nodes
        .filter((n) => n.type === 'firewall' || n.type === 'nva')
        .map((n) => ({ ip: String(n.data.privateIp ?? ''), name: String(n.data.name) }))
        .filter((item) => item.ip),
    [nodes]
  );

  if (edge) {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    const names = `${String(source?.data.name ?? '?')} ↔ ${String(target?.data.name ?? '?')}`;
    return (
      <div>
        <div className="px-5 pb-4 pt-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">
            {edge.type === 'peering'
              ? 'VNet peering'
              : edge.type === 'vpn'
                ? 'VPN connection'
                : edge.type === 'expressroute'
                  ? 'ExpressRoute connection'
                  : edge.type === 'backend'
                    ? 'Backend pool member'
                    : edge.type === 'bgp'
                      ? 'BGP peering'
                      : edge.type === 'dnsLink'
                        ? 'DNS zone link'
                        : edge.type === 'zoneGroup'
                          ? 'DNS zone group'
                          : edge.type === 'hubConnection'
                            ? 'Hub connection'
                            : edge.type === 'hubSite'
                              ? 'Branch connection'
                              : 'Association'}
          </p>
          <h2 className="mt-1 text-[16px] font-bold text-slate-800">{names}</h2>
        </div>
        {edge.type === 'peering' && (
          <Section title="Peering settings">
            <Toggle
              checked={(edge.data as unknown as PeeringData).allowForwardedTraffic}
              onChange={(value) => actions.updateEdge(edge.id, { allowForwardedTraffic: value })}
              label="Allow forwarded traffic"
              description="Accept traffic that an NVA or firewall forwards from outside the peered VNet."
            />
            <Field label="Gateway transit" hint="One side shares its VPN/ExpressRoute gateway; the other uses it (use remote gateways).">
              <select
                className={inputClass}
                value={(edge.data as unknown as PeeringData).gatewayTransit}
                onChange={(e) => actions.updateEdge(edge.id, { gatewayTransit: e.target.value })}
              >
                <option value="none">Off</option>
                <option value="source">{String(source?.data.name)} shares its gateway</option>
                <option value="target">{String(target?.data.name)} shares its gateway</option>
              </select>
            </Field>
          </Section>
        )}
        {edge.type === 'dnsLink' && (
          <Section title="Virtual network link">
            <Toggle
              checked={(edge.data as unknown as DnsLinkData).autoRegistration}
              onChange={(value) => actions.updateEdge(edge.id, { autoRegistration: value })}
              label="Autoregistration"
              description="Create A records for the VNet's VMs automatically. A VNet can have only one registration zone."
            />
            <p className="text-[12px] leading-snug text-slate-400">Only linked VNets can resolve the zone. Links don’t carry over VNet peerings.</p>
          </Section>
        )}
        {edge.type === 'hubSite' && (
          <Section title="Branch connection">
            <Field label="Type">
              <select
                className={inputClass}
                value={(edge.data as unknown as HubSiteData).type}
                onChange={(e) => actions.updateEdge(edge.id, { type: e.target.value })}
              >
                <option value="vpn">Site-to-site VPN</option>
                <option value="expressroute">ExpressRoute</option>
              </select>
            </Field>
            <p className="text-[12px] leading-snug text-slate-400">The hub hosts the VPN or ExpressRoute gateway; the branch learns every connected VNet and hub.</p>
          </Section>
        )}
        {edge.type === 'bgp' && (
          <Section title="BGP peering">
            <p className="text-[12px] leading-snug text-slate-400">Route Server (ASN 65515) and the NVA exchange routes. Set the NVA’s ASN and the prefixes it advertises on the NVA itself.</p>
          </Section>
        )}
        {edge.type === 'hubConnection' && (
          <Section title="Hub virtual network connection">
            <p className="text-[12px] leading-snug text-slate-400">
              Associated with and propagating to the hub’s Default route table, so this VNet reaches every other connection (any-to-any). A connected VNet can’t have its own gateway or Route Server.
            </p>
          </Section>
        )}
        {(edge.type === 'vpn' || edge.type === 'expressroute') && (
          <Section title="Connection">
            <Toggle
              checked={(edge.data as unknown as ConnectionData).enabled}
              onChange={(value) => actions.updateEdge(edge.id, { enabled: value })}
              label="Connected"
              description="Turn off to see what happens when the link fails."
            />
          </Section>
        )}
        <Section title="Danger zone">
          <Button variant="danger" onClick={() => actions.removeEdge(edge.id)}>
            <TrashIcon /> Delete connection
          </Button>
        </Section>
      </div>
    );
  }

  if (!node) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[14px] font-semibold text-slate-600">Nothing selected</p>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-400">Click a resource or connection to edit it. Double-click a resource (or press F2) to rename it.</p>
      </div>
    );
  }

  const kind = node.type as ResourceKind;
  const entry = CATALOG[kind];
  const data = node.data as Record<string, unknown>;
  const set = (patch: Record<string, unknown>) => actions.updateNode(node.id, patch);

  let body: ReactNode = null;
  switch (kind) {
    case 'vnet': {
      const d = dataOf<'vnet'>(node) as VnetData;
      body = (
        <Section title="Network">
          <Field label="Address spaces">
            <ListEditor values={d.addressSpaces} onChange={(addressSpaces) => set({ addressSpaces })} placeholder="10.0.0.0/16" addLabel="Address space" />
          </Field>
          <Field label="Region">
            <select className={inputClass} value={d.region} onChange={(e) => set({ region: e.target.value })}>
              {REGIONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
          <Field label="DNS servers" hint="Empty uses Azure-provided DNS. Point it at a DNS Private Resolver inbound endpoint, a firewall DNS proxy or DNS VMs in the hub.">
            <ListEditor values={d.dnsServers ?? []} onChange={(dnsServers) => set({ dnsServers: dnsServers.length ? dnsServers : undefined })} placeholder="10.0.1.4" addLabel="DNS server" />
          </Field>
          <Field label="Private DNS zones">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="dnsLink" empty="No linked zones. Names resolve through Azure-provided DNS only." />
          </Field>
          <Field label="Virtual WAN">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="hubConnection" empty="Not connected to a Virtual WAN hub." />
          </Field>
        </Section>
      );
      break;
    }
    case 'routeServer': {
      const d = dataOf<'routeServer'>(node) as RouteServerData;
      body = (
        <>
          <Section title="Route Server">
            <p className="text-[12px] leading-snug text-slate-500">
              ASN 65515. Learns routes from its BGP peers and programs them into every subnet of this VNet and of peered VNets that use the remote gateway or Route Server. It never forwards traffic. VNet and peering routes always win over learned routes.
            </p>
            <Toggle
              checked={d.branchToBranch}
              onChange={(branchToBranch) => set({ branchToBranch })}
              label="Branch-to-branch"
              description="Exchange routes with VPN/ExpressRoute gateways in this VNet, so on-premises learns the NVA prefixes."
            />
          </Section>
          <Section title="BGP peers">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="bgp" empty="No peers. Hover the Route Server and click + to peer with an NVA (up to 16)." />
          </Section>
        </>
      );
      break;
    }
    case 'privateDnsZone': {
      const d = dataOf<'privateDnsZone'>(node) as PrivateDnsZoneData;
      body = (
        <>
          <Section title="Zone">
            <Field label="Zone name" hint="Private endpoints use privatelink zones, e.g. privatelink.blob.core.windows.net.">
              <input className={inputClass} value={d.zoneName} onChange={(e) => set({ zoneName: e.target.value })} />
            </Field>
            <Toggle
              checked={d.fallbackToInternet}
              onChange={(fallbackToInternet) => set({ fallbackToInternet })}
              label="Fallback to internet"
              description="When the zone has no record, resolve publicly instead of returning NXDOMAIN."
            />
          </Section>
          <Section title="A records">
            <RecordsEditor records={d.records} onChange={(records) => set({ records })} />
            <p className="text-[12px] leading-snug text-slate-400">Autoregistered VMs and private endpoint zone groups add records automatically.</p>
          </Section>
          <Section title="Linked virtual networks">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="dnsLink" empty="Not linked. Hover the zone and click + to link a VNet." />
          </Section>
          <Section title="Private endpoints (zone groups)">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="zoneGroup" empty="None." />
          </Section>
        </>
      );
      break;
    }
    case 'vwanHub': {
      const d = dataOf<'vwanHub'>(node) as VwanHubData;
      body = (
        <>
          <Section title="Hub">
            <Field label="Hub address space" hint="At least /24 (/22 with Azure Firewall). Can't overlap connected VNets or other hubs.">
              <input className={cx(inputClass, 'tabular-nums')} value={d.addressPrefix} onChange={(e) => set({ addressPrefix: e.target.value })} />
            </Field>
            <Field label="Region">
              <select className={inputClass} value={d.region} onChange={(e) => set({ region: e.target.value })}>
                {REGIONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>
            <Toggle
              checked={d.branchToBranch}
              onChange={(branchToBranch) => set({ branchToBranch })}
              label="Branch-to-branch"
              description="Virtual WAN setting: let VPN and ExpressRoute branches reach each other through the hubs."
            />
            <p className="text-[12px] leading-snug text-slate-400">All hubs on the canvas are in one Standard Virtual WAN and reach each other automatically.</p>
          </Section>
          <Section title="Security">
            <Toggle
              checked={d.secured}
              onChange={(secured) => set(secured ? { secured } : { secured, privateIntent: false, internetIntent: false })}
              label="Secured hub (Azure Firewall)"
            />
            <Toggle
              checked={d.privateIntent}
              disabled={!d.secured}
              onChange={(privateIntent) => set({ privateIntent })}
              label="Routing intent: private traffic"
              description="VNet, branch and hub-to-hub traffic goes through the firewall. Spokes get RFC1918 summary routes."
            />
            <Toggle
              checked={d.internetIntent}
              disabled={!d.secured}
              onChange={(internetIntent) => set({ internetIntent })}
              label="Routing intent: internet traffic"
              description="Spokes and branches get 0.0.0.0/0 to the firewall, which SNATs to the internet."
            />
          </Section>
          {d.secured && (
            <Section title="Firewall rules">
              <FirewallRulesEditor rules={d.firewallRules} onChange={(firewallRules) => set({ firewallRules })} />
            </Section>
          )}
          <Section title="Connected virtual networks">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="hubConnection" empty="None. Hover the hub and click + to connect a VNet." />
          </Section>
          <Section title="Branches">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="hubSite" empty="None. Connect on-premises sites over VPN or ExpressRoute." />
          </Section>
        </>
      );
      break;
    }
    case 'subnet': {
      const d = dataOf<'subnet'>(node) as SubnetData;
      body = (
        <>
          <Section title="Network">
            <Field label="Address range" hint="Azure reserves the first four addresses and the last one.">
              <input className={cx(inputClass, 'tabular-nums')} value={d.cidr} onChange={(e) => set({ cidr: e.target.value })} />
            </Field>
            <Toggle
              checked={d.privateSubnet}
              onChange={(privateSubnet) => set({ privateSubnet })}
              label="Private subnet"
              description="No default outbound access (the default for new VNets). Workloads need a NAT gateway, public IP or firewall to reach the internet."
            />
          </Section>
          <Section title="Attached">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} />
          </Section>
        </>
      );
      break;
    }
    case 'vm': {
      const d = dataOf<'vm'>(node) as VmData;
      body = (
        <>
          <Section title="Network interface">
            <IpField value={d.privateIp} onChange={(privateIp) => set({ privateIp })} onAuto={() => actions.autoIp(node.id)} />
            <Toggle checked={d.publicIp} onChange={(publicIp) => set({ publicIp })} label="Public IP" description="Reachable from the internet (subject to NSGs) and used for outbound." />
          </Section>
          <Section title="NIC security group">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} />
          </Section>
          <Section title="Backend pools">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="backend" empty="Not behind a load balancer or application gateway." />
          </Section>
        </>
      );
      break;
    }
    case 'loadBalancer': {
      const d = dataOf<'loadBalancer'>(node) as LoadBalancerData;
      const internal = Boolean(node.parentId);
      body = (
        <>
          <Section title={internal ? 'Internal frontend' : 'Public frontend'}>
            {internal ? (
              <IpField value={d.privateIp} onChange={(privateIp) => set({ privateIp })} onAuto={() => actions.autoIp(node.id)} hint="Can be the next hop of a UDR (e.g. in front of NVAs with an HA ports rule)." />
            ) : (
              <Field label="Public IP" hint="Drag the load balancer into a subnet to make it internal.">
                <input className={cx(inputClass, 'tabular-nums')} value={d.publicFrontendIp} onChange={(e) => set({ publicFrontendIp: e.target.value })} />
              </Field>
            )}
          </Section>
          <Section title="Load-balancing rules">
            <LbRulesEditor rules={d.rules} internal={internal} onChange={(rules) => set({ rules })} />
            <p className="text-[12px] leading-snug text-slate-400">Health probes come from 168.63.129.16 (AzureLoadBalancer) on the backend port. Backends whose NSGs block it drop out of rotation.</p>
          </Section>
          {!internal && (
            <Section title="Outbound">
              <Toggle
                checked={d.outboundSnat}
                onChange={(outboundSnat) => set({ outboundSnat })}
                label="Outbound rule"
                description="Backends reach the internet by SNAT to this frontend. A NAT gateway or instance public IP takes precedence."
              />
            </Section>
          )}
          <Section title="Backend pool">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="backend" empty="Empty. Hover the load balancer and click + to add VMs or NVAs." />
          </Section>
        </>
      );
      break;
    }
    case 'appGateway': {
      const d = dataOf<'appGateway'>(node) as AppGatewayData;
      body = (
        <>
          <Section title="Frontend">
            <IpField value={d.privateIp} onChange={(privateIp) => set({ privateIp })} onAuto={() => actions.autoIp(node.id)} />
            <Toggle checked={d.publicFrontend} onChange={(publicFrontend) => set({ publicFrontend })} label="Public frontend" description="Accept connections from the internet." />
          </Section>
          <Section title="Listeners">
            <ListenersEditor listeners={d.listeners} onChange={(listeners) => set({ listeners })} />
          </Section>
          <Section title="Backend settings">
            <Field label="Backend port" hint="The gateway connects to backends from its own subnet on this port.">
              <input
                type="number"
                min={1}
                max={65535}
                className={cx(inputClass, 'w-32 tabular-nums')}
                value={d.backendPort}
                onChange={(e) => set({ backendPort: Number(e.target.value) })}
              />
            </Field>
            <Toggle checked={d.waf} onChange={(waf) => set({ waf })} label="WAF" description="Web Application Firewall (WAF_v2). Shown for completeness; request inspection is not simulated." />
          </Section>
          <Section title="Backend pool">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="backend" empty="Empty. Hover the gateway and click + to add VMs, NVAs or private endpoints." />
          </Section>
        </>
      );
      break;
    }
    case 'nva': {
      const d = dataOf<'nva'>(node) as NvaData;
      body = (
        <>
          <Section title="Appliance">
            <IpField value={d.privateIp} onChange={(privateIp) => set({ privateIp })} onAuto={() => actions.autoIp(node.id)} hint="Point a UDR at this IP to route through the appliance." />
            <Toggle checked={d.ipForwarding} onChange={(ipForwarding) => set({ ipForwarding })} label="IP forwarding" description="Without it Azure drops packets not addressed to the NIC." />
            <Toggle checked={d.stateful} onChange={(stateful) => set({ stateful })} label="Stateful" description="Stateful appliances drop replies that take a different path (asymmetric routing)." />
            <Toggle checked={d.publicIp} onChange={(publicIp) => set({ publicIp })} label="Public IP" />
          </Section>
          <Section title="NIC security group">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} />
          </Section>
          <Section title="Backend pools">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="backend" empty="Not behind a load balancer." />
          </Section>
          <Section title="BGP (Route Server)">
            <Field label="ASN" hint="Not 65515, 65517–65520, 8074, 8075 or 12076 (reserved by Azure).">
              <input
                type="number"
                className={cx(inputClass, 'w-40 tabular-nums')}
                value={d.bgpAsn ?? ''}
                placeholder="65010"
                onChange={(e) => set({ bgpAsn: e.target.value === '' ? undefined : Number(e.target.value) })}
              />
            </Field>
            <Field label="Advertised prefixes" hint="Ranges the NVA can reach (for example over an SD-WAN tunnel). 0.0.0.0/0 also needs a UDR on the NVA subnet.">
              <ListEditor values={d.bgpPrefixes ?? []} onChange={(bgpPrefixes) => set({ bgpPrefixes })} placeholder="192.168.0.0/16" addLabel="Prefix" />
            </Field>
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="bgp" empty="Not peered with a Route Server." />
          </Section>
        </>
      );
      break;
    }
    case 'firewall': {
      const d = dataOf<'firewall'>(node) as FirewallData;
      body = (
        <>
          <Section title="Firewall">
            <IpField value={d.privateIp} onChange={(privateIp) => set({ privateIp })} onAuto={() => actions.autoIp(node.id)} hint="Use this IP as the next hop in route tables." />
          </Section>
          <Section title="Network rules">
            <FirewallRulesEditor rules={d.rules} onChange={(rules) => set({ rules })} />
          </Section>
        </>
      );
      break;
    }
    case 'vpnGateway':
    case 'erGateway':
    case 'bastion': {
      const d = node.data as unknown as GatewayData;
      body = (
        <Section title="Network">
          <IpField value={d.privateIp} onChange={(privateIp) => set({ privateIp })} onAuto={() => actions.autoIp(node.id)} />
          {kind !== 'bastion' && <p className="text-[12px] text-slate-400">Connect it to an on-premises site. Peered VNets can use it through gateway transit.</p>}
        </Section>
      );
      break;
    }
    case 'privateEndpoint': {
      const d = dataOf<'privateEndpoint'>(node) as PrivateEndpointData;
      body = (
        <Section title="Private endpoint">
          <Field label="Target service">
            <input className={inputClass} value={d.target} onChange={(e) => set({ target: e.target.value })} />
          </Field>
          <Field label="Service name (FQDN)" hint="Public DNS CNAMEs this to <name>.privatelink.<suffix>. Trace it by name from the Simulate tab.">
            <input className={inputClass} value={d.fqdn ?? ''} placeholder="mystorage.blob.core.windows.net" onChange={(e) => set({ fqdn: e.target.value })} />
          </Field>
          <IpField value={d.privateIp} onChange={(privateIp) => set({ privateIp })} onAuto={() => actions.autoIp(node.id)} />
          <Toggle
            checked={d.networkPolicies}
            onChange={(networkPolicies) => set({ networkPolicies })}
            label="Network policies"
            description="When off (the default), subnet NSG rules are not enforced on the endpoint."
          />
          <Field label="DNS zone groups">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} kind="zoneGroup" empty="None. Link it to a privatelink DNS zone so its A record is created." />
          </Field>
        </Section>
      );
      break;
    }
    case 'nsg': {
      const d = dataOf<'nsg'>(node) as NsgData;
      body = (
        <>
          <Section title="Security rules">
            <NsgRulesEditor rules={d.rules} onChange={(rules) => set({ rules })} />
          </Section>
          <Section title="Associated with">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} />
          </Section>
        </>
      );
      break;
    }
    case 'routeTable': {
      const d = dataOf<'routeTable'>(node) as RouteTableData;
      body = (
        <>
          <Section title="Routes">
            <RoutesEditor routes={d.routes} onChange={(routes) => set({ routes })} applianceIps={applianceIps} />
          </Section>
          <Section title="Settings">
            <Toggle
              checked={d.propagateGatewayRoutes}
              onChange={(propagateGatewayRoutes) => set({ propagateGatewayRoutes })}
              label="Propagate gateway routes"
              description="Learn on-premises routes from VPN/ExpressRoute gateways. Turn off to force hybrid traffic through your own routes."
            />
          </Section>
          <Section title="Associated subnets">
            <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} />
          </Section>
        </>
      );
      break;
    }
    case 'natGateway':
      body = (
        <Section title="Associated subnets">
          <AttachmentList nodeId={node.id} nodes={nodes} edges={edges} actions={actions} />
        </Section>
      );
      break;
    case 'onPremises': {
      const d = dataOf<'onPremises'>(node) as OnPremisesData;
      body = (
        <Section title="Site">
          <Field label="Address prefixes" hint="Advertised to Azure through the connected gateway.">
            <ListEditor values={d.addressPrefixes} onChange={(addressPrefixes) => set({ addressPrefixes })} placeholder="192.168.0.0/16" addLabel="Prefix" />
          </Field>
          <Field label="Test host IP" hint="Used when this site is a trace source or destination.">
            <input className={cx(inputClass, 'tabular-nums')} value={d.hostIp} onChange={(e) => set({ hostIp: e.target.value })} />
          </Field>
        </Section>
      );
      break;
    }
    case 'internet': {
      const d = dataOf<'internet'>(node) as InternetData;
      body = (
        <Section title="Public host">
          <Field label="Host IP" hint="A public address used for inbound and outbound traces.">
            <input className={cx(inputClass, 'tabular-nums')} value={d.hostIp} onChange={(e) => set({ hostIp: e.target.value })} />
          </Field>
        </Section>
      );
      break;
    }
  }

  return (
    <div>
      <div className="flex items-start gap-3 px-5 pb-4 pt-5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm">
          <KindIcon kind={kind} className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">{entry.label}</p>
          <input
            value={String(data.name ?? '')}
            onChange={(e) => set({ name: e.target.value })}
            aria-label="Name"
            className="-ml-1.5 mt-0.5 w-full rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-[17px] font-bold text-slate-800 outline-none transition hover:border-slate-200 focus:border-sky-300 focus:bg-white focus:ring-4 focus:ring-sky-100"
          />
          {entry.requiredSubnet && <p className="mt-0.5 text-[12px] text-slate-400">Lives in {entry.requiredSubnet}</p>}
          {kind === 'loadBalancer' && <p className="mt-0.5 text-[12px] text-slate-400">{node.parentId ? 'Internal (private frontend)' : 'Public (internet-facing frontend)'}</p>}
          {kind === 'appGateway' && <p className="mt-0.5 text-[12px] text-slate-400">Needs a dedicated subnet</p>}
        </div>
      </div>
      {body}
      <Section title="Appearance">
        <ColorPicker value={data.color as ColorId | undefined} onChange={(color) => set({ color })} />
        <Field label="Notes">
          <textarea
            value={String(data.notes ?? '')}
            onChange={(e) => set({ notes: e.target.value })}
            rows={2}
            placeholder="Anything worth remembering"
            className={cx(inputClass, 'resize-y')}
          />
        </Field>
      </Section>
      <Section title="Danger zone">
        <Button variant="danger" onClick={() => actions.removeNode(node.id)}>
          <TrashIcon /> Delete {kind === 'vnet' || kind === 'subnet' ? 'with contents' : 'resource'}
        </Button>
      </Section>
    </div>
  );
}
