export class InvalidPledgeIdError extends Error {
  readonly code = 'INVALID_PLEDGE_ID';
  constructor(pledgeId: unknown, reason?: string) {
    super(
      `Invalid Pledge ID (${String(pledgeId)})${reason ? `: ${reason}` : ''}`
    );
    this.name = 'InvalidPledgeIdError';
  }
}

export class DuplicateReceiptNumberError extends Error {
  readonly code = 'DUPLICATE_RECEIPT_NUMBER';
  constructor(receiptNumber: string) {
    super(`Duplicate receipt number detected: ${receiptNumber}`);
    this.name = 'DuplicateReceiptNumberError';
  }
}

const PREFIX_PATTERN = /^[A-Z0-9][A-Z0-9-]{2}$/;
const RECEIPT_NUMBER_PATTERN = /^([A-Z0-9][A-Z0-9-]{2})-(\d+)$/;

/**
 * Checks whether a Pledge ID is valid for extracting a 3-character receipt prefix.
 */
export function isValidPledgeId(pledgeId: unknown): pledgeId is string {
  if (typeof pledgeId !== 'string') return false;
  const trimmed = pledgeId.trim();
  if (trimmed.length < 3 || trimmed.includes('/')) return false;
  const prefix = trimmed.slice(0, 3).toUpperCase();
  return PREFIX_PATTERN.test(prefix);
}

/**
 * Extracts the normalized 3-character uppercase prefix from a Pledge ID.
 * Throws InvalidPledgeIdError if the Pledge ID is null, empty, or invalid.
 */
export function extractReceiptPrefix(pledgeId: unknown): string {
  if (pledgeId === null || pledgeId === undefined) {
    throw new InvalidPledgeIdError(pledgeId, 'Pledge ID is required.');
  }
  if (typeof pledgeId !== 'string') {
    throw new InvalidPledgeIdError(pledgeId, 'Pledge ID must be a string.');
  }
  const trimmed = pledgeId.trim();
  if (trimmed.length < 3) {
    throw new InvalidPledgeIdError(
      pledgeId,
      'Pledge ID must contain at least 3 characters.'
    );
  }
  if (trimmed.includes('/')) {
    throw new InvalidPledgeIdError(
      pledgeId,
      'Pledge ID cannot contain "/".'
    );
  }
  const prefix = trimmed.slice(0, 3).toUpperCase();
  if (!PREFIX_PATTERN.test(prefix)) {
    throw new InvalidPledgeIdError(
      pledgeId,
      'First 3 characters must start with an alphanumeric character and contain only A-Z, 0-9, or "-".'
    );
  }
  return prefix;
}

/**
 * Formats a receipt number as `[PREFIX]-[RUNNING_NUMBER]` without leading zeros (e.g. ABC-1).
 */
export function formatReceiptNumber(prefix: string, sequence: number): string {
  const normalizedPrefix = prefix.trim().toUpperCase();
  if (!PREFIX_PATTERN.test(normalizedPrefix)) {
    throw new InvalidPledgeIdError(prefix, 'Invalid 3-character receipt prefix.');
  }
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error(`Invalid receipt sequence number: ${sequence}`);
  }
  return `${normalizedPrefix}-${sequence}`;
}

/**
 * Parses a formatted receipt number into its 3-char prefix and positive integer sequence.
 * Returns null if the string does not match the new receipt number format.
 */
export function parseReceiptNumber(
  receiptNumber: unknown
): { prefix: string; sequence: number } | null {
  if (typeof receiptNumber !== 'string') return null;
  const normalized = receiptNumber.trim().toUpperCase();
  const match = RECEIPT_NUMBER_PATTERN.exec(normalized);
  if (!match) return null;
  const sequence = Number(match[2]);
  if (!Number.isSafeInteger(sequence) || sequence < 1) return null;
  return { prefix: match[1], sequence };
}

/**
 * Computes the next sequence number for a prefix by taking max(counterLastId, highest existing sequence) + 1.
 */
export function getNextSequenceFromExisting(
  prefix: string,
  existingReceiptNumbers: Iterable<string | null | undefined>,
  counterLastId = 0
): number {
  const normalizedPrefix = prefix.trim().toUpperCase();
  let maxSequence =
    Number.isFinite(counterLastId) && counterLastId > 0
      ? Math.floor(counterLastId)
      : 0;

  for (const candidate of existingReceiptNumbers) {
    const parsed = parseReceiptNumber(candidate);
    if (parsed && parsed.prefix === normalizedPrefix && parsed.sequence > maxSequence) {
      maxSequence = parsed.sequence;
    }
  }

  return maxSequence + 1;
}

/**
 * Validates that a collection of payment records contains no duplicate receipt numbers.
 */
