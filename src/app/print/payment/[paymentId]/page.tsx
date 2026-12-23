
'use client';

import { useMemo } from 'react';
import { useParams } from 'next/navigation';
import { useDoc, useCollection, useFirebase, useMemoFirebase } from '@/firebase';
import { doc, query, collection, where } from 'firebase/firestore';
import { Customer, Pledge, Shop, Payment, Scheme } from '@/lib/types';
import { Skeleton } from '@/components/ui/skeleton';
import { PaymentReceipt } from '@/app/(app)/pledges/payment-receipt';

function PrintPageSkeleton() {
    return (
        <div className="max-w-4xl mx-auto p-8">
            <Skeleton className="h-screen w-full" />
        </div>
    )
}


export default function PrintPledgePage() {
    const params = useParams();
    const { firestore, user } = useFirebase();
    const paymentId = params.paymentId as string;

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
            <div className="flex items-center justify-center h-screen">
                <p>Could not load receipt data.</p>
            </div>
        );
    }
    
    return (
        <div className="min-h-screen bg-white text-black p-4 print:p-0 print:min-h-0">
            <style>{`
                @page {
                    size: A4 portrait;
                    margin: 0;
                }
                @media print {
                    html, body {
                        background: #ffffff !important;
                        background-image: none !important;
                        margin: 0 !important;
                        padding: 0 !important;
                    }
                }
            `}</style>
            <div className="mb-3 flex items-center gap-3 print:hidden">
                <button
                    type="button"
                    onClick={() => window.print()}
                    className="rounded border border-black bg-black px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800"
                >
                    Print Receipt
                </button>
                <span className="text-xs text-neutral-600">
                    Formatted for 1/4 A4 sheet (105mm × 148mm)
                </span>
            </div>
            <PaymentReceipt payment={payment} pledge={pledge} customer={customer} shop={shop} scheme={scheme} allPayments={allPayments || []} />
        </div>
    );
}

