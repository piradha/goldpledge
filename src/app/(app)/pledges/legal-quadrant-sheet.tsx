'use client';

import React from 'react';

export type QuadrantSlot = 0 | 1 | 2 | 3;

export type LegalPaperMode = 'quarter' | 'full';

export interface QuadrantSlotInfo {
  slot: QuadrantSlot;
  number: 1 | 2 | 3 | 4;
  param: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  label: string;
  shortLabel: string;
}

export const LEGAL_PAPER_SIZE = {
  width: '8.5in',
  height: '14in',
  sectionWidth: '4.25in',
  sectionHeight: '7in',
} as const;

export const LEGAL_SHEET_STORAGE_KEY = 'goldpledge_legal_sheet_used_slots';
export const LEGAL_PAPER_MODE_STORAGE_KEY = 'goldpledge_legal_paper_mode';

export function parseLegalPaperMode(value?: string | null): LegalPaperMode | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'quarter' || normalized === '1/4' || normalized === 'precut' || normalized === 'pre-cut') {
    return 'quarter';
  }
  if (normalized === 'full' || normalized === 'legal' || normalized === '4up' || normalized === '4-up') {
    return 'full';
  }
  return null;
}

export function loadLegalPaperMode(): LegalPaperMode {
  if (typeof window === 'undefined') return 'quarter';
  try {
    const raw = window.localStorage.getItem(LEGAL_PAPER_MODE_STORAGE_KEY);
    return parseLegalPaperMode(raw) ?? 'quarter';
  } catch {
    return 'quarter';
  }
}