export function validateNoDuplicateReceiptNumbers(
  payments: ReadonlyArray<{ id?: string; receiptNumber?: string | null }>
): {
  valid: boolean;
  duplicates: Array<{ receiptNumber: string; paymentIds: string[] }>;
} {
  const seen = new Map<string, string[]>();

  for (const payment of payments) {
    if (typeof payment.receiptNumber !== 'string') continue;
    const normalized = payment.receiptNumber.trim().toUpperCase();
    if (!normalized) continue;
    const list = seen.get(normalized) ?? [];
    list.push(payment.id ?? '(unknown)');
    seen.set(normalized, list);
  }

  const duplicates: Array<{ receiptNumber: string; paymentIds: string[] }> = [];
  for (const [receiptNumber, paymentIds] of seen.entries()) {
    if (paymentIds.length > 1) {
      duplicates.push({ receiptNumber, paymentIds });
    }
  }

  return {
    valid: duplicates.length === 0,
    duplicates,
  };
}

/**
 * Returns the receipt number for display in the UI, falling back to legacy last-6-of-id if unmigrated.
 */
export function getDisplayReceiptNumber(
  payment?: { id?: string; receiptNumber?: string | null } | null
): string {
  if (!payment) return '';
  if (typeof payment.receiptNumber === 'string' && payment.receiptNumber.trim()) {
    return payment.receiptNumber.trim();
  }
  return payment.id ? payment.id.slice(-6).toUpperCase() : '';
}

export interface MigrationPaymentRecord {
  id: string;
  pledgeId?: string | null;
  paymentDate?: string | null;
  receiptNumber?: string | null;
  shopId?: string | null;
}

export interface PlannedReceiptUpdate {
  paymentId: string;
  pledgeId: string;
  oldReceiptNumber: string | null;
  newReceiptNumber: string;
  prefix: string;
  sequence: number;
}

export interface SkippedInvalidPayment {
  paymentId: string;
  pledgeId: unknown;
  reason: string;
}

export interface ReceiptMigrationPlan {
  updates: PlannedReceiptUpdate[];
  alreadyValidCount: number;
  skippedInvalid: SkippedInvalidPayment[];
  orphanPledgeIds: Array<{ paymentId: string; pledgeId: string }>;
  prefixMaxSequences: Record<string, number>;
  allFinalReceipts: Array<{ id: string; receiptNumber: string | null }>;
}

/**
 * Builds a deterministic, idempotent migration plan for existing payment records.
 * - Preserves already-valid, unique receipt numbers matching their Pledge ID prefix.
 * - Assigns sequential receipt numbers chronologically (`paymentDate` asc, `id` asc) for remaining valid payments.
 * - Safely skips payments with null or invalid Pledge IDs without deleting or corrupting them.
 */
