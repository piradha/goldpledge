
'use client';

import { Pledge, Payment, Shop, Scheme } from '@/lib/types';
import { collection, Firestore, doc, runTransaction, getDocs, writeBatch, query, where, setDoc, getDoc, updateDoc } from 'firebase/firestore';
import { calculateInterest } from '@/lib/interest';
import {
    extractReceiptPrefix,
    generateNextReceiptInTransaction,
    getNextSequenceFromExisting,
    ReceiptTransactionStore,
} from '@/lib/receipt-number';
import { errorEmitter } from '../error-emitter';
import { FirestorePermissionError } from '../errors';

// Function to get the next sequential ID for pledges for a specific shop
async function getNextPledgeId(firestore: Firestore, shop: Shop): Promise<{ pledgeId: string; pledgeNo: number }> {
    const counterRef = doc(firestore, 'counters', `pledge_${shop.id}`);

    try {
        const newId = await runTransaction(firestore, async (transaction) => {
            const counterDoc = await transaction.get(counterRef);

            let nextId = 1;
            if (counterDoc.exists()) {
                nextId = (counterDoc.data().lastId || 0) + 1;
            }

            transaction.set(counterRef, { lastId: nextId }, { merge: true });

            return nextId;
        });

        // Use the custom prefix if it exists, otherwise fall back to the first 3 chars of the shop name.
        const prefix = shop.prefix ? shop.prefix.toUpperCase() : shop.name.substring(0, 3).toUpperCase();

        return {
            pledgeId: `${prefix}-${newId}`,
            pledgeNo: newId,
        };
    } catch (error) {
        console.error("Transaction to get next pledge ID failed: ", error);
        throw new Error("Could not generate a new Pledge ID.");
    }
}


export interface RepledgeOptions {
    recordSettlementPayment?: boolean;
    settlementInterestDue?: number;
    settlementAdjustment?: number;
    settlementPaymentDate?: string;
    onSettlementCreated?: (paymentId: string) => void;
}

/**
 * Best-effort seeding of the receipt counter from existing receipt numbers for a prefix.
 * Scoped by shopId when available to match shop-scoped composite index (shopId, receiptNumber).
 */
async function seedReceiptCounterIfNeeded(
    firestore: Firestore,
    prefix: string,
    shopId?: string
): Promise<number> {
    const counterRef = doc(firestore, 'counters', `receipt_${prefix}`);
    try {
        const counterSnap = await getDoc(counterRef);
        if (!counterSnap.exists()) {
            const constraints = [
                ...(shopId ? [where('shopId', '==', shopId)] : []),
                where('receiptNumber', '>=', `${prefix}-`),
                where('receiptNumber', '<=', `${prefix}-\uf8ff`),
            ];
            const existingPrefixQuery = query(collection(firestore, 'payments'), ...constraints);
            const existingPrefixSnap = await getDocs(existingPrefixQuery);
            const existingReceipts = existingPrefixSnap.docs.map(
                (d) => (d.data() as Payment).receiptNumber
            );
            return getNextSequenceFromExisting(prefix, existingReceipts, 0) - 1;
        }
    } catch (seedError) {
        console.warn('Could not pre-seed receipt counter from existing payments:', seedError);
    }
    return 0;
}

