import { type ReactElement, useState, useMemo, useCallback } from 'react';
import { Check, Link2, X } from 'lucide-react';
import ExportMenu, { type ExportOption } from '@/components/shared/ExportMenu';
import { toolbarButtonClass } from './toolbarStyles';
import ColorPicker from './ColorPicker';
import AzureImportModal from './AzureImportModal';
import type { ShareStatus } from '@/hooks/subnet/useSubnetShare';

export interface SubnetToolbarProps {
  // Color mode
  isColorModeActive: boolean;
  selectedColorId: string;
  onToggleColorMode: () => void;
  onSelectColor: (colorId: string) => void;

  // Azure settings
  isAzureMenuOpen: boolean;
  useAzureReservations: boolean;
  azureMenuRef: React.RefObject<HTMLDivElement | null>;
  onToggleAzureMenu: () => void;
  onToggleReservations: (checked: boolean) => void;
  onCloseAzureMenu: () => void;

  // Export
  renderRows: any[];
  baseNetwork: number;
  basePrefix: number;
  rowColors: Record<string, string>;
  rowComments: Record<string, string>;

  // Share
  shareStatus: ShareStatus;
  isGeneratingShare: boolean;
  onShare: () => void;
}

/**
 * Toolbar for subnet calculator with color picker, Azure settings, export, and share buttons.
 */
export default function SubnetToolbar({
  isColorModeActive,
  selectedColorId,
  onToggleColorMode,
  onSelectColor,
  isAzureMenuOpen,
  useAzureReservations,
  azureMenuRef,
  onToggleAzureMenu,
  onToggleReservations,
  onCloseAzureMenu,
  renderRows,
  baseNetwork,
  basePrefix,
  rowColors,
  rowComments,
  shareStatus,
  isGeneratingShare,
  onShare
}: SubnetToolbarProps): ReactElement {
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = useCallback(async (format: 'csv' | 'xlsx' | 'md') => {
    if (renderRows.length === 0 || isExporting) return;
    onToggleColorMode();
    setIsExporting(true);
    try {
      const [{ prepareSubnetExportData, generateSubnetExportFilename }, { exportToCSV, exportToExcel, exportToMarkdown }] = await Promise.all([
        import('@/lib/subnetExportUtils'),
        import('@/lib/exportUtils')
      ]);
      const exportData = prepareSubnetExportData(renderRows, useAzureReservations, rowComments);
      if (exportData.length === 0) return;
      const filename = generateSubnetExportFilename(baseNetwork, basePrefix, useAzureReservations, format);
      const rowFills = renderRows.map((row: any) => rowColors[row.id] ?? null);
      if (format === 'csv') {
        await exportToCSV(exportData, filename);
      } else if (format === 'xlsx') {
        await exportToExcel(exportData, filename, 'Subnet Plan', { rowFills });
      } else {
        exportToMarkdown(exportData, filename);
      }
    } catch {
      // Export failed silently
    } finally {
      setIsExporting(false);
    }
  }, [renderRows, isExporting, useAzureReservations, rowComments, rowColors, baseNetwork, basePrefix, onToggleColorMode]);

  const exportOptions: ExportOption[] = useMemo(() => [
    { label: 'Comma separated', format: 'csv', extension: '.csv', onClick: () => handleExport('csv') },
    { label: 'Excel spreadsheet', format: 'xlsx', extension: '.xlsx', onClick: () => handleExport('xlsx') },
    { label: 'Markdown table', format: 'md', extension: '.md', onClick: () => handleExport('md') },
  ], [handleExport]);

  return (
    <div data-tour="subnet-toolbar" className="flex flex-wrap items-center gap-0.5 rounded-full border border-slate-900/[0.08] bg-[var(--surface-bg)] p-1 shadow-soft-sm dark:border-white/[0.1]">
      {/* Color Picker */}
      <div className="flex items-center gap-1">
        <ColorPicker
          isColorModeActive={isColorModeActive}
          selectedColorId={selectedColorId}
          onToggleColorMode={onToggleColorMode}
          onSelectColor={onSelectColor}
        />
      </div>

      {/* Azure Settings and Export */}
      <div className="flex items-center gap-1">
        <AzureImportModal
          isAzureMenuOpen={isAzureMenuOpen}
          useAzureReservations={useAzureReservations}
          azureMenuRef={azureMenuRef}
          onToggleMenu={onToggleAzureMenu}
          onToggleReservations={onToggleReservations}
          onCloseMenu={onCloseAzureMenu}
        />

        <ExportMenu
          options={exportOptions}
          itemCount={renderRows.length}
          isExporting={isExporting}
          iconOnly
        />
      </div>

      {/* Share Button */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onShare}
          className={
            shareStatus === 'copied'
              ? 'press flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/[0.12] text-emerald-600 dark:text-emerald-400'
              : shareStatus === 'error'
                ? 'press flex h-9 w-9 items-center justify-center rounded-full bg-rose-500/[0.1] text-rose-600 dark:text-rose-400'
                : toolbarButtonClass()
          }
          disabled={isGeneratingShare}
          title="Copy shareable link"
          aria-label={
            shareStatus === 'copied'
              ? 'Link copied'
              : shareStatus === 'error'
                ? 'Copy failed'
                : 'Copy shareable link'
          }
        >
          {shareStatus === 'copied' ? (
            <Check aria-hidden="true" strokeWidth={2.2} className="h-4 w-4" />
          ) : shareStatus === 'error' ? (
            <X aria-hidden="true" strokeWidth={2.2} className="h-4 w-4" />
          ) : (
            <Link2 aria-hidden="true" strokeWidth={2} className="h-4 w-4" />
          )}
        </button>
        {shareStatus === 'copied' && (
          <span className="pr-3 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            Link copied
          </span>
        )}
        {shareStatus === 'error' && (
          <span className="pr-3 text-xs font-semibold text-rose-600 dark:text-rose-400">
            Copy failed
          </span>
        )}
      </div>
    </div>
  );
}