export function planPaymentReceiptMigration(
  payments: ReadonlyArray<MigrationPaymentRecord>,
  options?: {
    existingPledgeIds?: ReadonlySet<string>;
    existingReservedReceipts?: ReadonlySet<string>;
  }
): ReceiptMigrationPlan {
  const sorted = [...payments].sort((a, b) => {
    const timeA = a.paymentDate ? new Date(a.paymentDate).getTime() : Number.NaN;
    const timeB = b.paymentDate ? new Date(b.paymentDate).getTime() : Number.NaN;
    const validA = !Number.isNaN(timeA);
    const validB = !Number.isNaN(timeB);
    if (validA && validB && timeA !== timeB) return timeA - timeB;
    if (validA && !validB) return -1;
    if (!validA && validB) return 1;
    return a.id.localeCompare(b.id);
  });

  const usedReceipts = new Set<string>();
  if (options?.existingReservedReceipts) {
    for (const r of options.existingReservedReceipts) {
      if (typeof r === 'string' && r.trim()) {
        usedReceipts.add(r.trim().toUpperCase());
      }
    }
  }

  const maxSeqByPrefix = new Map<string, number>();
  const alreadyValidIds = new Set<string>();
  const skippedInvalid: SkippedInvalidPayment[] = [];
  const orphanPledgeIds: Array<{ paymentId: string; pledgeId: string }> = [];
  const invalidIds = new Set<string>();

  // Pass 1: Validate Pledge IDs and preserve already-valid, non-duplicate receipt numbers for idempotency.
  for (const payment of sorted) {
    if (!isValidPledgeId(payment.pledgeId)) {
      let reason = 'Invalid Pledge ID';
      try {
        extractReceiptPrefix(payment.pledgeId);
      } catch (err: any) {
        reason = err?.message || reason;
      }
      skippedInvalid.push({
        paymentId: payment.id,
        pledgeId: payment.pledgeId ?? null,
        reason,
      });
      invalidIds.add(payment.id);
      continue;
    }

    const trimmedPledgeId = payment.pledgeId.trim();
    if (options?.existingPledgeIds && !options.existingPledgeIds.has(trimmedPledgeId)) {
      orphanPledgeIds.push({ paymentId: payment.id, pledgeId: trimmedPledgeId });
    }

    const expectedPrefix = extractReceiptPrefix(trimmedPledgeId);
    const parsedExisting = parseReceiptNumber(payment.receiptNumber);

    if (parsedExisting && parsedExisting.prefix === expectedPrefix) {
      const canonical = formatReceiptNumber(parsedExisting.prefix, parsedExisting.sequence);
      const isCanonicalFormat = payment.receiptNumber?.trim().toUpperCase() === canonical;
      if (isCanonicalFormat && !usedReceipts.has(canonical)) {
        usedReceipts.add(canonical);
        alreadyValidIds.add(payment.id);
        const currentMax = maxSeqByPrefix.get(expectedPrefix) ?? 0;
        if (parsedExisting.sequence > currentMax) {
          maxSeqByPrefix.set(expectedPrefix, parsedExisting.sequence);
        }
      }
    }
  }

  // Pass 2: Assign sequential receipt numbers to all valid payments that still need migration.
  const updates: PlannedReceiptUpdate[] = [];
  const finalReceiptById = new Map<string, string | null>();

  for (const payment of sorted) {
    if (invalidIds.has(payment.id)) {
      finalReceiptById.set(payment.id, payment.receiptNumber ?? null);
      continue;
    }

    if (alreadyValidIds.has(payment.id)) {
      const parsed = parseReceiptNumber(payment.receiptNumber)!;
      finalReceiptById.set(payment.id, formatReceiptNumber(parsed.prefix, parsed.sequence));
      continue;
    }

    const trimmedPledgeId = payment.pledgeId!.trim();
    const prefix = extractReceiptPrefix(trimmedPledgeId);
    let nextSeq = (maxSeqByPrefix.get(prefix) ?? 0) + 1;
    let candidate = formatReceiptNumber(prefix, nextSeq);

    while (usedReceipts.has(candidate)) {
      nextSeq += 1;
      candidate = formatReceiptNumber(prefix, nextSeq);
    }

    usedReceipts.add(candidate);
    maxSeqByPrefix.set(prefix, nextSeq);

    updates.push({
      paymentId: payment.id,
      pledgeId: trimmedPledgeId,
      oldReceiptNumber: payment.receiptNumber ?? null,
      newReceiptNumber: candidate,
      prefix,
      sequence: nextSeq,
    });
    finalReceiptById.set(payment.id, candidate);
  }

  const prefixMaxSequences: Record<string, number> = {};
  for (const [prefix, maxSeq] of maxSeqByPrefix.entries()) {
    prefixMaxSequences[prefix] = maxSeq;
  }

  const allFinalReceipts = sorted.map((p) => ({
    id: p.id,
    receiptNumber: finalReceiptById.get(p.id) ?? null,
  }));

  const dupCheck = validateNoDuplicateReceiptNumbers(allFinalReceipts);
  if (!dupCheck.valid) {
    throw new DuplicateReceiptNumberError(dupCheck.duplicates[0].receiptNumber);
  }

  return {
    updates,
    alreadyValidCount: alreadyValidIds.size,
    skippedInvalid,
    orphanPledgeIds,
    prefixMaxSequences,
    allFinalReceipts,
  };
}

export interface ReceiptTransactionStore {
  getCounterLastId(prefix: string): Promise<number>;
  hasReceiptLock(receiptNumber: string): Promise<boolean>;
  setCounterLastId(prefix: string, lastId: number): void;
  createReceiptLock(
    receiptNumber: string,
    metadata: {
      paymentId: string;
      pledgeId: string;
      shopId: string;
      prefix: string;
      sequence: number;
      createdAt: string;
    }
  ): void;
}

/**
 * Generates and reserves the next unique receipt number inside an atomic transaction.
 * Performs all reads before any writes so it is safe for Firestore transactions.
 */
export async function generateNextReceiptInTransaction(
  store: ReceiptTransactionStore,
  params: {
    pledgeId: string;
    paymentId: string;
    shopId: string;
    seedLastId?: number;
    nowIso?: string;
  }
): Promise<{ receiptNumber: string; prefix: string; sequence: number }> {
  const prefix = extractReceiptPrefix(params.pledgeId);
  const counterLastId = await store.getCounterLastId(prefix);
  const safeCounter = Number.isFinite(counterLastId) && counterLastId > 0 ? Math.floor(counterLastId) : 0;
  const safeSeed =
    params.seedLastId && Number.isFinite(params.seedLastId) && params.seedLastId > 0
      ? Math.floor(params.seedLastId)
      : 0;

  let nextSeq = Math.max(safeCounter, safeSeed) + 1;
  let receiptNumber = formatReceiptNumber(prefix, nextSeq);

  while (await store.hasReceiptLock(receiptNumber)) {
    nextSeq += 1;
    receiptNumber = formatReceiptNumber(prefix, nextSeq);
  }

  const createdAt = params.nowIso ?? new Date().toISOString();
  store.setCounterLastId(prefix, nextSeq);
  store.createReceiptLock(receiptNumber, {
    paymentId: params.paymentId,
    pledgeId: params.pledgeId.trim(),
    shopId: params.shopId,
    prefix,
    sequence: nextSeq,
    createdAt,
  });

  return { receiptNumber, prefix, sequence: nextSeq };
}

