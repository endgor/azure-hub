import { useEffect, useState } from 'react';
import { VM_PRICE_MODES, formatPercent, resolvePrice } from '@/lib/vmPricing/pricing';
import type { PackedVmPrices, VmOperatingSystem, VmPriceMode } from '@/types/vmPricing';

export interface RankedRegion {
  region: string;
  displayName: string;
  geography: string;
  hourly: number;
  estimated: boolean;
}

const ACCENT_BAR = 'bg-[#2a78d6] dark:bg-[#3987e5]';
const CONTEXT_BAR = 'bg-slate-300 dark:bg-slate-600';
const CHEAPEST_BAR = 'bg-emerald-500 dark:bg-emerald-400';
const WINDOWS_BAR = 'bg-[#eb6834] dark:bg-[#d95926]';

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{label}</p>
      <p className="mt-0.5 text-xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">{value}</p>
      {detail && <p className="truncate text-xs text-slate-600 dark:text-slate-300">{detail}</p>}
    </div>
  );
}

/** Every priced region placed on one price axis, so the spread reads at a glance. */
function PriceSpreadStrip({
  ranked,
  formatPrice,
  onSelect
}: {
  ranked: RankedRegion[];
  formatPrice: (v: number | null) => string;
  onSelect: (region: string) => void;
}) {
  const [hovered, setHovered] = useState<RankedRegion | null>(null);
  const min = ranked[0].hourly;
  const max = ranked[ranked.length - 1].hourly;
  const span = max - min;
  const position = (value: number) => (span === 0 ? 50 : ((value - min) / span) * 100);
  const mid = median(ranked.map((entry) => entry.hourly));

  return (
    <div className="space-y-1">
      <div className="relative mx-2 h-4" aria-hidden="true">
        <span
          className="absolute bottom-0 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold text-slate-600 tabular-nums dark:text-slate-300"
          style={{ left: `${Math.min(Math.max(position(mid), 8), 92)}%` }}
        >
          median {formatPrice(mid)}
        </span>
      </div>
      <div className="relative mx-2 h-10">
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08]" />
        <div
          className="absolute top-1/2 h-5 w-px -translate-y-1/2 bg-slate-400 dark:bg-slate-500"
          style={{ left: `${position(mid)}%` }}
          aria-hidden="true"
        />
        {ranked.map((entry) => {
          const isCheapest = entry.hourly === min;
          return (
            <button
              key={entry.region}
              type="button"
              aria-label={`${entry.displayName}: ${formatPrice(entry.hourly)}. Show in the list`}
              onClick={() => onSelect(entry.region)}
              onMouseEnter={() => setHovered(entry)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(entry)}
              onBlur={() => setHovered(null)}
              className="group absolute top-1/2 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center focus:outline-none"
              style={{ left: `${position(entry.hourly)}%` }}
            >
              <span
                className={`block h-2.5 w-2.5 rounded-full ring-2 ring-[var(--surface-bg)] transition-transform group-hover:scale-150 group-focus-visible:scale-150 ${
                  isCheapest ? CHEAPEST_BAR : 'bg-slate-400 dark:bg-slate-500'
                }`}
              />
            </button>
          );
        })}
        {hovered && (
          <div
            className={`pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-xl bg-slate-900 px-3 py-1.5 text-xs text-white shadow-soft-lg dark:bg-[#3A3A3C] ${
              position(hovered.hourly) > 75 ? '-translate-x-full' : position(hovered.hourly) < 25 ? '' : '-translate-x-1/2'
            }`}
            style={{ left: `calc(${position(hovered.hourly)}% + ${position(hovered.hourly) > 75 ? 12 : position(hovered.hourly) < 25 ? -12 : 0}px)` }}
          >
            <span className="font-semibold">{hovered.displayName}</span> · {formatPrice(hovered.hourly)}
          </div>
        )}
      </div>
      <div className="flex justify-between text-[11px] font-medium text-slate-600 tabular-nums dark:text-slate-300">
        <span>{formatPrice(min)}</span>
        <span>{formatPrice(max)}</span>
      </div>
    </div>
  );
}

