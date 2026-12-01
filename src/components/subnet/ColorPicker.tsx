import { type ReactElement, useEffect } from 'react';
import { Highlighter } from 'lucide-react';
import { toolbarButtonClass, toolbarPanelClass } from './toolbarStyles';

// Excel "Office" theme fill tints (Lighter 80% / Lighter 60%) so exported
// sheets look native and text stays readable on top.
const COLOR_SWATCHES = [
  { id: 'blue', label: 'Blue', hex: '#DDEBF7' },
  { id: 'orange', label: 'Orange', hex: '#FCE4D6' },
  { id: 'gray', label: 'Gray', hex: '#EDEDED' },
  { id: 'gold', label: 'Gold', hex: '#FFF2CC' },
  { id: 'green', label: 'Green', hex: '#E2EFDA' },
  { id: 'purple', label: 'Purple', hex: '#E4DFEC' },
  { id: 'rose', label: 'Rose', hex: '#F8D7E3' },
  { id: 'blue-mid', label: 'Blue (darker)', hex: '#BDD7EE' },
  { id: 'orange-mid', label: 'Orange (darker)', hex: '#F8CBAD' },
  { id: 'gray-mid', label: 'Gray (darker)', hex: '#DBDBDB' },
  { id: 'gold-mid', label: 'Gold (darker)', hex: '#FFE699' },
  { id: 'green-mid', label: 'Green (darker)', hex: '#C6E0B4' },
  { id: 'purple-mid', label: 'Purple (darker)', hex: '#CCC0DA' },
  { id: 'rose-mid', label: 'Rose (darker)', hex: '#F4B6CC' }
] as const;

const CLEAR_COLOR_ID = 'clear';

export interface ColorPickerProps {
  isColorModeActive: boolean;
  selectedColorId: string;
  onToggleColorMode: () => void;
  onSelectColor: (colorId: string) => void;
}

/**
 * Color picker dropdown for subnet row highlighting.
 * Displays color swatches and a clear option.
 */
export default function ColorPicker({
  isColorModeActive,
  selectedColorId,
  onToggleColorMode,
  onSelectColor
}: ColorPickerProps): ReactElement {
  // Right-click anywhere exits color mode without a trip back to the toolbar.
  useEffect(() => {
    if (!isColorModeActive) return;
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      onToggleColorMode();
    };
    document.addEventListener('contextmenu', handleContextMenu);
    return () => document.removeEventListener('contextmenu', handleContextMenu);
  }, [isColorModeActive, onToggleColorMode]);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggleColorMode}
        className={toolbarButtonClass(isColorModeActive)}
        title="Highlight rows"
        aria-pressed={isColorModeActive}
        aria-label={isColorModeActive ? 'Color mode enabled' : 'Toggle color mode'}
      >
        <Highlighter aria-hidden="true" strokeWidth={1.9} className="h-[18px] w-[18px]" />
      </button>

      {isColorModeActive && (
        <div className={toolbarPanelClass}>
          <div className="grid grid-flow-col grid-rows-2 gap-1.5">
            {COLOR_SWATCHES.map((option) => {
              const isSelected = selectedColorId === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onSelectColor(option.id)}
                  className={`h-5 w-5 rounded-full border-2 transition focus:outline-none focus:ring-2 focus:ring-sky-200 ${
                    isSelected ? 'border-sky-500' : 'border-transparent hover:border-slate-300'
                  }`}
                  style={{ backgroundColor: option.hex }}
                  aria-label={`Select ${option.label} highlight`}
                />
              );
            })}
          </div>
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => onSelectColor(CLEAR_COLOR_ID)}
              className={`h-5 w-5 rounded-full border-2 transition focus:outline-none focus:ring-2 focus:ring-sky-200 ${
                selectedColorId === CLEAR_COLOR_ID
                  ? 'border-sky-500'
                  : 'border-slate-300 hover:border-slate-400'
              }`}
              style={{ backgroundColor: '#ffffff' }}
              aria-label="Clear highlight"
            />
          </div>
          <span className="whitespace-nowrap text-xs font-medium text-slate-600 dark:text-slate-300">
            Click a row to paint
          </span>
        </div>
      )}
    </div>
  );
}

export { COLOR_SWATCHES, CLEAR_COLOR_ID };