export function saveLegalPaperMode(mode: LegalPaperMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LEGAL_PAPER_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export const QUADRANT_SLOTS: readonly QuadrantSlotInfo[] = [
  { slot: 0, number: 1, param: 'top-left', label: 'Top-Left', shortLabel: 'TL' },
  { slot: 1, number: 2, param: 'top-right', label: 'Top-Right', shortLabel: 'TR' },
  { slot: 2, number: 3, param: 'bottom-left', label: 'Bottom-Left', shortLabel: 'BL' },
  { slot: 3, number: 4, param: 'bottom-right', label: 'Bottom-Right', shortLabel: 'BR' },
] as const;

function normalizeQuadrantSlots(raw: unknown): QuadrantSlot[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<QuadrantSlot>();
  for (const item of raw) {
    if (item === 0 || item === 1 || item === 2 || item === 3) {
      valid.add(item);
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
}

export function loadUsedQuadrantSlots(): QuadrantSlot[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LEGAL_SHEET_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const normalized = normalizeQuadrantSlots(parsed);
    return normalized.length >= 4 ? [] : normalized;
  } catch {
    return [];
  }
}

export function saveUsedQuadrantSlots(slots: QuadrantSlot[]): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = normalizeQuadrantSlots(slots);
    if (normalized.length === 0 || normalized.length >= 4) {
      window.localStorage.removeItem(LEGAL_SHEET_STORAGE_KEY);
    } else {
      window.localStorage.setItem(LEGAL_SHEET_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function clearUsedQuadrantSlots(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEGAL_SHEET_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getNextAvailableQuadrantSlot(
  usedSlots: QuadrantSlot[],
  fromSlot: QuadrantSlot = 0
): QuadrantSlot {
  const usedSet = new Set<QuadrantSlot>(usedSlots);
  for (let offset = 0; offset < 4; offset++) {
    const candidate = ((fromSlot + offset) % 4) as QuadrantSlot;
    if (!usedSet.has(candidate)) {
      return candidate;
    }
  }
  return 0;
}

export function markQuadrantSlotsUsed(
  currentUsed: QuadrantSlot[],
  newlyPrinted: QuadrantSlot[]
): QuadrantSlot[] {
  const next = new Set<QuadrantSlot>(currentUsed);
  for (const slot of newlyPrinted) {
    next.add(slot);
  }
  if (next.size >= 4) {
    return [];
  }
  return Array.from(next).sort((a, b) => a - b);
}

export function getLastSheetUsedSlots(
  itemCount: number,
  startSlot: QuadrantSlot
): QuadrantSlot[] {
  if (itemCount <= 0) return [];
  const totalPositions = startSlot + itemCount;
  const remainder = totalPositions % 4;
  if (remainder === 0) return [];
  const slots: QuadrantSlot[] = [];
  for (let i = 0; i < remainder; i++) {
    slots.push(i as QuadrantSlot);
  }
  return slots;
}

export function parseQuadrantSlot(value?: string | null): QuadrantSlot {
  if (!value) return 0;
  const normalized = value.trim().toLowerCase();
  switch (normalized) {
    case '1':
    case 'top-left':
    case 'tl':
      return 0;
    case '2':
    case 'top-right':
    case 'tr':
      return 1;
    case '3':
    case 'bottom-left':
    case 'bl':
      return 2;
    case '4':
    case 'bottom-right':
    case 'br':
      return 3;
    default:
      return 0;
  }
}

export function chunkIntoLegalSheets<T>(
  items: T[],
  startSlot: QuadrantSlot = 0
): Array<[T | null, T | null, T | null, T | null]> {
  const padded: Array<T | null> = [
    ...Array.from({ length: startSlot }, () => null),
    ...items,
  ];
  const sheets: Array<[T | null, T | null, T | null, T | null]> = [];
  for (let i = 0; i < padded.length; i += 4) {
    sheets.push([
      padded[i] ?? null,
      padded[i + 1] ?? null,
      padded[i + 2] ?? null,
      padded[i + 3] ?? null,
    ]);
  }
  if (sheets.length === 0) {
    sheets.push([null, null, null, null]);
  }
  return sheets;
}

export function LegalPrintStyles() {
  return (
    <style>{`
      @page {
        size: 8.5in 14in;
        margin: 0;
      }
      @media print {
        html, body {
          width: 8.5in !important;
          height: auto !important;
          min-height: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
          background-image: none !important;
          color: #000000 !important;
          overflow: visible !important;
          -webkit-font-smoothing: auto !important;
          -moz-osx-font-smoothing: auto !important;
          text-rendering: geometricPrecision !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        [data-radix-toast-viewport],
        [role="region"][aria-label*="Notifications"] {
          display: none !important;
        }
        .legal-print-wrapper {
          background: #ffffff !important;
          padding: 0 !important;
          margin: 0 !important;
          min-height: 0 !important;
          gap: 0 !important;
        }
        .legal-sheet-page {
          width: 8.5in !important;
          height: 14in !important;
          max-width: 8.5in !important;
          max-height: 14in !important;
          margin: 0 !important;
          border: none !important;
          box-shadow: none !important;
          overflow: hidden !important;
          break-inside: avoid !important;
          break-after: page !important;
          page-break-after: always !important;
        }
        .legal-sheet-page:last-child {
          break-after: auto !important;
          page-break-after: auto !important;
        }
      }
    `}</style>
  );
}

export function QuarterLegalPrintStyles() {
  return (
    <style>{`
      @page {
        size: 4.25in 7in;
        margin: 0;
      }
      @media print {
        html, body {
          width: 4.25in !important;
          height: auto !important;
          min-height: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
          background-image: none !important;
          color: #000000 !important;
          overflow: visible !important;
          -webkit-font-smoothing: auto !important;
          -moz-osx-font-smoothing: auto !important;
          text-rendering: geometricPrecision !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        [data-radix-toast-viewport],
        [role="region"][aria-label*="Notifications"] {
          display: none !important;
        }
        .quarter-legal-print-wrapper {
          background: #ffffff !important;
          padding: 0 !important;
          margin: 0 !important;
          min-height: 0 !important;
          gap: 0 !important;
        }
        .quarter-legal-sheet-page {
          width: 4.25in !important;
          height: 7in !important;
          max-width: 4.25in !important;
          max-height: 7in !important;
          margin: 0 !important;
          border: none !important;
          box-shadow: none !important;
          overflow: hidden !important;
          break-inside: avoid !important;
          break-after: page !important;
          page-break-after: always !important;
        }
        .quarter-legal-sheet-page:last-child {
          break-after: auto !important;
          page-break-after: auto !important;
        }
      }
    `}</style>
  );
}

interface QuarterLegalSheetProps {
  children: React.ReactNode;
  sheetNumber?: number;
  totalSheets?: number;
}

export function QuarterLegalSheet({
  children,
  sheetNumber,
  totalSheets,
}: QuarterLegalSheetProps) {
  return (
    <div className="flex flex-col items-center gap-1.5 print:block">
      {sheetNumber !== undefined && totalSheets !== undefined && totalSheets > 1 && (
        <div className="w-[4.25in] text-xs font-medium text-neutral-600 print:hidden">
          Pre-cut sheet {sheetNumber} of {totalSheets} — 4.25&quot; × 7&quot;
        </div>
      )}
      <div
        className="quarter-legal-sheet-page w-[4.25in] h-[7in] max-w-[4.25in] max-h-[7in] bg-white text-black box-border overflow-hidden border border-neutral-300 shadow-md print:border-0 print:shadow-none"
        data-quarter-legal-sheet={sheetNumber ?? 1}
      >
        {children}
      </div>
    </div>
  );
}

interface PaperModeSelectorProps {
  value: LegalPaperMode;
  onChange: (mode: LegalPaperMode) => void;
}

export function PaperModeSelector({ value, onChange }: PaperModeSelectorProps) {
  return (
    <div
      className="inline-flex items-center gap-1 p-1 rounded border border-neutral-300 bg-neutral-50"
      role="radiogroup"
      aria-label="Paper size mode"
    >
      <button
        type="button"
        role="radio"
        aria-checked={value === 'quarter'}
        onClick={() => onChange('quarter')}
        className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
          value === 'quarter'
            ? 'bg-black text-white border-black'
            : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
        }`}
        title='Print directly on a pre-cut 1/4 Legal sheet (4.25" × 7")'
      >
        Pre-cut 1/4 Legal (4.25&quot; × 7&quot;)
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={value === 'full'}
        onClick={() => onChange('full')}
        className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
          value === 'full'
            ? 'bg-black text-white border-black'
            : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
        }`}
        title='Print on a full Legal sheet (8.5" × 14") with 4 selectable sections'
      >
        Full Legal (8.5&quot; × 14&quot;)
      </button>
    </div>
  );
}

interface LegalQuadrantSheetProps {
  slots: [React.ReactNode, React.ReactNode, React.ReactNode, React.ReactNode];
  sheetNumber?: number;
  totalSheets?: number;
  usedSlots?: QuadrantSlot[];
  showCutLines?: boolean;
}

const DIVIDER_BORDER_CLASSES: Record<QuadrantSlot, string> = {
  0: 'border-r border-b border-dashed border-neutral-400 print:border-black',
  1: 'border-b border-dashed border-neutral-400 print:border-black',
  2: 'border-r border-dashed border-neutral-400 print:border-black',
  3: '',
};

const DIVIDER_BORDER_SCREEN_ONLY_CLASSES: Record<QuadrantSlot, string> = {
  0: 'border-r border-b border-dashed border-neutral-300 print:border-transparent',
  1: 'border-b border-dashed border-neutral-300 print:border-transparent',
  2: 'border-r border-dashed border-neutral-300 print:border-transparent',
  3: '',
};

export function LegalQuadrantSheet({
  slots,
  sheetNumber,
  totalSheets,
  usedSlots = [],
  showCutLines = true,
}: LegalQuadrantSheetProps) {
  const usedSet = new Set<QuadrantSlot>(usedSlots);
  const borderClasses = showCutLines ? DIVIDER_BORDER_CLASSES : DIVIDER_BORDER_SCREEN_ONLY_CLASSES;

  return (
    <div className="flex flex-col items-center gap-1.5 print:block">
      {sheetNumber !== undefined && totalSheets !== undefined && totalSheets > 1 && (
        <div className="w-[8.5in] text-xs font-medium text-neutral-600 print:hidden">
          Sheet {sheetNumber} of {totalSheets} — Legal (8.5&quot; × 14&quot;)
        </div>
      )}
      <div
        className="legal-sheet-page w-[8.5in] h-[14in] max-w-[8.5in] max-h-[14in] grid grid-cols-[4.25in_4.25in] grid-rows-[7in_7in] bg-white text-black box-border overflow-hidden border border-neutral-300 shadow-md print:border-0 print:shadow-none"
        data-legal-sheet={sheetNumber ?? 1}
      >
        {QUADRANT_SLOTS.map(({ slot, number, label }) => {
          const content = slots[slot];
          const isUsed = usedSet.has(slot);
          return (
            <div
              key={slot}
              className={`w-[4.25in] h-[7in] box-border overflow-hidden relative ${borderClasses[slot]}`}
              data-quadrant-slot={number}
            >
              {content ? (
                content
              ) : isUsed ? (
                <div className="w-full h-full flex items-center justify-center p-6 text-center select-none bg-amber-50/60 print:hidden">
                  <div className="rounded border border-dashed border-amber-400 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                    <div className="font-semibold">
                      Section {number} — {label}
                    </div>
                    <div className="mt-0.5">Already printed on this sheet</div>
                  </div>
                </div>
              ) : (
                <div className="w-full h-full flex items-center justify-center p-6 text-center select-none print:hidden">
                  <div className="rounded border border-dashed border-neutral-300 px-4 py-3 text-xs text-neutral-400">
                    <div className="font-semibold text-neutral-500">
                      Section {number} — {label}
                    </div>
                    <div className="mt-0.5">Empty (4.25&quot; × 7&quot;)</div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface QuadrantSelectorProps {
  value: QuadrantSlot;
  onChange: (slot: QuadrantSlot) => void;
  title?: string;
  usedSlots?: QuadrantSlot[];
  onResetSheet?: () => void;
}

export function QuadrantSelector({
  value,
  onChange,
  title = 'Print Section:',
  usedSlots = [],
  onResetSheet,
}: QuadrantSelectorProps) {
  const usedSet = new Set<QuadrantSlot>(usedSlots);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-neutral-700 whitespace-nowrap">
        {title}
      </span>
      <div
        className="grid grid-cols-2 gap-1 p-1 rounded border border-neutral-300 bg-neutral-50"
        role="radiogroup"
        aria-label="Legal sheet section"
      >
        {QUADRANT_SLOTS.map(({ slot, number, label }) => {
          const isSelected = value === slot;
          const isUsed = usedSet.has(slot);
          return (
            <button
              key={slot}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onChange(slot)}
              className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap flex items-center justify-between gap-1 ${
                isSelected
                  ? 'bg-black text-white border-black'
                  : isUsed
                  ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
              title={`Section ${number}: ${label} (4.25" × 7")${isUsed ? ' — already printed on this sheet' : ''}`}
            >
              <span>
                {number}. {label}
              </span>
              {isUsed && (
                <span
                  className={`text-[10px] leading-none ${
                    isSelected ? 'text-amber-300' : 'text-amber-700'
                  }`}
                  aria-label="already used"
                >
                  ✓
                </span>
              )}
            </button>
          );
        })}
      </div>
      {onResetSheet && usedSlots.length > 0 && (
        <button
          type="button"
          onClick={onResetSheet}
          className="px-2 py-1 text-[11px] font-medium rounded border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100 transition-colors whitespace-nowrap"
          title="Start a fresh Legal sheet at Section 1 (Top-Left)"
        >
          New Sheet
        </button>
      )}
    </div>
  );
}
