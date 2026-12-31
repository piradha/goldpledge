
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
    copyLabel?: 'ORIGINAL' | 'DUPLICATE';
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
    const { payment, pledge, customer, shop, scheme, allPayments, copyLabel } = props;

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
            <div className="border-2 border-dashed border-black p-3.5 flex-1 min-h-0 flex flex-col gap-2 text-[13px] leading-[1.3] text-black box-border overflow-hidden">
                {/* Header */}
                <div className="text-center space-y-0.5">
                    {shop.logoURL && (
                        <Image
                            src={shop.logoURL}
                            alt="logo"
                            width={44}
                            height={44}
                            unoptimized
                            className="mx-auto h-10 w-10 object-contain mb-0.5"
                        />
                    )}
                    <h1 className="font-bold text-xl leading-tight break-words text-black">{shop.name}</h1>
                    <p className="text-[12.5px] leading-snug break-words text-black">{shop.address}</p>
                    <p className="text-[12.5px] font-medium leading-tight text-black">{shop.phone}</p>
                </div>

                <div className="text-center text-sm font-bold border-y-2 border-black py-1.5 tracking-wider text-black">
                    PAYMENT RECEIPT{copyLabel ? ` — ${copyLabel}` : ''}
                </div>

                {/* Details */}
                <div className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1.5 text-[13px] leading-[1.3] text-black">
                    <span className="font-semibold whitespace-nowrap">Receipt No:</span>
                    <span className="break-words font-bold tabular-nums">{getDisplayReceiptNumber(payment)}</span>
                    <span className="font-semibold whitespace-nowrap">Payment Date:</span>
                    <span className="font-medium tabular-nums">{formatReceiptDate(payment.paymentDate)}</span>
                    <span className="font-semibold whitespace-nowrap">Pledge ID:</span>
                    <span className="break-words font-bold">{pledge.id}</span>
                    <span className="font-semibold whitespace-nowrap">Pledge Date:</span>
                    <span className="font-medium tabular-nums">{formatReceiptDate(pledge.createdAt)}</span>
                    <span className="font-semibold whitespace-nowrap">Customer:</span>
                    <span className="break-words font-semibold">{customer.name}</span>
                    <span className="font-semibold whitespace-nowrap">Address:</span>
                    <span className="break-words">{customer.address}</span>
                </div>

                <hr className="border-0 border-t border-dashed border-black" />

                {/* Payment Details */}
                <div className="space-y-1.5 py-1 text-black">
                    <div className="flex justify-between items-center text-[13px]">
                        <span className="font-semibold">Payment Type:</span>
                        <span className="font-bold">{payment.paymentType}</span>
                    </div>
                    <div className="flex justify-between items-center text-xl leading-tight">
                        <span className="font-bold">AMOUNT PAID:</span>
                        <span className="font-bold tabular-nums">₹ {formatIndianCurrency(payment.amount)}</span>
                    </div>
                    {Boolean(payment.adjustment) && (
                        <div className="flex justify-between items-center text-[13px]">
                            <span className="font-medium">Adjustment:</span>
                            <span className="font-medium tabular-nums">₹ {formatIndianCurrency(payment.adjustment || 0)}</span>
                        </div>
                    )}
                </div>

                <hr className="border-0 border-t border-dashed border-black" />

                {/* Balance Details */}
                <div className="space-y-1 text-[13px] leading-[1.3] text-black">
                    <p className="font-bold mb-1">Balance after this payment:</p>
                    <div className="flex justify-between">
                        <span>Outstanding Principal:</span>
                        <span className="font-medium tabular-nums">₹ {formatIndianCurrency(outstandingPrincipalAfterPayment)}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>Accrued Interest:</span>
                        <span className="font-medium tabular-nums">₹ {formatIndianCurrency(interestAfterPayment)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-[15px] pt-1.5 mt-1 border-t-2 border-dotted border-black">
                        <span>Total Outstanding:</span>
                        <span className="tabular-nums">₹ {formatIndianCurrency(totalOutstandingAfterPayment)}</span>
                    </div>
                </div>

                {/* Footer */}
                <div className="text-center pt-2.5 mt-auto border-t border-dashed border-black text-xs leading-[1.3] text-black space-y-0.5">
                    <p className="font-semibold">Thank you for your payment!</p>
                    <p>This is a computer-generated receipt.</p>
                </div>
            </div>
        </div>
    );
});

PaymentReceipt.displayName = 'PaymentReceipt';