export async function addPledge(
    firestore: Firestore,
    pledgeData: Omit<Pledge, 'id' | 'status' | 'paidAmount'>,
    oldPledgeId?: string,
    options?: RepledgeOptions
): Promise<string> {
    if (!pledgeData.shopId) {
        throw new Error("Shop ID is required to create a pledge.");
    }

    const shopRef = doc(firestore, 'shops', pledgeData.shopId);
    const shopDoc = await getDoc(shopRef);

    if (!shopDoc.exists()) {
        throw new Error(`Shop with ID ${pledgeData.shopId} not found.`);
    }

    const shop = { ...shopDoc.data(), id: shopDoc.id } as Shop;
    const prefix = shop.prefix ? shop.prefix.toUpperCase() : shop.name.substring(0, 3).toUpperCase();
    const pledgeCounterRef = doc(firestore, 'counters', `pledge_${shop.id}`);

    const sanitizedPledge: any = {};
    for (const [key, value] of Object.entries(pledgeData)) {
        if (value !== undefined) {
            sanitizedPledge[key] = value;
        }
    }

    const normalizedOldPledgeId = oldPledgeId ? oldPledgeId.trim() : '';

    // Fast path for non-repledge creation
    if (!normalizedOldPledgeId) {
        const { pledgeId: newPledgeId, pledgeNo } = await getNextPledgeId(firestore, shop);
        const newPledgeRef = doc(firestore, 'pledges', newPledgeId);
        const newPledge: Pledge = {
            ...sanitizedPledge,
            id: newPledgeId,
            pledgeNo,
            status: 'ACTIVE',
            paidAmount: 0,
            interestPaid: 0,
        };

        await setDoc(newPledgeRef, newPledge).catch(error => {
            errorEmitter.emit('permission-error', new FirestorePermissionError({
                path: newPledgeRef.path,
                operation: 'create',
                requestResourceData: newPledge,
            }));
            throw error;
        });

        return newPledgeId;
    }

    // Repledge validation: ensure old pledge has not already been repledged
    const existingByDocId = await getDocs(
        query(collection(firestore, 'pledges'), where('previousPledgeDocId', '==', normalizedOldPledgeId))
    );
    if (!existingByDocId.empty) {
        throw new Error(
            `Pledge ${normalizedOldPledgeId} has already been repledged to ${existingByDocId.docs[0].id}.`
        );
    }
    const existingByBizId = await getDocs(
        query(collection(firestore, 'pledges'), where('previousPledgeId', '==', normalizedOldPledgeId))
    );
    if (!existingByBizId.empty) {
        throw new Error(
            `Pledge ${normalizedOldPledgeId} has already been repledged to ${existingByBizId.docs[0].id}.`
        );
    }

    const recordSettlement = options?.recordSettlementPayment !== false;
    const oldPledgeRef = doc(firestore, 'pledges', normalizedOldPledgeId);
    const oldReceiptPrefix = recordSettlement ? extractReceiptPrefix(normalizedOldPledgeId) : '';
    const receiptCounterRef = recordSettlement
        ? doc(firestore, 'counters', `receipt_${oldReceiptPrefix}`)
        : null;
    const settlementPaymentRef = recordSettlement ? doc(collection(firestore, 'payments')) : null;
    const seedLastId = recordSettlement
        ? await seedReceiptCounterIfNeeded(firestore, oldReceiptPrefix, pledgeData.shopId)
        : 0;

    let createdNewPledgeId = '';
    let createdSettlementPaymentId: string | null = null;

    await runTransaction(firestore, async (transaction) => {
        // ---- ALL READS FIRST ----
        const [oldPledgeSnap, pledgeCounterSnap] = await Promise.all([
            transaction.get(oldPledgeRef),
            transaction.get(pledgeCounterRef),
        ]);

        if (!oldPledgeSnap.exists()) {
            throw new Error(`Reference pledge ${normalizedOldPledgeId} not found.`);
        }

        const oldPledge = { ...oldPledgeSnap.data(), id: oldPledgeSnap.id } as Pledge;

        if (oldPledge.shopId !== pledgeData.shopId) {
            throw new Error(`Reference pledge ${normalizedOldPledgeId} belongs to a different shop.`);
        }

        if (oldPledge.status === 'CLOSED') {
            const targetHint = oldPledge.repledgedToPledgeId
                ? ` (already repledged to ${oldPledge.repledgedToPledgeId})`
                : '';
            throw new Error(`Reference pledge ${normalizedOldPledgeId} is already CLOSED${targetHint}.`);
        }

        const nextPledgeNo = pledgeCounterSnap.exists()
            ? (Number(pledgeCounterSnap.data().lastId) || 0) + 1
            : 1;
        const newPledgeId = `${prefix}-${nextPledgeNo}`;
        const newPledgeRef = doc(firestore, 'pledges', newPledgeId);
        const nowIso = new Date().toISOString();

        const oldLoanAmount = Number(oldPledge.loanAmount) || 0;
        const oldPaidAmount = Number(oldPledge.paidAmount) || 0;
        const oldInterestPaid = Number(oldPledge.interestPaid) || 0;
        const outstandingPrincipal = Math.max(0, oldLoanAmount - oldPaidAmount);
        const settlementInterestDue = Math.max(0, Number(options?.settlementInterestDue) || 0);
        const settlementAdjustment = Number(options?.settlementAdjustment) || 0;
        const settlementAmount = Math.max(
            0,
            parseFloat((outstandingPrincipal + settlementInterestDue + settlementAdjustment).toFixed(2))
        );
        const shouldCreatePayment = Boolean(
            recordSettlement && receiptCounterRef && settlementPaymentRef && settlementAmount > 0
        );

        // Generate receipt number before any other writes (its internal helper reads first, then writes)
        let generatedReceiptNumber = '';
        if (shouldCreatePayment && receiptCounterRef && settlementPaymentRef) {
            const receiptStore: ReceiptTransactionStore = {
                getCounterLastId: async () => {
                    const counterDoc = await transaction.get(receiptCounterRef);
                    return counterDoc.exists() ? (Number(counterDoc.data().lastId) || 0) : 0;
                },
                hasReceiptLock: async (candidateReceipt: string) => {
                    const lockDoc = await transaction.get(doc(firestore, 'receipt_numbers', candidateReceipt));
                    return lockDoc.exists();
                },
                setCounterLastId: (targetPrefix: string, lastId: number) => {
                    transaction.set(
                        receiptCounterRef,
                        { lastId, prefix: targetPrefix, updatedAt: nowIso },
                        { merge: true }
                    );
                },
                createReceiptLock: (candidateReceipt: string, metadata) => {
                    transaction.set(doc(firestore, 'receipt_numbers', candidateReceipt), metadata);
                },
            };

            const { receiptNumber } = await generateNextReceiptInTransaction(receiptStore, {
                pledgeId: normalizedOldPledgeId,
                paymentId: settlementPaymentRef.id,
                shopId: oldPledge.shopId,
                seedLastId,
                nowIso,
            });
            generatedReceiptNumber = receiptNumber;
        }

        // ---- WRITES ----
        transaction.set(pledgeCounterRef, { lastId: nextPledgeNo }, { merge: true });

        const newPledge: Pledge = {
            ...sanitizedPledge,
            id: newPledgeId,
            pledgeNo: nextPledgeNo,
            status: 'ACTIVE',
            paidAmount: 0,
            interestPaid: 0,
            isRepledge: true,
            previousPledgeDocId: sanitizedPledge.previousPledgeDocId || normalizedOldPledgeId,
            previousPledgeId: sanitizedPledge.previousPledgeId || normalizedOldPledgeId,
            repledgeDate: sanitizedPledge.repledgeDate || nowIso,
        };
        transaction.set(newPledgeRef, newPledge);

        const oldUpdates: Partial<Pledge> = {
            status: 'CLOSED',
            closedReason: 'REPLEDGED',
            repledgedToPledgeId: newPledgeId,
        };

        if (oldPledge.bankCoverage && typeof oldPledge.bankCoverage === 'object') {
            oldUpdates.bankCoverage = {
                ...oldPledge.bankCoverage,
                status: 'Released',
            };
        }

        if (shouldCreatePayment && settlementPaymentRef) {
            const interestComponent = Math.max(0, parseFloat((settlementAmount - outstandingPrincipal).toFixed(2)));
            oldUpdates.paidAmount = oldPaidAmount + outstandingPrincipal;
            if (interestComponent > 0) {
                oldUpdates.interestPaid = oldInterestPaid + interestComponent;
            }

            const settlementPayment: Payment = {
                id: settlementPaymentRef.id,
                receiptNumber: generatedReceiptNumber,
                pledgeId: normalizedOldPledgeId,
                shopId: oldPledge.shopId,
                ...(oldPledge.customerId !== undefined ? { customerId: oldPledge.customerId } : {}),
                ...(oldPledge.customerName !== undefined ? { customerName: oldPledge.customerName } : {}),
                paymentType: 'Settlement',
                amount: settlementAmount,
                adjustment: settlementAdjustment,
                paymentDate: options?.settlementPaymentDate || nowIso,
                notes: `Repledge settlement into ${newPledgeId}`,
            };
            transaction.set(settlementPaymentRef, settlementPayment);
            createdSettlementPaymentId = settlementPaymentRef.id;
        }

        transaction.update(oldPledgeRef, oldUpdates);
        createdNewPledgeId = newPledgeId;
    }).catch(error => {
        console.error('Repledge transaction failed:', error);
        throw error;
    });

    if (createdSettlementPaymentId && options?.onSettlementCreated) {
        options.onSettlementCreated(createdSettlementPaymentId);
    }

    return createdNewPledgeId;
}

