import { Fragment, useState, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type { AzureIpAddress } from '@/types/azure';
import { getServiceTagPath } from '@/lib/serviceTagUrl';
import ScrollFade from '@/components/shared/ScrollFade';
import { cellChip, cellChipAccent, cellMuted, tableBody, tableCell, tableClass, tableHeadCell, tableHeadRow, tableRow } from './shared/tableStyles';
import { prepareDataForExport, exportToCSV, exportToExcel, exportToMarkdown, generateFilename } from '@/lib/exportUtils';
import { CLOUD_LABELS } from '@/lib/cloudConstants';
import ExportMenu, { type ExportOption } from '@/components/shared/ExportMenu';
import { copyToClipboard } from '@/lib/clipboard';

// d3-geo + topojson are only needed once a result carries a known region,
// so keep them out of the ip-lookup entry bundle.
const RegionMap = dynamic(() => import('@/components/RegionMap'), { ssr: false });

interface IpLookupResultsProps {
  results: AzureIpAddress[];
  query: string;
}

function findPrimaryResult(results: AzureIpAddress[]): { primary: AzureIpAddress | null; additional: AzureIpAddress[] } {
  if (results.length === 0) {
    return { primary: null, additional: [] };
  }

  // Score each result: prefer results with a region and a more specific (longer prefix) CIDR
  const scored = results.map((r, idx) => {
    let score = 0;
    // Has a region — more specific
    if (r.region && r.region !== '') score += 100;
    // Has a system service name — more specific
    if (r.systemService && r.systemService !== '') score += 50;
    // Longer prefix = more specific network
    const prefixMatch = r.ipAddressPrefix.match(/\/(\d+)$/);
    if (prefixMatch) score += parseInt(prefixMatch[1], 10);
    return { result: r, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const primary = scored[0].result;
  const additional = scored.slice(1).map(s => s.result);

  return { primary, additional };
}

export default function IpLookupResults({ results, query }: IpLookupResultsProps) {
  const [copied, setCopied] = useState(false);

  const { primary, additional } = findPrimaryResult(results);

  const handleExport = useCallback(async (format: 'csv' | 'xlsx' | 'md') => {
    const data = prepareDataForExport(results);
    const filename = generateFilename(query, format);
    if (format === 'csv') await exportToCSV(data, filename);
    else if (format === 'xlsx') await exportToExcel(data, filename);
    else exportToMarkdown(data, filename);
  }, [results, query]);

  const exportOptions = useMemo<ExportOption[]>(() => [
    { label: 'Comma separated', format: 'csv', extension: '.csv', onClick: () => handleExport('csv') },
    { label: 'Excel spreadsheet', format: 'xlsx', extension: '.xlsx', onClick: () => handleExport('xlsx') },
    { label: 'Markdown table', format: 'md', extension: '.md', onClick: () => handleExport('md') }
  ], [handleExport]);

  const handleCopy = useCallback(async () => {
    const lines = results.map(r =>
      `${r.serviceTagId}\t${r.ipAddressPrefix}\t${r.region || '-'}\t${r.systemService || '-'}\t${r.networkFeatures || '-'}\t${(r.cloud && CLOUD_LABELS[r.cloud]) || r.cloud || '-'}`
    );
    const header = 'Service Tag\tIP Range\tRegion\tSystem Service\tNetwork Features\tCloud';
    try {
      await copyToClipboard([header, ...lines].join('\n'));
    } catch {
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [results]);

  if (!primary) return null;

  return (
    <div className="space-y-6">
      {/* Primary Result Card */}
      <div className="surface p-6 md:p-7">
        {/* Header row */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
              Primary Result
            </span>
            {additional.length > 0 && (
              <span className="text-xs text-slate-400 dark:text-slate-500">
                +{additional.length} more below
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <ExportMenu options={exportOptions} itemCount={results.length} />
            {/* Copy button */}
            <button
              type="button"
              onClick={handleCopy}
              className="press flex h-9 w-9 items-center justify-center rounded-full surface-well text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
              aria-label={copied ? 'Copied!' : 'Copy results'}
            >
              {copied ? (
                <svg className="h-4 w-4 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              ) : (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                </svg>
              )}
            </button>
          </div>
        </div>

        {/* IP Address */}
        <h2 className="mb-5 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100">
          {primary.resolvedIp || query}
        </h2>

        {/* Metadata grid */}
        <div className="grid grid-cols-1 gap-x-8 gap-y-4 min-[400px]:grid-cols-2 sm:grid-cols-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">CIDR Range</p>
            <p className="mt-0.5 font-mono text-sm font-medium text-slate-800 dark:text-slate-200">{primary.ipAddressPrefix}</p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">Service Tag</p>
            <p className="mt-0.5 flex items-baseline gap-1.5 text-sm font-medium">
              <span className="h-2 w-2 shrink-0 -translate-y-px rounded-full bg-sky-500" />
              <Link href={getServiceTagPath(primary.serviceTagId)} className="min-w-0 break-words text-sky-600 hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300">
                {/* Let long tags wrap after a dot rather than mid-word */}
                {primary.serviceTagId.split('.').map((part, i) => (
                  <Fragment key={i}>
                    {i > 0 && <>.<wbr /></>}
                    {part}
                  </Fragment>
                ))}
              </Link>
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">Region</p>
            <p className="mt-0.5 text-sm font-medium text-slate-800 dark:text-slate-200">{primary.region || '-'}</p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">Cloud</p>
            <p className="mt-0.5 text-sm font-medium text-slate-800 dark:text-slate-200">{(primary.cloud && CLOUD_LABELS[primary.cloud]) || primary.cloud || '-'}</p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">Network Features</p>
            <p className="mt-0.5 text-sm font-medium text-slate-800 dark:text-slate-200">{primary.networkFeatures || '-'}</p>
          </div>
        </div>

        {/* Region map */}
        {primary.region && <RegionMap region={primary.region} />}

        {/* DNS resolution info */}
        {primary.resolvedFrom && primary.resolvedIp && (
          <p className="mt-4 text-xs text-slate-400 dark:text-slate-500">
            Resolved from <span className="font-mono">{primary.resolvedFrom}</span> → <span className="font-mono">{primary.resolvedIp}</span>
          </p>
        )}
      </div>

      {/* Additional Matches */}
      {additional.length > 0 && (
        <div>
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {additional.length} Additional {additional.length === 1 ? 'Match' : 'Matches'}
          </h3>
          <ScrollFade surface>
            <table className={`w-full text-left ${tableClass}`}>
              <thead>
                <tr className={tableHeadRow}>
                  <th className={tableHeadCell}>Service Tag</th>
                  <th className={tableHeadCell}>IP Range</th>
                  <th className={tableHeadCell}>Region</th>
                  <th className={tableHeadCell}>Features</th>
                </tr>
              </thead>
              <tbody className={tableBody}>
                {additional.map((r, i) => (
                  <tr key={`${r.serviceTagId}-${r.ipAddressPrefix}-${i}`} className={tableRow}>
                    <td className={tableCell}>
                      <Link href={getServiceTagPath(r.serviceTagId)} className="text-sm font-medium text-sky-600 hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300">
                        {r.serviceTagId}
                      </Link>
                    </td>
                    <td className={tableCell}>
                      <code className={`break-all ${cellChipAccent}`}>{r.ipAddressPrefix}</code>
                    </td>
                    <td className={`${tableCell} ${cellMuted}`}>{r.region || '-'}</td>
                    <td className={tableCell}>
                      {r.networkFeatures ? (
                        <div className="flex flex-wrap gap-1">
                          {r.networkFeatures.split(',').map((feature) => (
                            <span key={feature} className={cellChip}>
                              {feature.trim()}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className={cellMuted}>-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollFade>
        </div>
      )}
    </div>
  );
}
