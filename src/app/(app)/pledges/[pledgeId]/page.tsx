
'use client';

import { useParams } from 'next/navigation';
import { useDoc, useCollection, useFirebase, useMemoFirebase, useUser } from '@/firebase';
import { Pledge, Customer, Payment, PledgeItem, UserProfile, Scheme } from '@/lib/types';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { doc, collection, query, where } from 'firebase/firestore';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { calculateInterest } from '@/lib/interest';
import { getDisplayReceiptNumber } from '@/lib/receipt-number';
import Image from 'next/image';
import { ArrowLeft, Printer, Building2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { Separator } from '@/components/ui/separator';
import { Checkbox } from '@/components/ui/checkbox';
import { useMemo, useState } from 'react';
import { ImagePreviewDialog } from '../../customers/image-preview-dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { RepledgeHistoryCard } from '@/app/(app)/pledges/repledge-history-card';
import { getPreviousPledgeReference } from '@/firebase/firestore/repledge-history';

function PledgeDetailSkeleton() {
    return (
        <div className="space-y-6">
            <Skeleton className="h-8 w-48" />
            <div className="grid md:grid-cols-3 gap-6">
                <Card className="md:col-span-2">
                    <CardHeader>
                        <Skeleton className="h-6 w-1/2" />
                        <Skeleton className="h-4 w-3/4" />
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-4">
                            <Skeleton className="h-24 w-full" />
                            <Skeleton className="h-16 w-full" />
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader>
                        <Skeleton className="h-6 w-3/4" />
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <Skeleton className="h-5 w-full" />
                        <Skeleton className="h-5 w-full" />
                        <Skeleton className="h-5 w-full" />
                    </CardContent>
                </Card>
            </div>
            <Card>
                <CardHeader>
                    <Skeleton className="h-6 w-1/4" />
                </CardHeader>
                <CardContent>
                    <Skeleton className="h-32 w-full" />
                </CardContent>
            </Card>
        </div>
    )
}

function ItemDetails({ items, itemImageUrl }: { items: PledgeItem[], itemImageUrl?: string }) {
    return (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
            <div className="md:col-span-2">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Item</TableHead>
                            <TableHead>Metal</TableHead>
                            <TableHead className="text-right">Total Wt.</TableHead>
                            <TableHead className="text-right">Stone Wt.</TableHead>
                            <TableHead className="text-right">Net Wt.</TableHead>
                            <TableHead className="text-right">Purity</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {items.map((item, index) => (
                            <TableRow key={index}>
                                <TableCell>{item.type}</TableCell>
                                <TableCell>{item.metalType}</TableCell>
                                <TableCell className="text-right">{(Number(item.totalWeight) || 0).toFixed(2)}g</TableCell>
                                <TableCell className="text-right">{(Number(item.stoneWeight) || 0).toFixed(2)}g</TableCell>
                                <TableCell className="text-right font-medium">{(Number(item.netWeight) || 0).toFixed(2)}g</TableCell>
                                <TableCell className="text-right">{item.purity}%</TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </div>
            {itemImageUrl && (
                <div className="w-full max-w-xs mx-auto">
                    <ImagePreviewDialog imageUrl={itemImageUrl} name="Pledged Item Photo">
                        <div className="relative aspect-video w-full cursor-pointer">
                            <Image src={itemImageUrl} alt="Pledged item photo" fill className="rounded-md object-cover" />
                        </div>
                    </ImagePreviewDialog>
                </div>
            )}
        </div>
    )
}


export default function PledgeDetailPage() {
    const params = useParams();
    const { firestore } = useFirebase();
    const { user } = useUser();
    const pledgeId = params.pledgeId as string;
    const [selectedPaymentIds, setSelectedPaymentIds] = useState<string[]>([]);

    const pledgeRef = useMemoFirebase(
        () => (firestore && user && pledgeId ? doc(firestore, 'pledges', pledgeId) : null),
        [firestore, user, pledgeId]
    );
    const { data: pledge, isLoading: isLoadingPledge } = useDoc<Pledge>(pledgeRef);

    const customerRef = useMemoFirebase(
        () => (firestore && pledge ? doc(firestore, 'customers', pledge.customerId) : null),
        [firestore, pledge]
    );
    const { data: customer, isLoading: isLoadingCustomer } = useDoc<Customer>(customerRef);

    const userProfileQuery = useMemoFirebase(
        () => (firestore && user?.email ? query(collection(firestore, 'users'), where('email', '==', user.email)) : null),
        [firestore, user?.email]
    );
    const { data: userProfiles, isLoading: isLoadingProfile } = useCollection<UserProfile>(userProfileQuery);
    const userProfile = useMemo(() => (userProfiles && userProfiles[0]) ? userProfiles[0] : null, [userProfiles]);

    const schemesQuery = useMemoFirebase(
        () => (firestore && userProfile ? query(collection(firestore, "schemes"), where("shopId", "==", userProfile.shopId)) : null),
        [firestore, userProfile]
    );
    const { data: schemes, isLoading: isLoadingSchemes } = useCollection<Scheme>(schemesQuery);
    const scheme = useMemo(() => {
        if (!schemes || !pledge?.schemeId) return null;

        return schemes.find(s => s.id === pledge.schemeId) ?? null;
    }, [schemes, pledge?.schemeId]);


    const paymentsQuery = useMemoFirebase(
        () => (firestore && user && pledgeId ? query(collection(firestore, 'payments'), where('pledgeId', '==', pledgeId)) : null),
        [firestore, user, pledgeId]
    );
    const { data: payments, isLoading: isLoadingPayments } = useCollection<Payment>(paymentsQuery);

    const isLoading = isLoadingPledge || isLoadingCustomer || isLoadingProfile || isLoadingPayments || isLoadingSchemes;

    // Security check: ensure the pledge belongs to the user's shop
    if (pledge && userProfile && pledge.shopId !== userProfile.shopId) {
        return (
            <Card className="text-center py-12">
                <CardHeader>
                    <CardTitle>Access Denied</CardTitle>
                    <CardDescription>You do not have permission to view this pledge.</CardDescription>
                </CardHeader>
            </Card>
        )
    }

    if (isLoading) {
        return <PledgeDetailSkeleton />;
    }

    if (!pledge) {
        return (
            <Card className="text-center py-12">
                <CardHeader>
                    <CardTitle>Pledge Not Found</CardTitle>
                    <CardDescription>The pledge with ID '{pledgeId}' could not be found.</CardDescription>
                </CardHeader>
                <CardContent>
                    <Button asChild variant="outline">
                        <Link href="/pledges">
                            <ArrowLeft className="mr-2 h-4 w-4" />
                            Back to Pledges
                        </Link>
                    </Button>
                </CardContent>
            </Card>
        );
    }

    const hasSettlement = (payments || []).some(p => p.paymentType === 'Settlement');
    const isClosed = pledge.status === 'CLOSED' || hasSettlement;
    const { interestDue: grossInterestAccrued, rate } = calculateInterest(pledge, scheme, new Date(), payments || []);
    const totalPaymentsInterestPaid = (payments || [])
        .filter(p => p.paymentType === 'Interest' || p.paymentType === 'Settlement')
        .reduce((sum, p) => {
            if (p.paymentType === 'Interest') return sum + (Number(p.amount) || 0);
            if (p.paymentType === 'Settlement') {
                return sum + Math.max(0, (Number(p.amount) || 0) - (Number(pledge.loanAmount) || 0));
            }
            return sum;
        }, 0);
    const interestPaid = Math.max(Number(pledge.interestPaid) || 0, totalPaymentsInterestPaid);
    const isRepledgedClosed = pledge.status === 'CLOSED' && (pledge.closedReason === 'REPLEDGED' || Boolean(pledge.repledgedToPledgeId));
    const paidPrincipal = isClosed
        ? (isRepledgedClosed ? (Number(pledge.paidAmount) || 0) : (hasSettlement ? (Number(pledge.loanAmount) || Number(pledge.paidAmount) || 0) : (Number(pledge.paidAmount) || 0)))
        : (Number(pledge.paidAmount) || 0);
    const currentInterestDue = isClosed ? 0 : Math.max(0, grossInterestAccrued - interestPaid);
    const outstandingPrincipal = isClosed ? 0 : Math.max(0, (Number(pledge.loanAmount) || 0) - paidPrincipal);
    const totalOutstanding = outstandingPrincipal + currentInterestDue;
    const displayGrossInterest = isClosed ? interestPaid : grossInterestAccrued;

    const originalPledgeId = getPreviousPledgeReference(pledge);

    const allPaymentIds = (payments || []).map((p) => p.id);
    const selectedPaymentIdSet = new Set(selectedPaymentIds);
    const allPaymentsSelected = allPaymentIds.length > 0 && allPaymentIds.every((id) => selectedPaymentIdSet.has(id));
    const somePaymentsSelected = allPaymentIds.some((id) => selectedPaymentIdSet.has(id));

    const toggleAllPayments = (checked: boolean | 'indeterminate') => {
        setSelectedPaymentIds(checked === true ? allPaymentIds : []);
    };

    const togglePayment = (id: string, checked: boolean | 'indeterminate') => {
        setSelectedPaymentIds((prev) => {
            if (checked === true) {
                return prev.includes(id) ? prev : [...prev, id];
            }
            return prev.filter((item) => item !== id);
        });
    };

    const idsToPrint = selectedPaymentIds.length > 0 ? selectedPaymentIds : allPaymentIds;
    const batchPrintHref = idsToPrint.length > 0 ? `/print/payments?ids=${encodeURIComponent(idsToPrint.join(','))}` : '';


    return (
        <div className="space-y-6">
            <div className="flex items-center gap-4">
                <Button asChild variant="outline" size="icon" className="shrink-0">
                    <Link href="/pledges"><ArrowLeft /></Link>
                </Button>
                <h1 className="text-2xl font-bold">Pledge Details</h1>
                <Badge variant={isClosed ? 'outline' : pledge.status === 'OVERDUE' ? 'destructive' : 'secondary'}
                    className={cn('text-base', !isClosed && pledge.status === 'ACTIVE' && 'bg-green-500/20 text-green-700 dark:text-green-400 border-green-500/20')}
                >
                    {isClosed ? 'CLOSED' : pledge.status}
                </Badge>
                <Button asChild variant="outline" size="icon" className="ml-auto">
                    <Link href={`/print/pledge/${pledgeId}`} target="_blank">
                        <Printer className="h-4 w-4" />
                        <span className="sr-only">Print Voucher</span>
                    </Link>
                </Button>
            </div>

            <div className="grid lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                    <Card>
                        <CardHeader>
                            <CardTitle>Pledge Summary</CardTitle>
                            <CardDescription>
                                Pledge ID: {pledge.id}
                                {originalPledgeId && (
                                    <span className="ml-4 text-base font-medium text-primary">
                                        (Ref:{' '}
                                        <Link href={`/pledges/${encodeURIComponent(originalPledgeId)}`} className="hover:underline">
                                            {originalPledgeId}
                                        </Link>
                                        )
                                    </span>
                                )}
                                {pledge.repledgedToPledgeId && (
                                    <span className="ml-4 text-sm font-medium text-amber-600 dark:text-amber-400">
                                        (Repledged to{' '}
                                        <Link href={`/pledges/${encodeURIComponent(pledge.repledgedToPledgeId)}`} className="underline">
                                            {pledge.repledgedToPledgeId}
                                        </Link>
                                        )
                                    </span>
                                )}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div className="grid sm:grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                                <div className="space-y-1">
                                    <p className="text-muted-foreground">Loan Amount</p>
                                    <p className="font-semibold text-lg">₹{(Number(pledge.loanAmount) || 0).toLocaleString('en-IN')}</p>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-muted-foreground">Principal Paid</p>
                                    <p className="font-semibold text-lg text-green-500">₹{paidPrincipal.toLocaleString('en-IN')}</p>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-muted-foreground">Interest Accrued</p>
                                    <p className="font-semibold text-lg text-amber-500">₹{Math.round(displayGrossInterest).toLocaleString('en-IN')}</p>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-muted-foreground">Interest Paid</p>
                                    <p className="font-semibold text-lg text-green-500">₹{Math.round(interestPaid).toLocaleString('en-IN')}</p>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-muted-foreground">Interest Due</p>
                                    <p className="font-semibold text-lg text-destructive">₹{Math.round(currentInterestDue).toLocaleString('en-IN')}</p>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-muted-foreground">Total Outstanding</p>
                                    <p className="font-semibold text-lg">₹{Math.round(totalOutstanding).toLocaleString('en-IN')}</p>
                                </div>
                            </div>
                            <Separator className="my-6" />
                            <ItemDetails items={pledge.items} itemImageUrl={pledge.itemImageUrl} />
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                            <CardTitle>Payment History</CardTitle>
                            <div className="flex flex-wrap items-center gap-2">
                                {payments && payments.length > 0 && (
                                    <>
                                        {selectedPaymentIds.length > 0 && (
                                            <Button variant="ghost" size="sm" onClick={() => setSelectedPaymentIds([])}>
                                                Clear ({selectedPaymentIds.length})
                                            </Button>
                                        )}
                                        <Button asChild size="sm" variant="outline" className="gap-1.5">
                                            <Link href={batchPrintHref} target="_blank">
                                                <Printer className="h-3.5 w-3.5" />
                                                <span>
                                                    {selectedPaymentIds.length > 0
                                                        ? `Print Selected (${selectedPaymentIds.length})`
                                                        : `Print All (${allPaymentIds.length})`}
                                                </span>
                                            </Link>
                                        </Button>
                                    </>
                                )}
                                {!isClosed && (
                                    <Button asChild size="sm" variant="outline">
                                        <Link href={`/pledges/${pledge.id}/make-payment`}>
                                            Make Payment
                                        </Link>
                                    </Button>
                                )}
                            </div>
                        </CardHeader>
                        <CardContent>
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="w-10 text-center">
                                            <Checkbox
                                                checked={allPaymentsSelected ? true : somePaymentsSelected ? 'indeterminate' : false}
                                                onCheckedChange={toggleAllPayments}
                                                aria-label="Select all payments"
                                                disabled={allPaymentIds.length === 0}
                                            />
                                        </TableHead>
                                        <TableHead>Date</TableHead>
                                        <TableHead>Receipt No</TableHead>
                                        <TableHead>Type</TableHead>
                                        <TableHead className="text-right">Amount</TableHead>
                                        <TableHead className="text-center w-16">Receipt</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {payments && payments.length > 0 ? (
                                        payments.map(payment => (
                                            <TableRow key={payment.id}>
                                                <TableCell className="text-center">
                                                    <Checkbox
                                                        checked={selectedPaymentIdSet.has(payment.id)}
                                                        onCheckedChange={(checked) => togglePayment(payment.id, checked)}
                                                        aria-label={`Select receipt ${getDisplayReceiptNumber(payment)}`}
                                                    />
                                                </TableCell>
                                                <TableCell>{new Date(payment.paymentDate).toLocaleDateString('en-IN')}</TableCell>
                                                <TableCell className="font-mono text-xs">{getDisplayReceiptNumber(payment)}</TableCell>
                                                <TableCell>
                                                    <Badge variant={payment.paymentType === 'Settlement' ? 'default' : payment.paymentType === 'Partial' ? 'secondary' : 'outline'}>
                                                        {payment.paymentType}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell className="text-right font-medium">₹{payment.amount.toLocaleString('en-IN')}</TableCell>
                                                <TableCell className="text-center">
                                                    <Button asChild variant="ghost" size="icon" className="h-8 w-8" title="Print Receipt">
                                                        <Link href={`/print/payment/${payment.id}`} target="_blank">
                                                            <Printer className="h-4 w-4" />
                                                            <span className="sr-only">Print Receipt</span>
                                                        </Link>
                                                    </Button>
                                                </TableCell>
                                            </TableRow>
                                        ))
                                    ) : (
                                        <TableRow>
                                            <TableCell colSpan={6} className="text-center text-muted-foreground">No payments recorded yet.</TableCell>
                                        </TableRow>
                                    )}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>

                    <RepledgeHistoryCard pledge={pledge} variant="table" />
                </div>

                <div className="space-y-6">
                    {customer && (
                        <Card>
                            <CardHeader className="flex-row items-center gap-4">
                                <CardTitle>Customer</CardTitle>
                                {customer.photoUrl && (
                                    <ImagePreviewDialog imageUrl={customer.photoUrl} name={customer.name}>
                                        <Image src={customer.photoUrl} alt="customer photo" width={40} height={40} className="rounded-full cursor-pointer" />
                                    </ImagePreviewDialog>
                                )}
                            </CardHeader>
                            <CardContent className="space-y-2 text-sm">
                                <p className="font-semibold">{customer.name}</p>
                                <p className="text-muted-foreground">{customer.address}</p>
                                <p className="text-muted-foreground">{customer.mobileNumber}</p>
                            </CardContent>
                        </Card>
                    )}
                    <Card>
                        <CardHeader>
                            <CardTitle>Loan Terms</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm">
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Scheme Name:</span>

                                {!isClosed && scheme?.interestTiers?.length ? (
                                    <TooltipProvider>
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <span className="cursor-pointer text-primary underline underline-offset-2">
                                                    {pledge.schemeName}
                                                </span>
                                            </TooltipTrigger>

                                            <TooltipContent className="p-3 w-56">
                                                <div className="space-y-1">
                                                    <div className="font-semibold mb-2">Interest Tiers</div>

                                                    {[...scheme.interestTiers]
                                                        .sort((a, b) => a.duration - b.duration)
                                                        .map((tier, index) => (
                                                            <div
                                                                key={index}
                                                                className="flex justify-between text-sm"
                                                            >
                                                                <span>Month {tier.duration}</span>
                                                                <span>{tier.rate}%</span>
                                                            </div>
                                                        ))}
                                                </div>
                                            </TooltipContent>
                                        </Tooltip>
                                    </TooltipProvider>
                                ) : (
                                    <span>{pledge.schemeName}</span>
                                )}
                            </div>
                            {!isClosed && (
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">
                                        Current Interest:
                                    </span>

                                    <span className="font-semibold text-amber-600">
                                        {rate}% P.M
                                    </span>
                                </div>
                            )}
                            {pledge.documentCharges && pledge.documentCharges > 0 && (
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Document Charges:</span>
                                    <span>₹{pledge.documentCharges.toLocaleString('en-IN')}</span>
                                </div>
                            )}
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Interest Rate:</span>
                                <span>{pledge.interestRate}% p.m.</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Duration:</span>
                                <span>{pledge.loanDuration} {pledge.loanDurationType}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-muted-foreground">Pledge Date:</span>
                                <span>{new Date(pledge.createdAt).toLocaleDateString('en-IN')}</span>
                            </div>
                            <div className="flex justify-between font-medium">
                                <span>Due Date:</span>
                                <span>{new Date(pledge.dueDate).toLocaleDateString('en-IN')}</span>
                            </div>
                        </CardContent>
                    </Card>
                    {pledge.bankCoverage && (
                        <Card className="border-blue-200 bg-blue-50/50 dark:bg-blue-950/20">
                            <CardHeader className="flex flex-row items-center gap-2">
                                <Building2 className="h-5 w-5 text-blue-600" />
                                <CardTitle>Bank Coverage</CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-3 text-sm">
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Status:</span>
                                    <Badge variant={pledge.bankCoverage.status === 'In Bank' ? 'default' : 'secondary'}
                                        className={cn(pledge.bankCoverage.status === 'In Bank' && 'bg-blue-500/10 text-blue-600 border-blue-200')}
                                    >
                                        {pledge.bankCoverage.status}
                                    </Badge>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Bank Name:</span>
                                    <span className="font-medium text-blue-600">{pledge.bankCoverage.bankName}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Loan Amount:</span>
                                    <span className="font-mono font-bold">
                                        {typeof pledge.bankCoverage?.bankLoanAmount === 'number'
                                            ? `₹${pledge.bankCoverage.bankLoanAmount.toLocaleString('en-IN')}`
                                            : '—'}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Loan Date:</span>
                                    <span>{new Date(pledge.bankCoverage.depositDate).toLocaleDateString('en-IN')}</span>
                                </div>
                            </CardContent>
                        </Card>
                    )}
                    {!isClosed && (
                        <Button asChild className="w-full">
                            <Link href={`/pledges/${pledge.id}/make-payment`}>Make Payment</Link>
                        </Button>
                    )}
                </div>

            </div>
        </div>
    );
}
