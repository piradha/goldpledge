
"use client";
import React from 'react';
import { Pledge, Customer, Shop, Payment, Scheme } from '@/lib/types';
import { calculateInterest } from '@/lib/interest';
import { getDisplayReceiptNumber } from '@/lib/receipt-number';
import Image from 'next/image';

interface PaymentReceiptProps {
    payment: Payment;
    pledge: Pledge;
    customer: Customer;
    shop: Shop;
    scheme?: Scheme | null;
    allPayments?: Payment[];
}

const formatIndianCurrency = (num: number) => {
    if (typeof num !== 'number' || Number.isNaN(num)) {
        return '0';
    }
    return new Intl.NumberFormat('en-IN', {
        maximumFractionDigits: 0,
    }).format(num);
};

const formatReceiptDate = (dateValue?: string) => {
    if (!dateValue) return '-';
    const d = new Date(dateValue);
    if (Number.isNaN(d.getTime())) return dateValue;
    return d.toLocaleDateString('en-IN');
};

export const PaymentReceipt = React.forwardRef<HTMLDivElement, PaymentReceiptProps>((props, ref) => {
    const { payment, pledge, customer, shop, scheme, allPayments } = props;

    if (!payment || !pledge || !customer || !shop) {
        return <div ref={ref} className="p-8 text-center text-red-500">Missing data to generate receipt.</div>;
    }

    const paymentDateObj = payment.paymentDate ? new Date(payment.paymentDate) : new Date();
    const safePaymentDate = Number.isNaN(paymentDateObj.getTime()) ? new Date() : paymentDateObj;

    const { interestDue: interestAfterPayment } = calculateInterest(pledge, scheme || null, safePaymentDate, allPayments || []);
    const outstandingPrincipalAfterPayment = (Number(pledge.loanAmount) || 0) - (Number(pledge.paidAmount) || 0);
    const totalOutstandingAfterPayment = outstandingPrincipalAfterPayment + interestAfterPayment;

    return (
        <div
            ref={ref}
            className="bg-white text-black font-sans w-[4.25in] h-[7in] max-w-full max-h-full box-border p-[0.2in] flex flex-col break-inside-avoid overflow-hidden print:m-0"
        >
            <div className="border-2 border-dashed border-black p-4 flex-1 min-h-0 flex flex-col gap-3 text-[11px] leading-snug box-border overflow-hidden">
                {/* Header */}
                <div className="text-center space-y-1">
                    {shop.logoURL && (
                        <Image
                            src={shop.logoURL}
                            alt="logo"
                            width={48}
                            height={48}
                            unoptimized
                            className="mx-auto h-12 w-12 object-contain"
                        />
                    )}
                    <h1 className="font-bold text-lg leading-tight break-words">{shop.name}</h1>
                    <p className="text-[11px] leading-snug break-words">{shop.address}</p>
                    <p className="text-[11px] leading-tight">{shop.phone}</p>
                </div>

                <div className="text-center text-xs font-bold border-y border-black py-1.5 tracking-wider">
                    PAYMENT RECEIPT
                </div>

                {/* Details */}
                <div className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1.5 text-[11px]">
                    <span className="font-semibold whitespace-nowrap">Receipt No:</span>
                    <span className="break-words font-mono font-semibold">{getDisplayReceiptNumber(payment)}</span>
                    <span className="font-semibold whitespace-nowrap">Payment Date:</span>
                    <span>{formatReceiptDate(payment.paymentDate)}</span>
                    <span className="font-semibold whitespace-nowrap">Pledge ID:</span>
                    <span className="break-words font-semibold">{pledge.id}</span>
                    <span className="font-semibold whitespace-nowrap">Pledge Date:</span>
                    <span>{formatReceiptDate(pledge.createdAt)}</span>
                    <span className="font-semibold whitespace-nowrap">Customer:</span>
                    <span className="break-words font-medium">{customer.name}</span>
                    <span className="font-semibold whitespace-nowrap">Address:</span>
                    <span className="break-words">{customer.address}</span>
                </div>

                <hr className="border-dashed border-black" />

                {/* Payment Details */}
                <div className="space-y-1.5 py-1">
                    <div className="flex justify-between items-center text-xs">
                        <span className="font-semibold">Payment Type:</span>
                        <span className="font-semibold">{payment.paymentType}</span>
                    </div>
                    <div className="flex justify-between items-center text-lg">
                        <span className="font-bold">AMOUNT PAID:</span>
                        <span className="font-bold tabular-nums">₹ {formatIndianCurrency(payment.amount)}</span>
                    </div>
                    {Boolean(payment.adjustment) && (
                        <div className="flex justify-between items-center text-[11px]">
                            <span className="text-neutral-600">Adjustment:</span>
                            <span className="tabular-nums">₹ {formatIndianCurrency(payment.adjustment || 0)}</span>
                        </div>
                    )}
                </div>

                <hr className="border-dashed border-black" />

                {/* Balance Details */}
                <div className="space-y-1 text-[11px]">
                    <p className="font-bold mb-1">Balance after this payment:</p>
                    <div className="flex justify-between">
                        <span>Outstanding Principal:</span>
                        <span className="tabular-nums">₹ {formatIndianCurrency(outstandingPrincipalAfterPayment)}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>Accrued Interest:</span>
                        <span className="tabular-nums">₹ {formatIndianCurrency(interestAfterPayment)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-sm pt-1.5 mt-1 border-t border-dotted border-black">
                        <span>Total Outstanding:</span>
                        <span className="tabular-nums">₹ {formatIndianCurrency(totalOutstandingAfterPayment)}</span>
                    </div>
                </div>

                {/* Footer */}
                <div className="text-center pt-3 mt-auto border-t border-dotted border-neutral-400 text-[10px] leading-tight text-neutral-700 space-y-0.5">
                    <p className="font-medium text-black">Thank you for your payment!</p>
                    <p>This is a computer-generated receipt.</p>
                </div>
            </div>
        </div>
    );
});

PaymentReceipt.displayName = 'PaymentReceipt';
