import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ArmError, listSubscriptions, listTenants, type Subscription, type Tenant } from '@/lib/netsim/azure/arm';
import { describeAuthError, getArmToken, isAzureImportConfigured, signIn, signOut, type Session } from '@/lib/netsim/azure/auth';
import { emptyExtras, fetchExtras, fetchResources, type Inventory } from '@/lib/netsim/azure/inventory';
import { listVnets, mapInventory, mergeExtras, planExtras, type ImportResult, type VnetSummary } from '@/lib/netsim/azure/mapper';
import { Button, cx, Field, inputClass, Modal, SearchIcon } from './ui';

/**
 * "Import from Azure": sign in, pick a tenant and subscriptions, pick VNets,
 * import. Everything runs in the browser with the user's own token; Azure Hub
 * never sees the token or the data.
 */

type Step =
  | { kind: 'intro' }
  | { kind: 'scope' }
  | { kind: 'vnets'; inventory: Inventory }
  | { kind: 'busy'; message: string };

function errorText(error: unknown): string {
  if (error instanceof ArmError) {
    if (error.status === 401 || error.status === 403) return `Azure refused the request (${error.code ?? error.status}). You need at least Reader on the subscriptions you import.`;
    return error.message;
  }
  return describeAuthError(error);
}

function Checklist<T>({
  items,
  selected,
  onChange,
  getId,
  render,
  search,
}: {
  items: T[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  getId: (item: T) => string;
  render: (item: T) => ReactNode;
  search: (item: T) => string;
}) {
  const [query, setQuery] = useState('');
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((item) => search(item).toLowerCase().includes(q)) : items;
  }, [items, query, search]);
  const allVisible = visible.length > 0 && visible.every((item) => selected.has(getId(item)));
  const toggleAll = () => {
    const next = new Set(selected);
    for (const item of visible) {
      if (allVisible) next.delete(getId(item));
      else next.add(getId(item));
    }
    onChange(next);
  };
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <div className="relative flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
            <SearchIcon />
          </span>
          <input className={cx(inputClass, 'pl-9')} placeholder="Filter" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <Button variant="ghost" onClick={toggleAll} disabled={visible.length === 0}>
          {allVisible ? 'Clear' : 'Select all'}
        </Button>
      </div>
      <div className="max-h-[42vh] space-y-1 overflow-auto rounded-2xl border border-slate-200 p-1.5">
        {visible.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-slate-400">Nothing matches.</p>}
        {visible.map((item) => {
          const id = getId(item);
          return (
            <label key={id} className={cx('flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 hover:bg-slate-50', selected.has(id) && 'bg-sky-50/60')}>
              <input
                type="checkbox"
                className="h-4 w-4 accent-sky-600"
                checked={selected.has(id)}
                onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(id);
                  else next.delete(id);
                  onChange(next);
                }}
              />
              <span className="min-w-0 flex-1">{render(item)}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

export function AzureImportModal({ onClose, onImport }: { onClose: () => void; onImport: (result: ImportResult) => void }) {
  const [step, setStep] = useState<Step>({ kind: 'intro' });
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [selectedSubs, setSelectedSubs] = useState<Set<string>>(new Set());
  const [selectedVnets, setSelectedVnets] = useState<Set<string>>(new Set());
  const configured = isAzureImportConfigured();

  const loadSubscriptions = useCallback(async (tenant: string) => {
    setError(null);
    setStep({ kind: 'busy', message: 'Loading subscriptions…' });
    try {
      const token = await getArmToken(tenant);
      const subs = (await listSubscriptions(token)).filter((s) => s.tenantId === tenant);
      setSubscriptions(subs);
      setSelectedSubs(new Set(subs.length <= 10 ? subs.map((s) => s.subscriptionId) : []));
    } catch (e) {
      setSubscriptions([]);
      setError(errorText(e));
    }
    setStep({ kind: 'scope' });
  }, []);

  const start = async () => {
    setError(null);
    setStep({ kind: 'busy', message: 'Waiting for Microsoft sign-in…' });
    try {
      const signed = await signIn();
      setSession(signed);
      const token = await getArmToken();
      const list = await listTenants(token);
      setTenants(list);
      const home = signed.account.tenantId;
      setTenantId(home);
      await loadSubscriptions(home);
    } catch (e) {
      setError(errorText(e));
      setStep({ kind: 'intro' });
    }
  };

  const loadNetworks = async () => {
    setError(null);
    setStep({ kind: 'busy', message: 'Reading networks with Azure Resource Graph…' });
    try {
      const token = await getArmToken(tenantId);
      const resources = await fetchResources(token, [...selectedSubs]);
      const vnets = listVnets(resources);
      setSelectedVnets(new Set(vnets.length <= 25 ? vnets.map((v) => v.id) : []));
      setStep({ kind: 'vnets', inventory: { resources, extras: emptyExtras() } });
    } catch (e) {
      setError(errorText(e));
      setStep({ kind: 'scope' });
    }
  };

  const importSelected = async (inventory: Inventory) => {
    setError(null);
    const vnetIds = [...selectedVnets];
    try {
      const token = await getArmToken(tenantId);
      const progress = (label: string) => (done: number, total: number) => setStep({ kind: 'busy', message: `${label} (${done}/${total})…` });
      setStep({ kind: 'busy', message: 'Reading hubs, Route Servers and private endpoints…' });
      const first = await fetchExtras(token, planExtras(inventory.resources, vnetIds), progress('Reading hubs, Route Servers and private endpoints'));
      setStep({ kind: 'busy', message: 'Reading firewall rules and DNS records…' });
      const second = await fetchExtras(token, planExtras(inventory.resources, vnetIds, first), progress('Reading firewall rules and DNS records'));
      const tenant = tenants.find((t) => t.tenantId === tenantId);
      const result = mapInventory(
        { resources: inventory.resources, extras: mergeExtras(first, second) },
        vnetIds,
        `Imported from ${tenant?.displayName ?? tenant?.defaultDomain ?? 'Azure'}`
      );
      onImport(result);
    } catch (e) {
      setError(errorText(e));
      setStep({ kind: 'vnets', inventory });
    }
  };

  const disconnect = async () => {
    await signOut().catch(() => undefined);
    setSession(null);
    setTenants([]);
    setSubscriptions([]);
    setStep({ kind: 'intro' });
  };

  const subSearch = useCallback((s: Subscription) => `${s.displayName} ${s.subscriptionId}`, []);
  const vnetSearch = useCallback((v: VnetSummary) => `${v.name} ${v.resourceGroup} ${v.location} ${v.addressSpaces.join(' ')}`, []);
  const subName = (id: string) => subscriptions.find((s) => s.subscriptionId === id)?.displayName ?? id;

  let body: ReactNode;
  let footer: ReactNode;

  if (!configured) {
    body = (
      <p className="text-[14px] leading-relaxed text-slate-500">
        Import from Azure isn’t available here yet. Use Import JSON in the meantime.
        {process.env.NODE_ENV !== 'production' && (
          <span className="mt-2 block text-[12px] text-slate-400">
            Dev: set <code>NEXT_PUBLIC_NETSIM_ENTRA_CLIENT_ID</code> to the Entra app’s client ID.
          </span>
        )}
      </p>
    );
  } else if (step.kind === 'intro') {
    body = (
      <div className="space-y-3 text-[14px] leading-relaxed text-slate-500">
        <p>Sign in with your work account to draw your real networks: VNets, subnets, NSGs, route tables, firewalls, gateways, peerings and more.</p>
        <ul className="list-disc space-y-1 pl-5 text-[13px]">
          <li>Read-only. You see exactly what your account can read; Reader on the subscriptions is enough.</li>
          <li>Runs in your browser. Your sign-in and your network data go straight to Microsoft and never through Azure Hub.</li>
          <li>Some tenants require an admin to approve Azure Hub the first time.</li>
        </ul>
      </div>
    );
    footer = (
      <Button variant="primary" onClick={() => void start()}>
        Sign in with Microsoft
      </Button>
    );
  } else if (step.kind === 'busy') {
    body = (
      <div className="flex items-center gap-3 py-8 text-[14px] text-slate-500">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-200 border-t-sky-500" />
        {step.message}
      </div>
    );
  } else if (step.kind === 'scope') {
    body = (
      <div className="space-y-4">
        <Field label="Tenant">
          <select
            className={inputClass}
            value={tenantId}
            onChange={(e) => {
              setTenantId(e.target.value);
              void loadSubscriptions(e.target.value);
            }}
          >
            {tenants.map((tenant) => (
              <option key={tenant.tenantId} value={tenant.tenantId}>
                {tenant.displayName ?? tenant.defaultDomain ?? tenant.tenantId}
              </option>
            ))}
          </select>
        </Field>
        {subscriptions.length === 0 && !error ? (
          <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-[13px] text-slate-400">No subscriptions you can read in this tenant.</p>
        ) : (
          <Checklist
            items={subscriptions}
            selected={selectedSubs}
            onChange={setSelectedSubs}
            getId={(s) => s.subscriptionId}
            search={subSearch}
            render={(s) => (
              <>
                <span className="block truncate text-[14px] font-semibold text-slate-700">{s.displayName}</span>
                <span className="block truncate font-mono text-[11px] text-slate-400">{s.subscriptionId}</span>
              </>
            )}
          />
        )}
      </div>
    );
    footer = (
      <>
        <Button variant="ghost" onClick={() => void disconnect()}>
          Sign out{session ? ` ${session.account.username}` : ''}
        </Button>
        <Button variant="primary" onClick={() => void loadNetworks()} disabled={selectedSubs.size === 0}>
          Find networks in {selectedSubs.size} subscription{selectedSubs.size === 1 ? '' : 's'}
        </Button>
      </>
    );
  } else {
    const vnets = listVnets(step.inventory.resources);
    body =
      vnets.length === 0 ? (
        <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-[13px] text-slate-400">No virtual networks in the selected subscriptions.</p>
      ) : (
        <div>
          <p className="mb-3 text-[13px] text-slate-400">
            {vnets.length} virtual network{vnets.length === 1 ? '' : 's'} found. Pick the ones to draw; their NSGs, route tables, gateways, endpoints and DNS zones come along.
          </p>
          <Checklist
            items={vnets}
            selected={selectedVnets}
            onChange={setSelectedVnets}
            getId={(v) => v.id}
            search={vnetSearch}
            render={(v) => (
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-semibold text-slate-700">{v.name}</span>
                  <span className="block truncate text-[12px] text-slate-400">
                    {v.addressSpaces.join(', ')} · {v.location} · {subName(v.subscriptionId)}
                  </span>
                </span>
                <span className="shrink-0 text-[12px] text-slate-400">
                  {v.subnetCount} subnet{v.subnetCount === 1 ? '' : 's'}
                  {v.peeringCount ? ` · ${v.peeringCount} peering${v.peeringCount === 1 ? '' : 's'}` : ''}
                </span>
              </span>
            )}
          />
          {selectedVnets.size > 40 && (
            <p className="mt-2 text-[12px] text-amber-700">That’s a lot for one canvas. It will work, but consider importing one region or landing zone at a time.</p>
          )}
        </div>
      );
    footer = (
      <>
        <Button variant="ghost" onClick={() => setStep({ kind: 'scope' })}>
          Back
        </Button>
        <Button variant="primary" onClick={() => void importSelected(step.inventory)} disabled={selectedVnets.size === 0}>
          Import {selectedVnets.size} VNet{selectedVnets.size === 1 ? '' : 's'}
        </Button>
      </>
    );
  }

  return (
    <Modal title="Import from Azure" onClose={onClose} width="max-w-2xl" footer={footer}>
      {error && <p className="mb-3 rounded-2xl bg-rose-50 px-4 py-3 text-[13px] text-rose-700">{error}</p>}
      {body}
    </Modal>
  );
}
