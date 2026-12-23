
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
    if (typeof num !== 'number') {
        return '0';
    }
    return new Intl.NumberFormat('en-IN', {
        maximumFractionDigits: 0,
    }).format(num);
};

export const PaymentReceipt = React.forwardRef<HTMLDivElement, PaymentReceiptProps>((props, ref) => {
    const { payment, pledge, customer, shop, scheme, allPayments } = props;

    if (!payment || !pledge || !customer || !shop) {
        return <div ref={ref} className="p-8 text-center text-red-500">Missing data to generate receipt.</div>;
    }

    const { interestDue: interestAfterPayment } = calculateInterest(pledge, scheme || null, new Date(payment.paymentDate), allPayments || []);
    const outstandingPrincipalAfterPayment = (Number(pledge.loanAmount) || 0) - (Number(pledge.paidAmount) || 0);
    const totalOutstandingAfterPayment = outstandingPrincipalAfterPayment + interestAfterPayment;

    return (
        <div
            ref={ref}
            className="bg-white text-black font-sans w-[105mm] h-[148mm] box-border p-[3mm] flex flex-col break-inside-avoid print:m-0 print:w-[105mm] print:h-[148mm] print:overflow-hidden"
        >
            <div className="border-2 border-dashed border-black p-3 flex-1 flex flex-col gap-2 text-[10px] leading-snug">
                {/* Header */}
                <div className="text-center space-y-0.5">
                    {shop.logoURL && (
                        <Image
                            src={shop.logoURL}
                            alt="logo"
                            width={40}
                            height={40}
                            className="mx-auto h-10 w-10 object-contain"
                        />
                    )}
                    <h1 className="font-bold text-base leading-tight">{shop.name}</h1>
                    <p className="text-[10px] leading-tight break-words">{shop.address}</p>
                    <p className="text-[10px] leading-tight">{shop.phone}</p>
                </div>

                <div className="text-center text-xs font-bold border-y border-black py-1 tracking-wide">
                    PAYMENT RECEIPT
                </div>

                {/* Details */}
                <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[10px]">
                    <span className="font-semibold">Receipt No:</span>
                    <span className="break-words">{getDisplayReceiptNumber(payment)}</span>
                    <span className="font-semibold">Payment Date:</span>
                    <span>{new Date(payment.paymentDate).toLocaleDateString('en-IN')}</span>
                    <span className="font-semibold">Pledge ID:</span>
                    <span className="break-words">{pledge.id}</span>
                    <span className="font-semibold">Pledge Date:</span>
                    <span>{new Date(pledge.createdAt).toLocaleDateString('en-IN')}</span>
                    <span className="font-semibold">Customer:</span>
                    <span className="break-words">{customer.name}</span>
                    <span className="font-semibold">Address:</span>
                    <span className="break-words">{customer.address}</span>
                </div>

                <hr className="border-dashed border-black" />

                {/* Payment Details */}
                <div className="space-y-1">
                    <div className="flex justify-between items-center text-xs">
                        <span className="font-semibold">Payment Type:</span>
                        <span className="font-semibold">{payment.paymentType}</span>
                    </div>
                    <div className="flex justify-between items-center text-base">
                        <span className="font-bold">AMOUNT PAID:</span>
                        <span className="font-bold">₹ {formatIndianCurrency(payment.amount)}</span>
                    </div>
                    {Boolean(payment.adjustment) && (
                        <div className="flex justify-between items-center text-[10px]">
                            <span className="text-neutral-600">Adjustment:</span>
                            <span>₹ {formatIndianCurrency(payment.adjustment || 0)}</span>
                        </div>
                    )}
                </div>

                <hr className="border-dashed border-black" />

                {/* Balance Details */}
                <div className="space-y-0.5 text-[10px]">
                    <p className="font-bold mb-0.5">Balance after this payment:</p>
                    <div className="flex justify-between">
                        <span>Outstanding Principal:</span>
                        <span>₹ {formatIndianCurrency(outstandingPrincipalAfterPayment)}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>Accrued Interest:</span>
                        <span>₹ {formatIndianCurrency(interestAfterPayment)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-xs pt-0.5 border-t border-dotted border-black">
                        <span>Total Outstanding:</span>
                        <span>₹ {formatIndianCurrency(totalOutstandingAfterPayment)}</span>
                    </div>
                </div>

                {/* Footer */}
                <div className="text-center pt-2 mt-auto text-[9px] leading-tight">
                    <p>Thank you for your payment!</p>
                    <p>This is a computer-generated receipt.</p>
                </div>
            </div>
        </div>
    );
});

PaymentReceipt.displayName = 'PaymentReceipt';
