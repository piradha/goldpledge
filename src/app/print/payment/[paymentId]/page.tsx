'use client';

import React, { Suspense, useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useDoc, useCollection, useFirebase, useMemoFirebase } from '@/firebase';
import { doc, query, collection, where } from 'firebase/firestore';
import { Customer, Pledge, Shop, Payment, Scheme } from '@/lib/types';
import { Skeleton } from '@/components/ui/skeleton';
import { PaymentReceipt } from '@/app/(app)/pledges/payment-receipt';
import {
    LegalPrintStyles,
    LegalQuadrantSheet,
    QuadrantSelector,
    QuadrantSlot,
    QUADRANT_SLOTS,
    parseQuadrantSlot,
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
    const [selectedSlot, setSelectedSlot] = useState<QuadrantSlot>(() =>
        parseQuadrantSlot(slotParam)
    );

    useEffect(() => {
        if (slotParam) {
            setSelectedSlot(parseQuadrantSlot(slotParam));
        }
    }, [slotParam]);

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
        />
    );

    const slots: [React.ReactNode, React.ReactNode, React.ReactNode, React.ReactNode] = [
        null,
        null,
        null,
        null,
    ];
    slots[selectedSlot] = receiptNode;

    const currentSlotInfo = QUADRANT_SLOTS[selectedSlot];

    return (
        <div className="legal-print-wrapper min-h-screen bg-neutral-100 text-black p-4 flex flex-col items-center gap-4 print:block print:bg-white print:p-0 print:min-h-0">
            <LegalPrintStyles />

            <div className="w-full max-w-[8.5in] rounded-lg border border-neutral-300 bg-white p-3 shadow-sm flex flex-wrap items-center justify-between gap-3 print:hidden">
                <div className="flex flex-wrap items-center gap-3">
                    <button
                        type="button"
                        onClick={() => window.print()}
                        className="rounded border border-black bg-black px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 transition-colors"
                    >
                        Print Receipt
                    </button>
                    <div className="text-xs text-neutral-600 leading-snug">
                        <div className="font-semibold text-neutral-900">
                            Legal Paper — 4 Sections (8.5&quot; × 14&quot;)
                        </div>
                        <div>
                            Each section: 4.25&quot; × 7&quot; · Printing in Section {currentSlotInfo.number} ({currentSlotInfo.label})
                        </div>
                        <div className="text-amber-800 font-medium mt-0.5">
                            Print settings: Paper size Legal · Pages per sheet: 1 · Scale: 100%
                        </div>
                    </div>
                </div>

                <QuadrantSelector
                    value={selectedSlot}
                    onChange={setSelectedSlot}
                    title="Select Section:"
                />
            </div>

            <LegalQuadrantSheet slots={slots} />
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