export async function clearAllPledges(firestore: Firestore, shopId: string) {
    // This is a dangerous operation, so ensure it's restricted.
    const pledgesCollection = collection(firestore, 'pledges');
    const q = query(pledgesCollection, where('shopId', '==', shopId));
    const pledgesSnapshot = await getDocs(q);

    if (pledgesSnapshot.empty) {
        return;
    }

    const batch = writeBatch(firestore);
    pledgesSnapshot.docs.forEach(doc => {
        batch.delete(doc.ref);
    });

    const counterRef = doc(firestore, 'counters', `pledge_${shopId}`);
    batch.set(counterRef, { lastId: 0 });

    await batch.commit();
}

export async function addPaymentAndUpdatePledge(
    firestore: Firestore,
    pledgeId: string,
    paymentData: Omit<Payment, 'id' | 'pledgeId' | 'shopId'>,
    principalPayment: number
): Promise<string> {
    const prefix = extractReceiptPrefix(pledgeId);
    const normalizedPledgeId = pledgeId.trim();
    const pledgeRef = doc(firestore, 'pledges', normalizedPledgeId);
    const paymentRef = doc(collection(firestore, 'payments'));
    const counterRef = doc(firestore, 'counters', `receipt_${prefix}`);

    // If the prefix counter has not been initialized yet, best-effort seed from existing receipt numbers.
    // Scope by shopId when available to match shop-scoped Firestore rules and composite index (shopId, receiptNumber).
    let pledgeShopId = '';
    try {
        const pledgeSnap = await getDoc(pledgeRef);
        pledgeShopId = pledgeSnap.exists() ? (pledgeSnap.data() as Pledge).shopId : '';
    } catch (err) {
        console.warn('Could not read pledge shopId for receipt counter seeding:', err);
    }
    const seedLastId = await seedReceiptCounterIfNeeded(firestore, prefix, pledgeShopId);

    await runTransaction(firestore, async (transaction) => {
        const pledgeDoc = await transaction.get(pledgeRef);
        if (!pledgeDoc.exists()) {
            throw new Error("Pledge does not exist!");
        }

        const pledge = pledgeDoc.data() as Pledge;
        const currentPaidAmount = Number(pledge.paidAmount) || 0;
        const currentInterestPaid = Number(pledge.interestPaid) || 0;
        const loanAmount = Number(pledge.loanAmount) || 0;
        const paymentAmount = Number(paymentData.amount) || 0;
        const validPrincipalPayment = Number(principalPayment) || 0;

        let newPaidAmount = currentPaidAmount;
        let newInterestPaid = currentInterestPaid;

        const updates: any = {};

        if (paymentData.paymentType === 'Interest') {
            newInterestPaid += paymentAmount;
            updates.interestPaid = newInterestPaid;
        } else if (paymentData.paymentType === 'Partial' || paymentData.paymentType === 'Settlement') {
            newPaidAmount += validPrincipalPayment;
            updates.paidAmount = newPaidAmount;

            // In settlement, also track interest paid if any part of the payment was interest
            // Usually Settlement amount = principal + interest. 
            // The caller passes principalPayment. Interest component = paymentData.amount - principalPayment
            const interestComponent = paymentAmount - validPrincipalPayment;
            if (interestComponent > 0) {
                newInterestPaid += interestComponent;
                updates.interestPaid = newInterestPaid;
            }

            // Auto-close on settlement or if fully paid
            if (paymentData.paymentType === 'Settlement' || newPaidAmount >= loanAmount) {
                updates.status = 'CLOSED';
                updates.closedReason = 'SETTLED';
                if (pledge.bankCoverage && typeof pledge.bankCoverage === 'object') {
                    updates.bankCoverage = {
                        ...pledge.bankCoverage,
                        status: 'Released'
                    };
                }
            }
        }

        const nowIso = new Date().toISOString();
        const receiptStore: ReceiptTransactionStore = {
            getCounterLastId: async () => {
                const counterDoc = await transaction.get(counterRef);
                return counterDoc.exists() ? (Number(counterDoc.data().lastId) || 0) : 0;
            },
            hasReceiptLock: async (candidateReceipt: string) => {
                const lockDoc = await transaction.get(doc(firestore, 'receipt_numbers', candidateReceipt));
                return lockDoc.exists();
            },
            setCounterLastId: (targetPrefix: string, lastId: number) => {
                transaction.set(
                    counterRef,
                    { lastId, prefix: targetPrefix, updatedAt: nowIso },
                    { merge: true }
                );
            },
            createReceiptLock: (candidateReceipt: string, metadata) => {
                transaction.set(doc(firestore, 'receipt_numbers', candidateReceipt), metadata);
            },
        };

        const { receiptNumber } = await generateNextReceiptInTransaction(receiptStore, {
            pledgeId: normalizedPledgeId,
            paymentId: paymentRef.id,
            shopId: pledge.shopId,
            seedLastId,
            nowIso,
        });

        if (Object.keys(updates).length > 0) {
            transaction.update(pledgeRef, updates);
        }

        const newPayment: Payment = {
            id: paymentRef.id,
            receiptNumber,
            pledgeId: normalizedPledgeId,
            shopId: pledge.shopId,
            ...(pledge.customerId !== undefined ? { customerId: pledge.customerId } : {}),
            ...(pledge.customerName !== undefined ? { customerName: pledge.customerName } : {}),
            paymentType: paymentData.paymentType,
            amount: paymentAmount,
            adjustment: Number(paymentData.adjustment) || 0,
            paymentDate: paymentData.paymentDate || nowIso,
        };

        transaction.set(paymentRef, newPayment);
    }).catch(error => {
        console.error('Payment transaction failed:', error);
        throw error;
    });

    return paymentRef.id;
}


