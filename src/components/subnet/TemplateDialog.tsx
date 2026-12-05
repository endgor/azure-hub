import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { ShareableSubnetPlan } from '@/lib/shareSubnetPlan';
import { inetAtov, inetNtoa, isRfc1918Cidr, normaliseNetwork } from '@/lib/subnet';
import {
  DEFAULT_HUB_SPOKE_OPTIONS,
  DEFAULT_SINGLE_VNET_OPTIONS,
  MAX_SPOKES,
  MIN_SPOKES,
  buildTemplatePlan,
  requiredBasePrefix,
  type HubSpokeOptions,
  type SingleVnetOptions,
  type SubnetTemplateId
} from '@/lib/subnet/templates';

interface TemplateDialogProps {
  isOpen: boolean;
  onClose: () => void;
  initialNetwork: number;
  initialPrefix: number;
  onApply: (plan: ShareableSubnetPlan) => void;
}

const TEMPLATES: { id: SubnetTemplateId; title: string; description: string }[] = [
  {
    id: 'hub-spoke',
    title: 'Hub and spoke',
    description: 'A hub VNet for firewall, gateway and shared services, with peered spoke VNets for workloads.'
  },
  {
    id: 'single-vnet',
    title: 'Single VNet',
    description: 'One VNet with workload, private endpoint and optional gateway and Bastion subnets.'
  }
];

const SOURCES = [
  { label: 'Hub-spoke topology', href: 'https://learn.microsoft.com/azure/architecture/networking/architecture/hub-spoke' },
  { label: 'VNet and subnet sizing', href: 'https://learn.microsoft.com/azure/networking/design-guide/vnets-subnets' }
];

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/30 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