export function RegionPriceChart({
  ranked,
  formatPrice,
  priceLabel,
  showAll,
  onToggleShowAll,
  limit = 15
}: {
  ranked: RankedRegion[];
  formatPrice: (value: number | null) => string;
  priceLabel: string;
  showAll: boolean;
  onToggleShowAll: () => void;
  limit?: number;
}) {
  const cheapest = ranked[0];
  const dearest = ranked[ranked.length - 1];
  const spread = cheapest.hourly > 0 ? dearest.hourly / cheapest.hourly - 1 : null;
  const cheapestCount = ranked.filter((entry) => entry.hourly === cheapest.hourly).length;
  const visible = showAll ? ranked : ranked.slice(0, limit);
  const [focused, setFocused] = useState<string | null>(null);

  const selectRegion = (region: string) => {
    const index = ranked.findIndex((entry) => entry.region === region);
    if (index >= limit && !showAll) onToggleShowAll();
    setFocused(region);
  };

  useEffect(() => {
    if (!focused) return;
    const row = document.getElementById(`region-row-${focused}`);
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const timer = window.setTimeout(() => setFocused(null), 2200);
    return () => window.clearTimeout(timer);
  }, [focused, showAll]);
  const visibleMax = visible[visible.length - 1].hourly;

  return (
    <div className="space-y-6">
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Cheapest"
          value={formatPrice(cheapest.hourly)}
          detail={cheapestCount > 1 ? `${cheapest.displayName} and ${cheapestCount - 1} more` : cheapest.displayName}
        />
        <Stat label="Median" value={formatPrice(median(ranked.map((entry) => entry.hourly)))} detail={`${ranked.length} regions priced`} />
        <Stat label="Most expensive" value={formatPrice(dearest.hourly)} detail={dearest.displayName} />
        <Stat
          label="Spread"
          value={spread === null ? '—' : `+${formatPercent(spread)}`}
          detail="most expensive vs cheapest"
        />
      </div>

      {ranked.length > 1 && <PriceSpreadStrip ranked={ranked} formatPrice={formatPrice} onSelect={selectRegion} />}

      <div>
        <div className="mb-1 grid grid-cols-[minmax(7rem,13rem)_auto] gap-x-4 px-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300 sm:grid-cols-[minmax(9rem,15rem)_1fr_6rem]">
          <span>Region</span>
          <span className="hidden sm:block">Price compared with the cheapest region</span>
          <span className="text-right">{priceLabel}</span>
        </div>
        <ol className="space-y-0.5">
          {visible.map((entry) => {
            const delta = cheapest.hourly > 0 ? entry.hourly / cheapest.hourly - 1 : 0;
            const isCheapest = entry.hourly === cheapest.hourly;
            const width = visibleMax > 0 ? Math.max((entry.hourly / visibleMax) * 100, 1.5) : 0;

            return (
              <li
                key={entry.region}
                id={`region-row-${entry.region}`}
                className={`group grid scroll-mt-24 grid-cols-[minmax(7rem,13rem)_auto] items-center gap-x-4 rounded-xl px-2 py-1.5 transition-colors duration-500 sm:grid-cols-[minmax(9rem,15rem)_1fr_6rem] ${
                  focused === entry.region
                    ? 'bg-[#0071e3]/[0.1] dark:bg-[#0A84FF]/[0.16]'
                    : 'hover:bg-slate-900/[0.035] dark:hover:bg-white/[0.04]'
                }`}
                title={`${entry.displayName} (${entry.region}) · ${entry.geography}`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                    {entry.displayName}
                  </span>
                  <span className="block truncate text-[11px] text-slate-600 dark:text-slate-300">{entry.geography}</span>
                </span>
                <span className="hidden items-center gap-3 sm:flex">
                  <span className="relative h-3 flex-1" aria-hidden="true">
                    <span
                      className={`absolute inset-y-0 left-0 rounded-r-[4px] transition-[filter] group-hover:brightness-95 ${
                        isCheapest ? CHEAPEST_BAR : CONTEXT_BAR
                      }`}
                      style={{ width: `${width}%` }}
                    />
                  </span>
                  <span className="w-16 text-right text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                    {isCheapest ? 'cheapest' : `+${formatPercent(delta)}`}
                  </span>
                </span>
                <span className="text-right text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                  {formatPrice(entry.hourly)}
                  {entry.estimated && (
                    <span className="ml-0.5 text-amber-600 dark:text-amber-400" title="Estimated rate">
                      *
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      </div>

      {ranked.length > limit && (
        <button
          type="button"
          onClick={onToggleShowAll}
          className="press rounded-full bg-[#0071e3]/[0.09] px-4 py-2 text-xs font-semibold text-[#0060c8] hover:bg-[#0071e3]/[0.15] dark:bg-[#0A84FF]/[0.16] dark:text-[#64b0ff]"
        >
          {showAll ? `Show cheapest ${limit}` : `Show all ${ranked.length} regions`}
        </button>
      )}
    </div>
  );
}

/** Linux and Windows rates for every pricing model in one region, with the saving against pay as you go. */
export function PricingModelChart({
  prices,
  selectedMode,
  formatPrice
}: {
  prices: PackedVmPrices;
  selectedMode: VmPriceMode;
  formatPrice: (value: number | null) => string;
}) {
  const rows = VM_PRICE_MODES.map((mode) => ({
    mode,
    linux: resolvePrice(prices, 'linux', mode.value),
    windows: resolvePrice(prices, 'windows', mode.value)
  })).filter((row) => row.linux || row.windows);

  const paygLinux = resolvePrice(prices, 'linux', 'payg')?.hourly ?? null;
  const paygWindows = resolvePrice(prices, 'windows', 'payg')?.hourly ?? null;
  const max = Math.max(...rows.flatMap((row) => [row.linux?.hourly ?? 0, row.windows?.hourly ?? 0]));

  const saving = (value: number | null, base: number | null) =>
    value !== null && base && value < base ? 1 - value / base : null;

  const Bar = ({ os, value, estimated, base }: { os: VmOperatingSystem; value: number | null; estimated: boolean; base: number | null }) => {
    const save = saving(value, base);
    return (
      <div className="grid grid-cols-[1fr_auto] items-center gap-3">
        <span className="relative h-2.5" aria-hidden="true">
          {value !== null && (
            <span
              className={`absolute inset-y-0 left-0 rounded-r-[4px] ${os === 'linux' ? ACCENT_BAR : WINDOWS_BAR}`}
              style={{ width: `${max > 0 ? Math.max((value / max) * 100, 1.5) : 0}%` }}
            />
          )}
        </span>
        <span className="flex w-40 items-center justify-end gap-2 text-right text-xs tabular-nums">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {formatPrice(value)}
            {estimated && (
              <span className="ml-0.5 text-amber-600 dark:text-amber-400" title="Estimated rate">
                *
              </span>
            )}
          </span>
          <span className="w-12 text-right font-semibold text-emerald-700 dark:text-emerald-400">
            {save !== null ? `−${formatPercent(save)}` : ''}
          </span>
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-700 dark:text-slate-200">
        <span className="flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-full ${ACCENT_BAR}`} /> Linux
        </span>
        <span className="flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-full ${WINDOWS_BAR}`} /> Windows
        </span>
        <span className="text-slate-600 dark:text-slate-300">
          <span className="font-semibold text-emerald-700 dark:text-emerald-400">−%</span> saving vs pay as you go
        </span>
      </div>

      <ul className="space-y-1">
        {rows.map(({ mode, linux, windows }) => (
          <li
            key={mode.value}
            className={`grid gap-x-6 gap-y-1 rounded-2xl px-3 py-2.5 sm:grid-cols-[13rem_1fr] sm:items-center ${
              mode.value === selectedMode ? 'bg-[#0071e3]/[0.06] dark:bg-[#0A84FF]/[0.1]' : ''
            }`}
          >
            <span className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-slate-100">
              {mode.label}
              {mode.value === selectedMode && (
                <span className="rounded-full bg-[#0071e3]/[0.12] px-2 py-0.5 text-[10px] font-semibold text-[#0060c8] dark:bg-[#0A84FF]/[0.2] dark:text-[#64b0ff]">
                  selected
                </span>
              )}
            </span>
            <span className="space-y-1.5">
              <Bar os="linux" value={linux?.hourly ?? null} estimated={linux?.estimated ?? false} base={paygLinux} />
              <Bar os="windows" value={windows?.hourly ?? null} estimated={windows?.estimated ?? false} base={paygWindows} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
