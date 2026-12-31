'use client';

import React from 'react';

export type QuadrantSlot = 0 | 1 | 2 | 3;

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

export const QUADRANT_SLOTS: readonly QuadrantSlotInfo[] = [
  { slot: 0, number: 1, param: 'top-left', label: 'Top-Left', shortLabel: 'TL' },
  { slot: 1, number: 2, param: 'top-right', label: 'Top-Right', shortLabel: 'TR' },
  { slot: 2, number: 3, param: 'bottom-left', label: 'Bottom-Left', shortLabel: 'BL' },
  { slot: 3, number: 4, param: 'bottom-right', label: 'Bottom-Right', shortLabel: 'BR' },
] as const;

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

interface LegalQuadrantSheetProps {
  slots: [React.ReactNode, React.ReactNode, React.ReactNode, React.ReactNode];
  sheetNumber?: number;
  totalSheets?: number;
}

const DIVIDER_BORDER_CLASSES: Record<QuadrantSlot, string> = {
  0: 'border-r border-b border-dashed border-neutral-400 print:border-black',
  1: 'border-b border-dashed border-neutral-400 print:border-black',
  2: 'border-r border-dashed border-neutral-400 print:border-black',
  3: '',
};

export function LegalQuadrantSheet({
  slots,
  sheetNumber,
  totalSheets,
}: LegalQuadrantSheetProps) {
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
          return (
            <div
              key={slot}
              className={`w-[4.25in] h-[7in] box-border overflow-hidden relative ${DIVIDER_BORDER_CLASSES[slot]}`}
              data-quadrant-slot={number}
            >
              {content ? (
                content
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
}

export function QuadrantSelector({
  value,
  onChange,
  title = 'Print Section:',
}: QuadrantSelectorProps) {
  return (
    <div className="flex items-center gap-2">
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
          return (
            <button
              key={slot}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onChange(slot)}
              className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                isSelected
                  ? 'bg-black text-white border-black'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
              title={`Section ${number}: ${label} (4.25" × 7")`}
            >
              {number}. {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
