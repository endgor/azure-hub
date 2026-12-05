import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { GetStaticPaths, GetStaticProps } from 'next';
import Layout from '@/components/Layout';
import Select, { type SelectOption } from '@/components/shared/Select';
import LastUpdated from '@/components/shared/LastUpdated';
import Tooltip from '@/components/Tooltip';
import { Check, ChevronLeft, X } from 'lucide-react';
import { PricingModelChart, RegionPriceChart, type RankedRegion } from '@/components/vmPricing/VmSkuCharts';
import HoursPerMonthField from '@/components/vmPricing/HoursPerMonthField';
import { useHoursPerMonth } from '@/hooks/vmPricing/useHoursPerMonth';
import { useLocalStorageState } from '@/hooks/useLocalStorageState';
import {
  VM_PRICE_MODES,
  formatHourly,
  formatMonthly,
  formatNumber,
  getCurrencyLabel,
  getPriceModeLabel,
  resolvePrice
} from '@/lib/vmPricing/pricing';
import {
  getDetailPageSkus,
  getPricingIndex,
  getSeriesSiblings,
  getSkuRegionPrices,
  getSkuSpec,
  type VmRegionPrice
} from '@/lib/vmPricing/serverVmPricing';
import type { VmCurrency, VmCurrencyRate, VmOperatingSystem, VmPriceMode, VmSkuSpec } from '@/types/vmPricing';

interface VmSkuDetailProps {
  spec: VmSkuSpec;
  regionPrices: VmRegionPrice[];
  currencies: VmCurrencyRate[];
  baseCurrency: VmCurrency;
  lastUpdated: string;
  siblings: string[];
}

type PriceDisplay = 'hourly' | 'monthly';

const labelClass = 'block pl-3 text-xs font-medium text-slate-600 dark:text-slate-300';

function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex rounded-full border border-slate-900/[0.08] bg-slate-900/[0.04] p-1 dark:border-white/[0.1] dark:bg-white/[0.06]"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={`press rounded-full px-3.5 py-1.5 text-xs font-semibold ${
            value === option.value
              ? 'bg-[var(--surface-bg)] text-slate-900 shadow-soft-sm dark:text-white'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SpecItem({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-slate-600 dark:text-slate-300">{label}</dt>
      <dd className="mt-0.5 text-lg font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">{value}</dd>
      {hint && <dd className="text-[11px] text-slate-600 dark:text-slate-300">{hint}</dd>}
    </div>
  );
}