function PrefixSelect({ value, options, onChange }: { value: number; options: number[]; onChange: (value: number) => void }) {
  return (
    <select value={value} onChange={(event) => onChange(Number(event.target.value))} className={inputClass}>
      {options.map((prefix) => (
        <option key={prefix} value={prefix}>
          /{prefix} ({(2 ** (32 - prefix)).toLocaleString('en-US')} addresses)
        </option>
      ))}
    </select>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (checked: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/60">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-600 dark:bg-slate-700"
      />
      <span>
        <span className="block text-sm font-medium text-slate-800 dark:text-slate-200">{label}</span>
        <span className="block text-xs text-slate-500 dark:text-slate-400">{hint}</span>
      </span>
    </label>
  );
}

export default function TemplateDialog({ isOpen, onClose, initialNetwork, initialPrefix, onApply }: TemplateDialogProps): ReactElement | null {
  const panelRef = useRef<HTMLDivElement>(null);
  const [templateId, setTemplateId] = useState<SubnetTemplateId>('hub-spoke');
  const [network, setNetwork] = useState(inetNtoa(initialNetwork));
  const [prefix, setPrefix] = useState(String(initialPrefix));
  const [hubSpoke, setHubSpoke] = useState<HubSpokeOptions>(DEFAULT_HUB_SPOKE_OPTIONS);
  const [singleVnet, setSingleVnet] = useState<SingleVnetOptions>(DEFAULT_SINGLE_VNET_OPTIONS);

  // Start from the plan's current address space each time the dialog opens.
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const openKey = isOpen ? `${initialNetwork}/${initialPrefix}` : null;
  if (openKey !== openedFor) {
    setOpenedFor(openKey);
    if (openKey) {
      setNetwork(inetNtoa(initialNetwork));
      setPrefix(String(initialPrefix));
    }
  }

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    panelRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen, onClose]);

  const options = templateId === 'hub-spoke' ? hubSpoke : singleVnet;

  const result = useMemo(() => {
    const address = inetAtov(network.trim());
    const parsedPrefix = Number(prefix);
    if (address === null) return { ok: false as const, error: 'Enter a valid IPv4 network address.' };
    if (!Number.isInteger(parsedPrefix) || parsedPrefix < 8 || parsedPrefix > 30) {
      return { ok: false as const, error: 'Mask bits must be between 8 and 30.' };
    }
    const base = normaliseNetwork(address, parsedPrefix);
    if (!isRfc1918Cidr(base, parsedPrefix)) {
      return { ok: false as const, error: 'Use an RFC 1918 private range: 10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16.' };
    }
    return { ...buildTemplatePlan(templateId, options, base, parsedPrefix), base, basePrefix: parsedPrefix };
  }, [network, prefix, templateId, options]);

  const minimumPrefix = requiredBasePrefix(templateId, options);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Start from a template"
        tabIndex={-1}
        className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl outline-none sm:max-h-[88vh] sm:rounded-2xl dark:bg-slate-900"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Start from a template</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Builds a plan with Azure&apos;s required subnet names and sizes, plus room to grow.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close templates"
            className="rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto px-5 py-5">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Template">
            {TEMPLATES.map((template) => {
              const selected = template.id === templateId;
              return (
                <button
                  key={template.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setTemplateId(template.id)}
                  className={`rounded-xl border p-3 text-left transition ${
                    selected
                      ? 'border-sky-500 bg-sky-50 ring-1 ring-sky-500 dark:border-sky-400 dark:bg-sky-500/10 dark:ring-sky-400'
                      : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600'
                  }`}
                >
                  <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">{template.title}</span>
                  <span className="mt-1 block text-xs text-slate-600 dark:text-slate-400">{template.description}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
            <Field label="Address space" hint={`This layout needs at least a /${minimumPrefix}.`}>
              <input value={network} onChange={(event) => setNetwork(event.target.value)} className={`${inputClass} font-mono`} spellCheck={false} />
            </Field>
            <Field label="Mask bits">
              <input
                value={prefix}
                onChange={(event) => setPrefix(event.target.value)}
                inputMode="numeric"
                className={`${inputClass} font-mono`}
              />
            </Field>
          </div>

          {templateId === 'hub-spoke' ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Hub VNet size" hint="Larger than needed, so new shared subnets fit later.">
                  <PrefixSelect value={hubSpoke.hubPrefix} options={[21, 22, 23]} onChange={(value) => setHubSpoke({ ...hubSpoke, hubPrefix: value })} />
                </Field>
                <Field label="Spoke VNet size">
                  <PrefixSelect value={hubSpoke.spokePrefix} options={[22, 23, 24]} onChange={(value) => setHubSpoke({ ...hubSpoke, spokePrefix: value })} />
                </Field>
                <Field label="Number of spokes" hint={`${MIN_SPOKES} to ${MAX_SPOKES}.`}>
                  <input
                    type="number"
                    min={MIN_SPOKES}
                    max={MAX_SPOKES}
                    value={hubSpoke.spokeCount}
                    onChange={(event) => {
                      const value = Math.round(Number(event.target.value));
                      if (Number.isFinite(value)) {
                        setHubSpoke({ ...hubSpoke, spokeCount: Math.min(MAX_SPOKES, Math.max(MIN_SPOKES, value)) });
                      }
                    }}
                    className={inputClass}
                  />
                </Field>
              </div>

              <div className="space-y-0.5">
                <p className="px-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                  Always included: GatewaySubnet and AzureFirewallSubnet in the hub, workload and private endpoint subnets in each spoke.
                </p>
                <Toggle
                  checked={hubSpoke.firewallManagement}
                  onChange={(checked) => setHubSpoke({ ...hubSpoke, firewallManagement: checked })}
                  label="Firewall management subnet"
                  hint="Required for Firewall Basic and for forced tunneling."
                />
                <Toggle
                  checked={hubSpoke.bastion}
                  onChange={(checked) => setHubSpoke({ ...hubSpoke, bastion: checked })}
                  label="Azure Bastion"
                  hint="Secure RDP/SSH to VMs in every spoke."
                />
                <Toggle
                  checked={hubSpoke.dnsResolver}
                  onChange={(checked) => setHubSpoke({ ...hubSpoke, dnsResolver: checked })}
                  label="DNS Private Resolver"
                  hint="Inbound and outbound endpoint subnets for hybrid DNS."
                />
                <Toggle
                  checked={hubSpoke.routeServer}
                  onChange={(checked) => setHubSpoke({ ...hubSpoke, routeServer: checked })}
                  label="Azure Route Server"
                  hint="Only if you run network virtual appliances that exchange routes over BGP."
                />
                <Toggle
                  checked={hubSpoke.appGateway}
                  onChange={(checked) => setHubSpoke({ ...hubSpoke, appGateway: checked })}
                  label="Application Gateway in spoke 1"
                  hint="Adds a /24 subnet, so spoke 1 doubles in size."
                />
              </div>
            </>
          ) : (
            <>
              <Field label="VNet size" hint="Larger than needed, so new subnets fit later.">
                <PrefixSelect value={singleVnet.vnetPrefix} options={[21, 22, 23]} onChange={(value) => setSingleVnet({ ...singleVnet, vnetPrefix: value })} />
              </Field>
              <div className="space-y-0.5">
                <p className="px-2 text-xs font-medium text-slate-600 dark:text-slate-300">Always included: workload and private endpoint subnets.</p>
                <Toggle
                  checked={singleVnet.gateway}
                  onChange={(checked) => setSingleVnet({ ...singleVnet, gateway: checked })}
                  label="VPN / ExpressRoute gateway"
                  hint="GatewaySubnet for connecting on-premises networks."
                />
                <Toggle
                  checked={singleVnet.bastion}
                  onChange={(checked) => setSingleVnet({ ...singleVnet, bastion: checked })}
                  label="Azure Bastion"
                  hint="Secure RDP/SSH to VMs without public IPs."
                />
                <Toggle
                  checked={singleVnet.appGateway}
                  onChange={(checked) => setSingleVnet({ ...singleVnet, appGateway: checked })}
                  label="Application Gateway"
                  hint="Adds a dedicated /24 subnet."
                />
              </div>
            </>
          )}

          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Based on Microsoft&apos;s required subnet names, minimum sizes and reference architectures (
            {SOURCES.map((source, index) => (
              <span key={source.href}>
                {index > 0 && ', '}
                <a href={source.href} target="_blank" rel="noopener noreferrer" className="text-sky-600 underline-offset-2 hover:underline dark:text-sky-400">
                  {source.label}
                </a>
              </span>
            ))}
            ). The overall layout is a starting point, not an official Microsoft plan.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-3 dark:border-slate-700">
          <p className={`min-w-0 flex-1 text-xs ${result.ok ? 'text-slate-600 dark:text-slate-300' : 'text-rose-600 dark:text-rose-400'}`} role="status">
            {result.ok
              ? `${result.vnetCount} VNet${result.vnetCount === 1 ? '' : 's'}, ${result.subnetCount} subnets in ${inetNtoa(result.base)}/${result.basePrefix}. Replaces the current plan.`
              : result.error}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!result.ok}
              onClick={() => {
                if (result.ok) onApply(result.plan);
              }}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Create plan
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
