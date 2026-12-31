'use client';

import React, { Suspense, useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useDoc, useCollection, useFirebase, useMemoFirebase } from '@/firebase';
import { doc, query, collection, where } from 'firebase/firestore';
import { Customer, Pledge, Shop, Payment, Scheme } from '@/lib/types';
import { Skeleton } from '@/components/ui/skeleton';
import { PaymentReceipt } from '@/app/(app)/pledges/payment-receipt';
import {
    LegalPaperMode,
    LegalPrintStyles,
    LegalQuadrantSheet,
    PaperModeSelector,
    QuadrantSelector,
    QuadrantSlot,
    QUADRANT_SLOTS,
    QuarterLegalPrintStyles,
    QuarterLegalSheet,
    clearUsedQuadrantSlots,
    getNextAvailableQuadrantSlot,
    loadLegalPaperMode,
    loadUsedQuadrantSlots,
    markQuadrantSlotsUsed,
    parseLegalPaperMode,
    parseQuadrantSlot,
    saveLegalPaperMode,
    saveUsedQuadrantSlots,
} from '@/app/(app)/pledges/legal-quadrant-sheet';

function PrintPageSkeleton() {
    return (
        <div className="max-w-4xl mx-auto p-8">
            <Skeleton className="h-screen w-full" />
        </div>
    );
}