function CapabilityChip({ label, enabled }: { label: string; enabled: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
        enabled
          ? 'bg-emerald-500/[0.1] text-emerald-800 dark:bg-emerald-400/[0.14] dark:text-emerald-300'
          : 'bg-slate-900/[0.04] text-slate-500 line-through decoration-slate-400/60 dark:bg-white/[0.05] dark:text-slate-400'
      }`}
      title={enabled ? `${label}: supported` : `${label}: not supported`}
    >
      {enabled ? (
        <Check aria-hidden="true" strokeWidth={2.5} className="h-3.5 w-3.5" />
      ) : (
        <X aria-hidden="true" strokeWidth={2.5} className="h-3.5 w-3.5" />
      )}
      {label}
      <span className="sr-only">{enabled ? '(supported)' : '(not supported)'}</span>
    </span>
  );
}

export default function VmSkuDetail({
  spec,
  regionPrices,
  currencies,
  baseCurrency,
  lastUpdated,
  siblings
}: VmSkuDetailProps) {
  const [currency, setCurrency] = useLocalStorageState<VmCurrency>('vm-pricing-currency', baseCurrency);
  const [os, setOs] = useLocalStorageState<VmOperatingSystem>('vm-pricing-os', 'linux');
  const [priceMode, setPriceMode] = useLocalStorageState<VmPriceMode>('vm-pricing-mode', 'payg');
  const [display, setDisplay] = useLocalStorageState<PriceDisplay>('vm-pricing-display', 'hourly');
  const [hoursPerMonth, setHoursPerMonth] = useHoursPerMonth();
  const [showAllRegions, setShowAllRegions] = useState(false);

  const currencyRate = useMemo(
    () => currencies.find((entry) => entry.code === currency)?.rate ?? 1,
    [currencies, currency]
  );

  const formatPrice = (value: number | null): string =>
    display === 'hourly'
      ? formatHourly(value, currency, currencyRate)
      : formatMonthly(value, currency, hoursPerMonth, currencyRate);

  /** Every region that lists a price for the selected OS and pricing model, cheapest first. */
  const ranked = useMemo(() => {
    return regionPrices
      .map((entry) => {
        const resolved = resolvePrice(entry.prices, os, priceMode);
        return { ...entry, hourly: resolved?.hourly ?? null, estimated: resolved?.estimated ?? false };
      })
      .filter((entry) => entry.hourly !== null)
      .sort((a, b) => (a.hourly as number) - (b.hourly as number));
  }, [regionPrices, os, priceMode]);

  const cheapest = ranked[0] ?? null;

  /** Pinned to the cheapest pay-as-you-go region so the model controls cannot move it. */
  const modelTableRegion = useMemo(() => {
    const byPayg = regionPrices
      .map((entry) => ({ entry, hourly: resolvePrice(entry.prices, 'linux', 'payg')?.hourly ?? null }))
      .filter((item): item is { entry: VmRegionPrice; hourly: number } => item.hourly !== null)
      .sort((a, b) => a.hourly - b.hourly);

    return byPayg[0]?.entry ?? regionPrices[0] ?? null;
  }, [regionPrices]);


  const vcpus = spec.vcpusAvailable ?? spec.vcpus;
  const isConstrained = spec.vcpusAvailable !== null && spec.vcpus !== null && spec.vcpusAvailable < spec.vcpus;

  const currencyOptions = useMemo<SelectOption[]>(
    () =>
      [...currencies]
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((entry) => ({ value: entry.code, label: entry.code, description: getCurrencyLabel(entry.code) })),
    [currencies]
  );


  return (
    <Layout
      title={`${spec.size} pricing — Azure VM size`}
      description={`${spec.size} costs, specifications and the cheapest Azure regions. ${
        vcpus ?? '?'
      } vCPU, ${spec.memoryGB ?? '?'} GiB memory, with pay-as-you-go, spot, reserved instance and savings plan rates.`}
      canonicalUrl={`https://azurehub.org/tools/vm-pricing/${spec.sku}/`}
      breadcrumbs={[
        { name: 'Home', url: 'https://azurehub.org/' },
        { name: 'VM Pricing', url: 'https://azurehub.org/tools/vm-pricing/' },
        { name: spec.size, url: `https://azurehub.org/tools/vm-pricing/${spec.sku}/` }
      ]}
    >
      <section className="space-y-6">
        <div className="space-y-3">
          <Link
            href="/tools/vm-pricing/"
            className="press inline-flex items-center gap-1 rounded-full bg-[#0071e3]/[0.08] px-3 py-1 text-xs font-semibold text-[#0060c8] hover:bg-[#0071e3]/[0.14] dark:bg-[#0A84FF]/[0.14] dark:text-[#5aa9ff]"
          >
            <ChevronLeft aria-hidden="true" strokeWidth={2.25} className="h-3.5 w-3.5" />
            All VM sizes
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 md:text-4xl">{spec.size}</h1>
            {isConstrained && (
              <Tooltip
                widthClass="w-64"
                content={
                  <div className="space-y-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Constrained cores</p>
                    <p>
                      Runs on {spec.vcpus}-vCPU hardware with only {spec.vcpusAvailable} active, keeping the full memory
                      and disk throughput while cutting per-core licence costs.
                    </p>
                  </div>
                }
              >
                <span className="rounded-full bg-violet-500/[0.12] px-2.5 py-0.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                  constrained
                </span>
              </Tooltip>
            )}
            {spec.specSource === 'unknown' && (
              <span className="rounded-full bg-slate-900/[0.05] px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-white/[0.07] dark:text-slate-300">
                specs n/a
              </span>
            )}
          </div>

          <p className="text-sm text-slate-700 dark:text-slate-200">
            {spec.series} series · {spec.category} · ARM name{' '}
            <code className="rounded-md bg-slate-900/[0.05] px-1.5 py-0.5 font-mono text-xs dark:bg-white/[0.07]">{spec.sku}</code>{' '}
            · priced in {ranked.length} region{ranked.length === 1 ? '' : 's'}
          </p>
          <LastUpdated date={lastUpdated} />
        </div>

        <div className="surface grid overflow-hidden lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="relative flex flex-col justify-between gap-6 bg-emerald-500/[0.12] p-6 dark:bg-emerald-400/[0.12] md:p-8">
            <div>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {os === 'windows' ? 'Windows' : 'Linux'} · {getPriceModeLabel(priceMode)}
              </p>
              {cheapest ? (
                <>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">From</p>
                  <p className="text-5xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white">
                    {formatPrice(cheapest.hourly)}
                  </p>
                  <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">
                    per {display === 'hourly' ? 'hour' : `month (${hoursPerMonth} h)`} in{' '}
                    <span className="font-semibold">{cheapest.displayName}</span>
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">No price listed for this combination.</p>
              )}
            </div>
            {cheapest && (
              <p className="text-sm text-slate-700 dark:text-slate-200">
                {display === 'hourly' ? (
                  <>
                    About <span className="font-semibold">{formatMonthly(cheapest.hourly, currency, hoursPerMonth, currencyRate)}</span> a month at {hoursPerMonth} hours
                  </>
                ) : (
                  <>
                    <span className="font-semibold">{formatHourly(cheapest.hourly, currency, currencyRate)}</span> per hour
                  </>
                )}
              </p>
            )}
          </div>

          <div className="space-y-6 p-6 md:p-8">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
              <SpecItem
                label="vCPUs"
                value={formatNumber(vcpus)}
                hint={isConstrained ? `of ${spec.vcpus} physical` : undefined}
              />
              <SpecItem label="Memory" value={spec.memoryGB === null ? '—' : `${formatNumber(spec.memoryGB)} GiB`} />
              <SpecItem label="Temp disk" value={spec.tempDiskGB ? `${formatNumber(spec.tempDiskGB)} GiB` : 'None'} />
              <SpecItem label="GPUs" value={spec.gpuCount ? formatNumber(spec.gpuCount) : '—'} />
              <SpecItem label="Max data disks" value={formatNumber(spec.maxDataDisks)} />
              <SpecItem label="Max NICs" value={formatNumber(spec.maxNetworkInterfaces)} />
              <SpecItem label="Architecture" value={spec.architecture ?? '—'} />
              <SpecItem label="Workload" value={spec.category} />
            </dl>

            {spec.specSource !== 'unknown' && (
              <div className="flex flex-wrap gap-1.5">
                <CapabilityChip label="Premium SSD" enabled={spec.premiumIO} />
                <CapabilityChip label="Accelerated networking" enabled={spec.acceleratedNetworking} />
                <CapabilityChip label="Ephemeral OS disk" enabled={spec.ephemeralOSDisk} />
                <CapabilityChip label="Encryption at host" enabled={spec.encryptionAtHost} />
                <CapabilityChip label="Trusted launch" enabled={spec.trustedLaunch} />
                <CapabilityChip label="RDMA" enabled={spec.rdma} />
                <CapabilityChip label="Confidential computing" enabled={spec.confidentialComputing} />
                <CapabilityChip label="Hibernation" enabled={spec.hibernation} />
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-x-5 gap-y-4 surface p-4 md:px-6">
          <div className="min-w-[12rem] flex-1 space-y-1.5">
            <span className={labelClass}>Pricing model</span>
            <Select
              ariaLabel="Pricing model"
              value={priceMode}
              onChange={(value) => setPriceMode(value as VmPriceMode)}
              options={VM_PRICE_MODES.map((mode) => ({ value: mode.value, label: mode.label }))}
            />
          </div>

          <div className="space-y-1.5">
            <span className={labelClass}>Operating system</span>
            <Segmented
              ariaLabel="Operating system"
              value={os}
              onChange={setOs}
              options={[
                { value: 'linux', label: 'Linux' },
                { value: 'windows', label: 'Windows' }
              ]}
            />
          </div>

          <div className="space-y-1.5">
            <span className={labelClass}>Show price</span>
            <Segmented
              ariaLabel="Price display"
              value={display}
              onChange={setDisplay}
              options={[
                { value: 'hourly', label: 'Hourly' },
                { value: 'monthly', label: 'Monthly' }
              ]}
            />
          </div>

          <div className="min-w-[9rem] space-y-1.5">
            <span className={labelClass}>Currency</span>
            <Select
              ariaLabel="Currency"
              value={currency}
              onChange={setCurrency}
              options={currencyOptions}
              searchable
              searchPlaceholder={`Filter ${currencies.length} currencies...`}
            />
          </div>

          <HoursPerMonthField
            id="vm-detail-hours"
            hoursPerMonth={hoursPerMonth}
            onChange={setHoursPerMonth}
            labelClass={labelClass}
          />
        </div>

        {ranked.length === 0 ? (
          <div className="rounded-3xl bg-amber-50 p-5 text-sm text-amber-800 dark:bg-amber-400/10 dark:text-amber-200">
            Azure lists no {os === 'windows' ? 'Windows' : 'Linux'} {getPriceModeLabel(priceMode).toLowerCase()} price
            for {spec.size}. Try another pricing model or operating system.
          </div>
        ) : (
          <div className="space-y-6">
            <section className="surface space-y-5 p-6 md:p-7">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">Where it&apos;s cheapest</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {os === 'windows' ? 'Windows' : 'Linux'}, {getPriceModeLabel(priceMode).toLowerCase()}, per{' '}
                  {display === 'hourly' ? 'hour' : `month (${hoursPerMonth} h)`}
                </p>
              </div>
              <RegionPriceChart
                ranked={ranked as RankedRegion[]}
                formatPrice={formatPrice}
                priceLabel={display === 'hourly' ? 'Per hour' : 'Per month'}
                showAll={showAllRegions}
                onToggleShowAll={() => setShowAllRegions((current) => !current)}
              />
            </section>

            {modelTableRegion && (
              <section className="surface space-y-5 p-6 md:p-7">
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">Pricing models compared</h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Every pricing option for this size in {modelTableRegion.displayName}, per {display === 'hourly' ? 'hour' : 'month'}
                  </p>
                </div>
                <PricingModelChart prices={modelTableRegion.prices} selectedMode={priceMode} formatPrice={formatPrice} />
              </section>
            )}
          </div>
        )}

        {siblings.length > 0 && (
          <div className="space-y-2">
            <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Other {spec.series} sizes
            </h2>
            <div className="flex flex-wrap gap-2">
              {siblings.map((sibling) => (
                <Link
                  key={sibling}
                  href={`/tools/vm-pricing/${sibling}/`}
                  className="press rounded-full bg-[var(--surface-bg)] px-3 py-1 font-mono text-xs text-slate-700 shadow-soft-sm hover:-translate-y-px hover:text-[#0060c8] hover:shadow-soft dark:text-slate-200 dark:hover:text-[#64b0ff]"
                >
                  {sibling.replace(/^Standard_/, '')}
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2 rounded-3xl bg-slate-900/[0.035] p-5 text-xs leading-relaxed text-slate-700 dark:bg-white/[0.04] dark:text-slate-300">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">About these prices</h2>
          <p>
            Retail list prices excluding tax, storage, networking and any Enterprise Agreement or CSP discount. A listed
            price does not guarantee quota or capacity in a region, and moving region can change latency, data residency
            and egress costs.
          </p>
          <p>
            Reserved instance and savings plan rates are the commitment price spread across the term and are sold
            without an OS licence. Azure publishes no meter for every combination, so a rate marked{' '}
            <span className="font-medium text-amber-600 dark:text-amber-400">*</span> is derived: a Windows commitment
            rate is the Linux rate plus the Windows pay-as-you-go surcharge, and a missing Dev/Test rate is the Linux
            pay-as-you-go rate, since Dev/Test only discounts the Windows licence.
          </p>
          {currency !== baseCurrency && (
            <p>
              Azure quotes each currency as the {baseCurrency} price times one exchange rate it sets monthly, so{' '}
              {currency} figures here are that same conversion.
            </p>
          )}
        </div>
      </section>
    </Layout>
  );
}

export const getStaticPaths: GetStaticPaths = async () => {
  return {
    paths: getDetailPageSkus().map((sku) => ({ params: { sku } })),
    fallback: false
  };
};

export const getStaticProps: GetStaticProps<VmSkuDetailProps> = async ({ params }) => {
  const sku = typeof params?.sku === 'string' ? params.sku : '';
  const spec = getSkuSpec(sku);

  if (!spec) {
    return { notFound: true };
  }

  const index = getPricingIndex();

  return {
    props: {
      spec,
      regionPrices: getSkuRegionPrices(sku),
      currencies: index.currencies,
      baseCurrency: index.baseCurrency,
      lastUpdated: index.lastUpdated,
      siblings: getSeriesSiblings(sku, spec.series)
    }
  };
};