export async function releasePledge(firestore: Firestore, pledgeId: string) {
    const pledgeRef = doc(firestore, 'pledges', pledgeId);

    await runTransaction(firestore, async (transaction) => {
        const pledgeDoc = await transaction.get(pledgeRef);
        if (!pledgeDoc.exists()) {
            throw new Error("Pledge not found!");
        }

        const pledge = pledgeDoc.data() as Pledge;

        // Fetch payments to calculate accurate interest
        const paymentsQuery = query(collection(firestore, 'payments'), where('pledgeId', '==', pledgeId));
        const paymentsSnapshot = await getDocs(paymentsQuery);
        const payments = paymentsSnapshot.docs.map(d => d.data() as Payment);

        let scheme: Scheme | null = null;
        if (pledge.schemeId) {
            const schemeRef = doc(firestore, 'schemes', pledge.schemeId);
            const schemeDoc = await transaction.get(schemeRef);
            if (schemeDoc.exists()) {
                scheme = { ...schemeDoc.data(), id: schemeDoc.id } as Scheme;
            }
        }

        const { interestDue } = calculateInterest(pledge, scheme, new Date(), payments);
        const totalInterestPaid = Math.max(
            Number(pledge.interestPaid) || 0,
            (payments || []).filter(p => p.paymentType === 'Interest').reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
        );
        const currentInterestDue = Math.max(0, interestDue - totalInterestPaid);
        const outstandingPrincipal = (Number(pledge.loanAmount) || 0) - (Number(pledge.paidAmount) || 0);
        const totalOutstanding = outstandingPrincipal + currentInterestDue;

        if (totalOutstanding > 0.1) { // Allow for small rounding differences
            throw new Error(`Cannot release pledge. Outstanding balance of ₹${totalOutstanding.toFixed(2)} remains.`);
        }

        transaction.update(pledgeRef, { status: 'CLOSED' });
    }).catch(error => {
        errorEmitter.emit('permission-error', new FirestorePermissionError({
            path: pledgeRef.path,
            operation: 'update',
            requestResourceData: { status: 'CLOSED' },
        }));
        throw error;
    });
}