function PrintPaymentContent() {
    const params = useParams();
    const searchParams = useSearchParams();
    const { firestore, user } = useFirebase();
    const paymentId = params.paymentId as string;

    const slotParam = searchParams.get('slot');
    const modeParam = searchParams.get('mode');
    const [paperMode, setPaperMode] = useState<LegalPaperMode>(() => {
        const parsedMode = parseLegalPaperMode(modeParam);
        if (parsedMode) return parsedMode;
        if (slotParam) return 'full';
        return 'quarter';
    });
    const [selectedSlot, setSelectedSlot] = useState<QuadrantSlot>(() =>
        parseQuadrantSlot(slotParam)
    );
    const [usedSlots, setUsedSlots] = useState<QuadrantSlot[]>([]);
    const [isDuplicateCopy, setIsDuplicateCopy] = useState(false);
    const [showCutLines, setShowCutLines] = useState(true);
    const [sheetNotice, setSheetNotice] = useState<string | null>(null);

    const lastPrintedSlotRef = useRef<QuadrantSlot | null>(null);
    const pendingPrintRef = useRef(false);
    const paperModeRef = useRef<LegalPaperMode>(paperMode);
    const selectedSlotRef = useRef<QuadrantSlot>(selectedSlot);
    const usedSlotsRef = useRef<QuadrantSlot[]>(usedSlots);
    const isDuplicateRef = useRef<boolean>(isDuplicateCopy);

    paperModeRef.current = paperMode;
    selectedSlotRef.current = selectedSlot;
    usedSlotsRef.current = usedSlots;
    isDuplicateRef.current = isDuplicateCopy;

    useEffect(() => {
        const parsedMode = parseLegalPaperMode(modeParam);
        if (parsedMode) {
            setPaperMode(parsedMode);
        } else if (slotParam) {
            setPaperMode('full');
        } else {
            setPaperMode(loadLegalPaperMode());
        }

        const stored = loadUsedQuadrantSlots();
        setUsedSlots(stored);
        if (slotParam) {
            setSelectedSlot(parseQuadrantSlot(slotParam));
        } else if (stored.length > 0) {
            setSelectedSlot(getNextAvailableQuadrantSlot(stored));
        }
    }, [slotParam, modeParam]);

    useEffect(() => {
        const handleAfterPrint = () => {
            if (paperModeRef.current !== 'full') {
                setSheetNotice(
                    isDuplicateRef.current
                        ? 'Duplicate copy sent to printer for pre-cut 1/4 Legal sheet (4.25" × 7").'
                        : 'Receipt sent to printer for pre-cut 1/4 Legal sheet (4.25" × 7").'
                );
                return;
            }

            const printedSlot = selectedSlotRef.current;
            const currentUsed = usedSlotsRef.current;
            const nextUsed = markQuadrantSlotsUsed(currentUsed, [printedSlot]);
            setUsedSlots(nextUsed);
            saveUsedQuadrantSlots(nextUsed);
            lastPrintedSlotRef.current = printedSlot;

            const printedInfo = QUADRANT_SLOTS[printedSlot];
            const copyText = isDuplicateRef.current ? 'Duplicate copy' : 'Receipt';

            if (nextUsed.length === 0) {
                setSheetNotice(
                    `${copyText} printed in Section ${printedInfo.number} (${printedInfo.label}). All 4 sections used — load a fresh Legal sheet for the next print (starts at Section 1).`
                );
            } else {
                const nextSlot = getNextAvailableQuadrantSlot(nextUsed, ((printedSlot + 1) % 4) as QuadrantSlot);
                const nextInfo = QUADRANT_SLOTS[nextSlot];
                setSheetNotice(
                    `${copyText} printed in Section ${printedInfo.number} (${printedInfo.label}). Next empty section: Section ${nextInfo.number} (${nextInfo.label}).`
                );
            }
        };

        window.addEventListener('afterprint', handleAfterPrint);
        return () => window.removeEventListener('afterprint', handleAfterPrint);
    }, []);

    useEffect(() => {
        if (!pendingPrintRef.current) return;
        pendingPrintRef.current = false;
        const rafId = window.requestAnimationFrame(() => {
            window.print();
        });
        return () => window.cancelAnimationFrame(rafId);
    }, [selectedSlot, isDuplicateCopy]);

    const handlePaperModeChange = useCallback((nextMode: LegalPaperMode) => {
        setPaperMode(nextMode);
        saveLegalPaperMode(nextMode);
        setSheetNotice(null);
    }, []);

    const handleResetSheet = useCallback(() => {
        clearUsedQuadrantSlots();
        setUsedSlots([]);
        lastPrintedSlotRef.current = null;
        setSelectedSlot(0);
        setIsDuplicateCopy(false);
        setSheetNotice('Started a fresh Legal sheet — printing will begin at Section 1 (Top-Left).');
    }, []);

    const handlePrintDuplicate = useCallback(() => {
        if (paperModeRef.current === 'quarter') {
            if (isDuplicateRef.current) {
                window.print();
                return;
            }
            pendingPrintRef.current = true;
            setIsDuplicateCopy(true);
            return;
        }

        const current = selectedSlotRef.current;
        const currentUsed = usedSlotsRef.current;
        const shouldAdvance =
            currentUsed.includes(current) || lastPrintedSlotRef.current === current;
        const targetSlot = shouldAdvance
            ? getNextAvailableQuadrantSlot(
                  currentUsed.includes(current) ? currentUsed : [...currentUsed, current],
                  ((current + 1) % 4) as QuadrantSlot
              )
            : current;

        if (targetSlot === current && isDuplicateRef.current) {
            window.print();
            return;
        }
        pendingPrintRef.current = true;
        setSelectedSlot(targetSlot);
        setIsDuplicateCopy(true);
    }, []);

    const paymentRef = useMemoFirebase(
        () => (firestore && user && paymentId ? doc(firestore, 'payments', paymentId) : null),
        [firestore, user, paymentId]
    );
    const { data: payment, isLoading: isLoadingPayment } = useDoc<Payment>(paymentRef);

    const pledgeRef = useMemoFirebase(
        () => (firestore && payment ? doc(firestore, 'pledges', payment.pledgeId) : null),
        [firestore, payment]
    );
    const { data: pledge, isLoading: isLoadingPledge } = useDoc<Pledge>(pledgeRef);

    const schemeRef = useMemoFirebase(
        () => (firestore && pledge?.schemeId ? doc(firestore, 'schemes', pledge.schemeId) : null),
        [firestore, pledge?.schemeId]
    );
    const { data: scheme } = useDoc<Scheme>(schemeRef);

    const customerRef = useMemoFirebase(
        () => (firestore && pledge ? doc(firestore, 'customers', pledge.customerId) : null),
        [firestore, pledge]
    );
    const { data: customer, isLoading: isLoadingCustomer } = useDoc<Customer>(customerRef);

    const shopRef = useMemoFirebase(
        () => (firestore && pledge ? doc(firestore, 'shops', pledge.shopId) : null),
        [firestore, pledge]
    );
    const { data: shop, isLoading: isLoadingShop } = useDoc<Shop>(shopRef);

    const allPaymentsQuery = useMemoFirebase(
        () => (firestore && pledge ? query(collection(firestore, 'payments'), where('pledgeId', '==', pledge.id)) : null),
        [firestore, pledge]
    );
    const { data: allPayments, isLoading: isLoadingAllPayments } = useCollection<Payment>(allPaymentsQuery);

    const isLoading = isLoadingPledge || isLoadingCustomer || isLoadingShop || isLoadingPayment || isLoadingAllPayments;

    if (isLoading) {
        return <PrintPageSkeleton />;
    }

    if (!payment || !pledge || !customer || !shop) {
        return (
            <div className="flex items-center justify-center h-screen bg-white text-black">
                <p>Could not load receipt data.</p>
            </div>
        );
    }

    const receiptNode = (
        <PaymentReceipt
            payment={payment}
            pledge={pledge}
            customer={customer}
            shop={shop}
            scheme={scheme}
            allPayments={allPayments || []}
            copyLabel={isDuplicateCopy ? 'DUPLICATE' : undefined}
        />
    );

    const slots: [React.ReactNode, React.ReactNode, React.ReactNode, React.ReactNode] = [
        null,
        null,
        null,
        null,
    ];
    slots[selectedSlot] = receiptNode;

    const isQuarterMode = paperMode === 'quarter';
    const currentSlotInfo = QUADRANT_SLOTS[selectedSlot];
    const usedNumbers = usedSlots.map((s) => s + 1).join(', ');

    return (
        <div
            className={`${
                isQuarterMode ? 'quarter-legal-print-wrapper' : 'legal-print-wrapper'
            } min-h-screen bg-neutral-100 text-black p-4 flex flex-col items-center gap-4 print:block print:bg-white print:p-0 print:min-h-0`}
        >
            {isQuarterMode ? <QuarterLegalPrintStyles /> : <LegalPrintStyles />}

            <div className="w-full max-w-[8.5in] rounded-lg border border-neutral-300 bg-white p-3 shadow-sm flex flex-col gap-2.5 print:hidden">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => window.print()}
                            className="rounded border border-black bg-black px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 transition-colors"
                        >
                            {isDuplicateCopy ? 'Print Duplicate Copy' : 'Print Receipt'}
                        </button>
                        <button
                            type="button"
                            onClick={handlePrintDuplicate}
                            className="rounded border border-neutral-400 bg-white px-3 py-2 text-sm font-medium text-neutral-900 hover:bg-neutral-100 transition-colors"
                            title={
                                isQuarterMode
                                    ? 'Print a duplicate 2nd copy on a pre-cut 1/4 Legal sheet'
                                    : 'Print a duplicate 2nd copy in the next empty section of this Legal sheet'
                            }
                        >
                            Print Duplicate / 2nd Copy
                        </button>
                        {isDuplicateCopy && (
                            <button
                                type="button"
                                onClick={() => setIsDuplicateCopy(false)}
                                className="text-xs font-medium text-neutral-600 underline hover:text-black"
                            >
                                Switch to Original
                            </button>
                        )}
                    </div>

                    <PaperModeSelector value={paperMode} onChange={handlePaperModeChange} />
                </div>

                {!isQuarterMode && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-2">
                        <QuadrantSelector
                            value={selectedSlot}
                            onChange={setSelectedSlot}
                            title="Select Section:"
                            usedSlots={usedSlots}
                            onResetSheet={handleResetSheet}
                        />
                        <label className="flex items-center gap-1.5 text-xs text-neutral-700 cursor-pointer select-none whitespace-nowrap">
                            <input
                                type="checkbox"
                                checked={showCutLines}
                                onChange={(e) => setShowCutLines(e.target.checked)}
                                className="h-3.5 w-3.5 accent-black"
                            />
                            <span>Print cut lines</span>
                        </label>
                    </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-600 leading-snug border-t border-neutral-200 pt-2">
                    <div>
                        {isQuarterMode ? (
                            <>
                                <div className="font-semibold text-neutral-900">
                                    Pre-cut 1/4 Legal Sheet — 4.25&quot; × 7&quot; (1 receipt per sheet)
                                    {isDuplicateCopy ? ' · Duplicate' : ''}
                                </div>
                                <div className="text-amber-800 font-medium mt-0.5">
                                    Print settings: Custom paper size 4.25&quot; × 7&quot; (108 × 178 mm) · Pages per sheet: 1 · Scale: 100%
                                </div>
                                <div className="text-neutral-500 mt-0.5">
                                    Load your pre-cut 1/4 Legal sheet into the printer. To print on an uncut Legal sheet instead, choose &quot;Full Legal (8.5&quot; × 14&quot;)&quot; above.
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="font-semibold text-neutral-900">
                                    Legal Paper — 4 Sections (8.5&quot; × 14&quot;) · Printing in Section {currentSlotInfo.number} ({currentSlotInfo.label})
                                    {isDuplicateCopy ? ' · Duplicate' : ''}
                                </div>
                                <div className="text-amber-800 font-medium mt-0.5">
                                    Print settings: Paper size Legal · Pages per sheet: 1 · Scale: 100%
                                </div>
                                <div className="text-neutral-500 mt-0.5">
                                    {usedSlots.length > 0
                                        ? `Already printed on this sheet: Section ${usedNumbers}. Re-feed the same Legal sheet the same way up to print in the next empty section.`
                                        : 'After printing, re-feed the same Legal sheet the same way up to print the next receipt in the next 1/4 section.'}
                                </div>
                            </>
                        )}
                    </div>
                </div>

                {sheetNotice && (
                    <div className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-900">
                        {sheetNotice}
                    </div>
                )}
            </div>

            {isQuarterMode ? (
                <QuarterLegalSheet>{receiptNode}</QuarterLegalSheet>
            ) : (
                <LegalQuadrantSheet
                    slots={slots}
                    usedSlots={usedSlots}
                    showCutLines={showCutLines}
                />
            )}
        </div>
    );
}

export default function PrintPaymentPage() {
    return (
        <Suspense fallback={<PrintPageSkeleton />}>
            <PrintPaymentContent />
        </Suspense>
    );
}
