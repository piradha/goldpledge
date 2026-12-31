'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useFirebase } from '@/firebase';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { Customer, Payment, Pledge, Scheme, Shop } from '@/lib/types';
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
    chunkIntoLegalSheets,
    clearUsedQuadrantSlots,
    getLastSheetUsedSlots,
    getNextAvailableQuadrantSlot,
    loadLegalPaperMode,
    loadUsedQuadrantSlots,
    parseLegalPaperMode,
    parseQuadrantSlot,
    saveLegalPaperMode,
    saveUsedQuadrantSlots,
} from '@/app/(app)/pledges/legal-quadrant-sheet';

interface ResolvedReceiptEntry {
    payment: Payment;
    pledge: Pledge;
    customer: Customer;
    shop: Shop;
    scheme: Scheme | null;
    allPayments: Payment[];
}

function PrintBatchSkeleton() {
    return (
        <div className="max-w-4xl mx-auto p-8">
            <Skeleton className="h-screen w-full" />
        </div>
    );
}

function PrintPaymentsBatchContent() {
    const searchParams = useSearchParams();
    const { firestore, user, isUserLoading } = useFirebase();

    const idsParam = searchParams.get('ids') || '';
    const startSlotParam = searchParams.get('startSlot');
    const modeParam = searchParams.get('mode');

    const [paperMode, setPaperMode] = useState<LegalPaperMode>(() => {
        const parsedMode = parseLegalPaperMode(modeParam);
        if (parsedMode) return parsedMode;
        if (startSlotParam) return 'full';
        return 'quarter';
    });
    const [startSlot, setStartSlot] = useState<QuadrantSlot>(() =>
        parseQuadrantSlot(startSlotParam)
    );
    const [usedSlots, setUsedSlots] = useState<QuadrantSlot[]>([]);
    const [showCutLines, setShowCutLines] = useState(true);

    const paperModeRef = useRef<LegalPaperMode>(paperMode);
    const startSlotRef = useRef<QuadrantSlot>(startSlot);
    const entryCountRef = useRef<number>(0);
    paperModeRef.current = paperMode;
    startSlotRef.current = startSlot;

    useEffect(() => {
        const parsedMode = parseLegalPaperMode(modeParam);
        if (parsedMode) {
            setPaperMode(parsedMode);
        } else if (startSlotParam) {
            setPaperMode('full');
        } else {
            setPaperMode(loadLegalPaperMode());
        }

        const stored = loadUsedQuadrantSlots();
        setUsedSlots(stored);
        if (startSlotParam) {
            setStartSlot(parseQuadrantSlot(startSlotParam));
        } else if (stored.length > 0) {
            setStartSlot(getNextAvailableQuadrantSlot(stored));
        }
    }, [startSlotParam, modeParam]);

    useEffect(() => {
        const handleAfterPrint = () => {
            if (paperModeRef.current !== 'full') return;
            if (entryCountRef.current <= 0) return;
            const nextUsed = getLastSheetUsedSlots(entryCountRef.current, startSlotRef.current);
            setUsedSlots(nextUsed);
            saveUsedQuadrantSlots(nextUsed);
        };
        window.addEventListener('afterprint', handleAfterPrint);
        return () => window.removeEventListener('afterprint', handleAfterPrint);
    }, []);

    const handlePaperModeChange = useCallback((nextMode: LegalPaperMode) => {
        setPaperMode(nextMode);
        saveLegalPaperMode(nextMode);
    }, []);

    const handleResetSheet = useCallback(() => {
        clearUsedQuadrantSlots();
        setUsedSlots([]);
        setStartSlot(0);
    }, []);

    const paymentIds = useMemo(() => {
        const seen = new Set<string>();
        const list: string[] = [];
        idsParam
            .split(',')
            .map((raw) => raw.trim())
            .filter(Boolean)
            .forEach((id) => {
                if (!seen.has(id)) {
                    seen.add(id);
                    list.push(id);
                }
            });
        return list;
    }, [idsParam]);

    const [entries, setEntries] = useState<ResolvedReceiptEntry[]>([]);
    const [missingCount, setMissingCount] = useState(0);
    const [isLoadingData, setIsLoadingData] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    useEffect(() => {
        if (isUserLoading) return;
        if (!firestore || !user) {
            setIsLoadingData(false);
            return;
        }
        if (paymentIds.length === 0) {
            setEntries([]);
            setMissingCount(0);
            setIsLoadingData(false);
            return;
        }

        let cancelled = false;

        async function loadAllReceipts() {
            setIsLoadingData(true);
            setErrorMessage(null);

            try {
                // 1. Fetch requested payments in parallel preserving order
                const paymentSnapshots = await Promise.all(
                    paymentIds.map(async (id) => {
                        try {
                            const snap = await getDoc(doc(firestore!, 'payments', id));
                            if (snap.exists()) {
                                return { ...(snap.data() as Payment), id: snap.id };
                            }
                            return null;
                        } catch (err) {
                            console.warn(`Could not fetch payment ${id}:`, err);
                            return null;
                        }
                    })
                );

                const validPayments = paymentSnapshots.filter(
                    (p): p is Payment => p !== null
                );

                if (validPayments.length === 0) {
                    if (!cancelled) {
                        setEntries([]);
                        setMissingCount(paymentIds.length);
                        setIsLoadingData(false);
                    }
                    return;
                }

                // 2. Deduplicate and fetch unique pledges
                const uniquePledgeIds = Array.from(
                    new Set(validPayments.map((p) => p.pledgeId).filter(Boolean))
                );
                const pledgeMap = new Map<string, Pledge>();
                await Promise.all(
                    uniquePledgeIds.map(async (pledgeId) => {
                        try {
                            const snap = await getDoc(doc(firestore!, 'pledges', pledgeId));
                            if (snap.exists()) {
                                pledgeMap.set(pledgeId, { ...(snap.data() as Pledge), id: snap.id });
                            }
                        } catch (err) {
                            console.warn(`Could not fetch pledge ${pledgeId}:`, err);
                        }
                    })
                );

                // 3. Deduplicate and fetch customers, shops, schemes, and pledge payment histories
                const pledges = Array.from(pledgeMap.values());
                const uniqueCustomerIds = Array.from(
                    new Set(pledges.map((p) => p.customerId).filter(Boolean))
                );
                const uniqueShopIds = Array.from(
                    new Set(pledges.map((p) => p.shopId).filter(Boolean))
                );
                const uniqueSchemeIds = Array.from(
                    new Set(pledges.map((p) => p.schemeId).filter((id): id is string => Boolean(id)))
                );

                const customerMap = new Map<string, Customer>();
                const shopMap = new Map<string, Shop>();
                const schemeMap = new Map<string, Scheme>();
                const allPaymentsByPledge = new Map<string, Payment[]>();

                await Promise.all([
                    ...uniqueCustomerIds.map(async (customerId) => {
                        try {
                            const snap = await getDoc(doc(firestore!, 'customers', customerId));
                            if (snap.exists()) {
                                customerMap.set(customerId, { ...(snap.data() as Customer), id: snap.id });
                            }
                        } catch (err) {
                            console.warn(`Could not fetch customer ${customerId}:`, err);
                        }
                    }),
                    ...uniqueShopIds.map(async (shopId) => {
                        try {
                            const snap = await getDoc(doc(firestore!, 'shops', shopId));
                            if (snap.exists()) {
                                shopMap.set(shopId, { ...(snap.data() as Shop), id: snap.id });
                            }
                        } catch (err) {
                            console.warn(`Could not fetch shop ${shopId}:`, err);
                        }
                    }),
                    ...uniqueSchemeIds.map(async (schemeId) => {
                        try {
                            const snap = await getDoc(doc(firestore!, 'schemes', schemeId));
                            if (snap.exists()) {
                                schemeMap.set(schemeId, { ...(snap.data() as Scheme), id: snap.id });
                            }
                        } catch (err) {
                            console.warn(`Could not fetch scheme ${schemeId}:`, err);
                        }
                    }),
                    ...uniquePledgeIds.map(async (pledgeId) => {
                        try {
                            const q = query(
                                collection(firestore!, 'payments'),
                                where('pledgeId', '==', pledgeId)
                            );
                            const snap = await getDocs(q);
                            const list = snap.docs.map((d) => ({
                                ...(d.data() as Payment),
                                id: d.id,
                            }));
                            allPaymentsByPledge.set(pledgeId, list);
                        } catch (err) {
                            console.warn(`Could not fetch payments for pledge ${pledgeId}:`, err);
                            allPaymentsByPledge.set(pledgeId, []);
                        }
                    }),
                ]);

                // 4. Assemble resolved entries in the requested order
                const resolved: ResolvedReceiptEntry[] = [];
                for (const payment of validPayments) {
                    const pledge = pledgeMap.get(payment.pledgeId);
                    if (!pledge) continue;
                    const customer = customerMap.get(pledge.customerId);
                    const shop = shopMap.get(pledge.shopId);
                    if (!customer || !shop) continue;
                    const scheme = pledge.schemeId ? schemeMap.get(pledge.schemeId) ?? null : null;
                    const allPayments = allPaymentsByPledge.get(pledge.id) || [];
                    resolved.push({ payment, pledge, customer, shop, scheme, allPayments });
                }

                if (!cancelled) {
                    setEntries(resolved);
                    setMissingCount(paymentIds.length - resolved.length);
                    setIsLoadingData(false);
                }
            } catch (err: any) {
                console.error('Error loading batch payment receipts:', err);
                if (!cancelled) {
                    setErrorMessage(err?.message || 'Failed to load payment receipts.');
                    setIsLoadingData(false);
                }
            }
        }

        loadAllReceipts();

        return () => {
            cancelled = true;
        };
    }, [firestore, user, isUserLoading, paymentIds]);

    const sheets = useMemo(
        () => chunkIntoLegalSheets(entries, startSlot),
        [entries, startSlot]
    );
    entryCountRef.current = entries.length;

    if (isUserLoading || isLoadingData) {
        return <PrintBatchSkeleton />;
    }

    if (errorMessage) {
        return (
            <div className="flex items-center justify-center h-screen bg-white text-black p-6">
                <p className="text-red-600">{errorMessage}</p>
            </div>
        );
    }

    if (paymentIds.length === 0) {
        return (
            <div className="flex items-center justify-center h-screen bg-white text-black p-6">
                <p>No payment IDs were provided to print.</p>
            </div>
        );
    }

    if (entries.length === 0) {
        return (
            <div className="flex items-center justify-center h-screen bg-white text-black p-6">
                <p>Could not load receipt data for the selected payments.</p>
            </div>
        );
    }

    const isQuarterMode = paperMode === 'quarter';
    const startSlotInfo = QUADRANT_SLOTS[startSlot];

    return (
        <div
            className={`${
                isQuarterMode ? 'quarter-legal-print-wrapper' : 'legal-print-wrapper'
            } min-h-screen bg-neutral-100 text-black p-4 flex flex-col items-center gap-6 print:block print:bg-white print:p-0 print:min-h-0`}
        >
            {isQuarterMode ? <QuarterLegalPrintStyles /> : <LegalPrintStyles />}

            <div className="w-full max-w-[8.5in] rounded-lg border border-neutral-300 bg-white p-3 shadow-sm flex flex-col gap-2.5 print:hidden">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                        type="button"
                        onClick={() => window.print()}
                        className="rounded border border-black bg-black px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 transition-colors"
                    >
                        Print {entries.length} Receipt{entries.length === 1 ? '' : 's'}
                    </button>

                    <PaperModeSelector value={paperMode} onChange={handlePaperModeChange} />
                </div>

                {!isQuarterMode && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-2">
                        <QuadrantSelector
                            value={startSlot}
                            onChange={setStartSlot}
                            title="Start Section:"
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

                <div className="text-xs text-neutral-600 leading-snug border-t border-neutral-200 pt-2">
                    {isQuarterMode ? (
                        <>
                            <div className="font-semibold text-neutral-900">
                                Pre-cut 1/4 Legal Sheets — 4.25&quot; × 7&quot; ({entries.length} Sheet{entries.length === 1 ? '' : 's'}, 1 receipt each)
                            </div>
                            <div className="text-amber-800 font-medium mt-0.5">
                                Print settings: Custom paper size 4.25&quot; × 7&quot; (108 × 178 mm) · Pages per sheet: 1 · Scale: 100%
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="font-semibold text-neutral-900">
                                Legal Paper — 4 per Sheet ({sheets.length} Sheet{sheets.length === 1 ? '' : 's'}) · Starting at Section {startSlotInfo.number} ({startSlotInfo.label})
                            </div>
                            <div className="text-amber-800 font-medium mt-0.5">
                                Print settings: Paper size Legal · Pages per sheet: 1 · Scale: 100%
                            </div>
                            <div className="text-neutral-500 mt-0.5">
                                {usedSlots.length > 0
                                    ? `Already printed on first sheet: Section ${usedSlots.map((s) => s + 1).join(', ')}. Re-feed the same Legal sheet the same way up.`
                                    : 'Select any start section to reuse a partially printed Legal sheet.'}
                            </div>
                        </>
                    )}
                    {missingCount > 0 && (
                        <div className="text-amber-700 font-medium mt-0.5">
                            Note: {missingCount} selected receipt{missingCount === 1 ? '' : 's'} could not be loaded and {missingCount === 1 ? 'was' : 'were'} skipped.
                        </div>
                    )}
                </div>
            </div>

            {isQuarterMode
                ? entries.map((entry, idx) => (
                      <QuarterLegalSheet
                          key={entry.payment.id}
                          sheetNumber={idx + 1}
                          totalSheets={entries.length}
                      >
                          <PaymentReceipt
                              payment={entry.payment}
                              pledge={entry.pledge}
                              customer={entry.customer}
                              shop={entry.shop}
                              scheme={entry.scheme}
                              allPayments={entry.allPayments}
                          />
                      </QuarterLegalSheet>
                  ))
                : sheets.map((sheetEntries, sheetIndex) => {
                      const slots: [React.ReactNode, React.ReactNode, React.ReactNode, React.ReactNode] = [
                          null,
                          null,
                          null,
                          null,
                      ];
                      sheetEntries.forEach((entry, idx) => {
                          if (entry) {
                              slots[idx] = (
                                  <PaymentReceipt
                                      key={entry.payment.id}
                                      payment={entry.payment}
                                      pledge={entry.pledge}
                                      customer={entry.customer}
                                      shop={entry.shop}
                                      scheme={entry.scheme}
                                      allPayments={entry.allPayments}
                                  />
                              );
                          }
                      });

                      return (
                          <LegalQuadrantSheet
                              key={sheetIndex}
                              slots={slots}
                              sheetNumber={sheetIndex + 1}
                              totalSheets={sheets.length}
                              usedSlots={sheetIndex === 0 ? usedSlots : []}
                              showCutLines={showCutLines}
                          />
                      );
                  })}
        </div>
    );
}

export default function PrintPaymentsBatchPage() {
    return (
        <Suspense fallback={<PrintBatchSkeleton />}>
            <PrintPaymentsBatchContent />
        </Suspense>
    );
}