export async function deletePledge(firestore: Firestore, pledgeId: string) {
    const pledgeRef = doc(firestore, 'pledges', pledgeId);
    await runTransaction(firestore, async (transaction) => {
        const pledgeDoc = await transaction.get(pledgeRef);
        if (!pledgeDoc.exists()) {
            throw new Error("Pledge not found!");
        }
        transaction.delete(pledgeRef);
    }).catch(error => {
        errorEmitter.emit('permission-error', new FirestorePermissionError({
            path: pledgeRef.path,
            operation: 'delete',
        }));
        throw error;
    });
}

export async function updatePledge(firestore: Firestore, pledgeId: string, pledgeData: Partial<Pledge>) {
    const pledgeRef = doc(firestore, 'pledges', pledgeId);
    await updateDoc(pledgeRef, pledgeData).catch(error => {
        errorEmitter.emit('permission-error', new FirestorePermissionError({
            path: pledgeRef.path,
            operation: 'update',
            requestResourceData: pledgeData,
        }));
        throw error;
    });
}

/**
 * Backfills numeric `pledgeNo` on any existing pledge documents for a shop that don't have it yet.
 * Runs in batches of 400 to stay well within Firestore batch limits.
 */
export async function backfillPledgeNumbers(
    firestore: Firestore,
    shopId: string,
    onProgress?: (processed: number, total: number) => void
): Promise<{ updated: number; total: number }> {
    const q = query(collection(firestore, 'pledges'), where('shopId', '==', shopId));
    const snap = await getDocs(q);

    let updated = 0;
    const docsToUpdate = snap.docs.filter(d => {
        const data = d.data();
        return data.pledgeNo === undefined || data.pledgeNo === null;
    });

    const BATCH_SIZE = 400;
    for (let i = 0; i < docsToUpdate.length; i += BATCH_SIZE) {
        const batch = writeBatch(firestore);
        const chunk = docsToUpdate.slice(i, i + BATCH_SIZE);
        for (const docSnap of chunk) {
            const docId = docSnap.id;
            const parts = docId.split('-');
            const num = parseInt(parts[parts.length - 1], 10);
            if (!isNaN(num)) {
                batch.update(docSnap.ref, { pledgeNo: num });
                updated++;
            }
        }
        await batch.commit();
        if (onProgress) {
            onProgress(Math.min(i + BATCH_SIZE, docsToUpdate.length), docsToUpdate.length);
        }
    }

    return { updated, total: snap.docs.length };
}

