import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DuplicateReceiptNumberError,
  InvalidPledgeIdError,
  extractReceiptPrefix,
  formatReceiptNumber,
  generateNextReceiptInTransaction,
  getDisplayReceiptNumber,
  getNextSequenceFromExisting,
  isValidPledgeId,
  parseReceiptNumber,
  planPaymentReceiptMigration,
  validateNoDuplicateReceiptNumbers,
  type MigrationPaymentRecord,
  type ReceiptTransactionStore,
} from './receipt-number';

/**
 * In-memory transactional store simulating Cloud Firestore optimistic concurrency control:
 * - Tracks document versions read during a transaction.
 * - Yields between reads and commit so concurrent calls race realistically.
 * - Retries on version conflict just like Firestore `runTransaction`.
 */
class InMemoryTransactionalDb {
  private counters = new Map<string, { version: number; lastId: number }>();
  private receiptLocks = new Map<string, { version: number; data: Record<string, unknown> }>();
  private payments = new Map<string, Record<string, unknown>>();
  public conflictRetries = 0;

  seedCounter(prefix: string, lastId: number) {
    this.counters.set(prefix, { version: 1, lastId });
  }

  seedPayment(payment: { id: string; pledgeId: string; receiptNumber: string; amount: number }) {
    this.payments.set(payment.id, { ...payment });
    this.receiptLocks.set(payment.receiptNumber, {
      version: 1,
      data: { paymentId: payment.id, pledgeId: payment.pledgeId },
    });
  }

  getAllPayments() {
    return Array.from(this.payments.values()) as Array<{
      id: string;
      pledgeId: string;
      receiptNumber: string;
    }>;
  }

  async createPaymentConcurrently(params: {
    paymentId: string;
    pledgeId: string;
    shopId: string;
    amount: number;
  }): Promise<string> {
    const maxAttempts = 25;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const readCounterVersions = new Map<string, number>();
      const readLockVersions = new Map<string, number>();
      const pendingCounterWrites = new Map<string, number>();
      const pendingLockWrites = new Map<string, Record<string, unknown>>();

      const store: ReceiptTransactionStore = {
        getCounterLastId: async (prefix: string) => {
          await new Promise((r) => setTimeout(r, 2));
          const entry = this.counters.get(prefix);
          readCounterVersions.set(prefix, entry?.version ?? 0);
          return entry?.lastId ?? 0;
        },
        hasReceiptLock: async (receiptNumber: string) => {
          await new Promise((r) => setTimeout(r, 2));
          const entry = this.receiptLocks.get(receiptNumber);
          readLockVersions.set(receiptNumber, entry?.version ?? 0);
          return Boolean(entry);
        },
        setCounterLastId: (prefix: string, lastId: number) => {
          pendingCounterWrites.set(prefix, lastId);
        },
        createReceiptLock: (receiptNumber: string, metadata) => {
          pendingLockWrites.set(receiptNumber, metadata);
        },
      };

      const { receiptNumber } = await generateNextReceiptInTransaction(store, {
        pledgeId: params.pledgeId,
        paymentId: params.paymentId,
        shopId: params.shopId,
      });

      // Atomic commit check against current versions
      let hasConflict = false;
      for (const [prefix, expectedVersion] of readCounterVersions.entries()) {
        const currentVersion = this.counters.get(prefix)?.version ?? 0;
        if (currentVersion !== expectedVersion) {
          hasConflict = true;
          break;
        }
      }
      if (!hasConflict) {
        for (const [receipt, expectedVersion] of readLockVersions.entries()) {
          const currentVersion = this.receiptLocks.get(receipt)?.version ?? 0;
          if (currentVersion !== expectedVersion) {
            hasConflict = true;
            break;
          }
        }
      }

      if (hasConflict) {
        this.conflictRetries += 1;
        continue;
      }

      for (const [prefix, lastId] of pendingCounterWrites.entries()) {
        const prevVersion = this.counters.get(prefix)?.version ?? 0;
        this.counters.set(prefix, { version: prevVersion + 1, lastId });
      }
      for (const [receipt, metadata] of pendingLockWrites.entries()) {
        const prevVersion = this.receiptLocks.get(receipt)?.version ?? 0;
        this.receiptLocks.set(receipt, { version: prevVersion + 1, data: metadata });
      }

      this.payments.set(params.paymentId, {
        id: params.paymentId,
        pledgeId: params.pledgeId,
        shopId: params.shopId,
        amount: params.amount,
        receiptNumber,
      });

      return receiptNumber;
    }

    throw new Error('Exceeded max transaction retries');
  }
}

test('Scenarios 1-4: Sequential receipt numbers per 3-character Pledge ID prefix', async () => {
  const db = new InMemoryTransactionalDb();

  const r1 = await db.createPaymentConcurrently({
    paymentId: 'pay-1',
    pledgeId: 'ABC12345',
    shopId: 'shop-1',
    amount: 500,
  });
  const r2 = await db.createPaymentConcurrently({
    paymentId: 'pay-2',
    pledgeId: 'ABC12346',
    shopId: 'shop-1',
    amount: 750,
  });
  const r3 = await db.createPaymentConcurrently({
    paymentId: 'pay-3',
    pledgeId: 'XYZ12345',
    shopId: 'shop-1',
    amount: 1000,
  });
  const r4 = await db.createPaymentConcurrently({
    paymentId: 'pay-4',
    pledgeId: 'ABC12347',
    shopId: 'shop-1',
    amount: 250,
  });

  assert.equal(r1, 'ABC-1');
  assert.equal(r2, 'ABC-2');
  assert.equal(r3, 'XYZ-1');
  assert.equal(r4, 'ABC-3');

  const r5 = await db.createPaymentConcurrently({
    paymentId: 'pay-5',
    pledgeId: 'XYZ12346',
    shopId: 'shop-1',
    amount: 300,
  });
  const r6 = await db.createPaymentConcurrently({
    paymentId: 'pay-6',
    pledgeId: 'DEF12345',
    shopId: 'shop-1',
    amount: 400,
  });

  assert.equal(r5, 'XYZ-2');
  assert.equal(r6, 'DEF-1');
});

test('Formats running sequences without leading zeros and scales past 999', () => {
  assert.equal(formatReceiptNumber('abc', 1), 'ABC-1');
  assert.equal(formatReceiptNumber('ABC', 42), 'ABC-42');
  assert.equal(formatReceiptNumber('ABC', 999), 'ABC-999');
  assert.equal(formatReceiptNumber('ABC', 1000), 'ABC-1000');
  assert.equal(formatReceiptNumber('TEP', 12), 'TEP-12');
});

test('Continues sequence from last existing receipt number even when counter is uninitialized', () => {
  const next = getNextSequenceFromExisting(
    'ABC',
    ['ABC-1', 'ABC-002', 'XYZ-10', 'ABC-5', 'legacy-id'],
    0
  );
  assert.equal(next, 6);
  assert.equal(formatReceiptNumber('ABC', next), 'ABC-6');
});

test('Scenario 5: Existing payment records are updated accurately, idempotently, and preserve relationships', () => {
  const existingPayments: Array<MigrationPaymentRecord & { amount: number; customerId: string }> = [
    {
      id: 'p-old-2',
      pledgeId: 'ABC12346',
      paymentDate: '2026-01-05T10:00:00.000Z',
      amount: 1200,
      customerId: 'cust-1',
    },
    {
      id: 'p-old-1',
      pledgeId: 'ABC12345',
      paymentDate: '2026-01-01T10:00:00.000Z',
      amount: 500,
      customerId: 'cust-1',
    },
    {
      id: 'p-old-3',
      pledgeId: 'XYZ12345',
      paymentDate: '2026-01-02T10:00:00.000Z',
      amount: 900,
      customerId: 'cust-2',
    },
    {
      id: 'p-old-4',
      pledgeId: 'DEF12345',
      paymentDate: '2026-01-03T10:00:00.000Z',
      amount: 450,
      customerId: 'cust-3',
    },
    {
      id: 'p-old-5',
      pledgeId: 'XYZ12346',
      paymentDate: '2026-01-06T10:00:00.000Z',
      amount: 1500,
      customerId: 'cust-4',
    },
  ];

  const plan = planPaymentReceiptMigration(existingPayments, {
    existingPledgeIds: new Set(['ABC12345', 'ABC12346', 'XYZ12345', 'XYZ12346', 'DEF12345']),
  });

  assert.equal(plan.updates.length, 5);
  assert.equal(plan.skippedInvalid.length, 0);
  assert.equal(plan.orphanPledgeIds.length, 0);

  const byId = new Map(plan.updates.map((u) => [u.paymentId, u.newReceiptNumber]));
  assert.equal(byId.get('p-old-1'), 'ABC-1');
  assert.equal(byId.get('p-old-2'), 'ABC-2');
  assert.equal(byId.get('p-old-3'), 'XYZ-1');
  assert.equal(byId.get('p-old-5'), 'XYZ-2');
  assert.equal(byId.get('p-old-4'), 'DEF-1');
  assert.deepEqual(plan.prefixMaxSequences, { ABC: 2, XYZ: 2, DEF: 1 });

  // Simulate applying ONLY receiptNumber to existing records (preserving all other fields)
  const migratedRecords = existingPayments.map((p) => ({
    ...p,
    receiptNumber: byId.get(p.id) ?? p.receiptNumber,
  }));
  assert.equal(migratedRecords[0].amount, 1200);
  assert.equal(migratedRecords[0].customerId, 'cust-1');

  // Re-running migration must be idempotent (0 updates)
  const secondRunPlan = planPaymentReceiptMigration(migratedRecords);
  assert.equal(secondRunPlan.updates.length, 0);
  assert.equal(secondRunPlan.alreadyValidCount, 5);
  assert.deepEqual(secondRunPlan.prefixMaxSequences, { ABC: 2, XYZ: 2, DEF: 1 });
});

test('Scenario 6: Duplicate validation detects duplicates and migration resolves existing duplicate receipt numbers', () => {
  const dupCheck = validateNoDuplicateReceiptNumbers([
    { id: 'p1', receiptNumber: 'ABC-1' },
    { id: 'p2', receiptNumber: 'ABC-2' },
    { id: 'p3', receiptNumber: 'abc-1' },
  ]);

  assert.equal(dupCheck.valid, false);
  assert.deepEqual(dupCheck.duplicates, [
    { receiptNumber: 'ABC-1', paymentIds: ['p1', 'p3'] },
  ]);

  // Migration resolves pre-existing duplicate receipt numbers without creating duplicates
  const repairPlan = planPaymentReceiptMigration([
    { id: 'p1', pledgeId: 'ABC12345', paymentDate: '2026-01-01T10:00:00Z', receiptNumber: 'ABC-1' },
    { id: 'p2', pledgeId: 'ABC12346', paymentDate: '2026-01-02T10:00:00Z', receiptNumber: 'ABC-1' },
  ]);

  assert.equal(repairPlan.alreadyValidCount, 1);
  assert.equal(repairPlan.updates.length, 1);
  assert.equal(repairPlan.updates[0].paymentId, 'p2');
  assert.equal(repairPlan.updates[0].newReceiptNumber, 'ABC-2');
  assert.equal(validateNoDuplicateReceiptNumbers(repairPlan.allFinalReceipts).valid, true);
});

test('Scenario 7: Concurrent payment creation produces unique sequential receipt numbers with zero duplicates', async () => {
  const db = new InMemoryTransactionalDb();

  // Launch 20 simultaneous payments across ABC and XYZ prefixes
  const tasks = [
    ...Array.from({ length: 12 }, (_, idx) =>
      db.createPaymentConcurrently({
        paymentId: `abc-pay-${idx + 1}`,
        pledgeId: `ABC1000${idx}`,
        shopId: 'shop-1',
        amount: 100 + idx,
      })
    ),
    ...Array.from({ length: 8 }, (_, idx) =>
      db.createPaymentConcurrently({
        paymentId: `xyz-pay-${idx + 1}`,
        pledgeId: `XYZ2000${idx}`,
        shopId: 'shop-1',
        amount: 200 + idx,
      })
    ),
  ];

  const generatedReceipts = await Promise.all(tasks);
  assert.equal(generatedReceipts.length, 20);
  assert.ok(db.conflictRetries > 0, 'Expected optimistic concurrency retries during simultaneous writes');

  const allPayments = db.getAllPayments();
  const dupCheck = validateNoDuplicateReceiptNumbers(allPayments);
  assert.equal(dupCheck.valid, true);

  const abcReceipts = allPayments
    .filter((p) => p.receiptNumber.startsWith('ABC-'))
    .map((p) => p.receiptNumber)
    .sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]));
  const xyzReceipts = allPayments
    .filter((p) => p.receiptNumber.startsWith('XYZ-'))
    .map((p) => p.receiptNumber)
    .sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]));

  assert.deepEqual(
    abcReceipts,
    Array.from({ length: 12 }, (_, i) => formatReceiptNumber('ABC', i + 1))
  );
  assert.deepEqual(
    xyzReceipts,
    Array.from({ length: 8 }, (_, i) => formatReceiptNumber('XYZ', i + 1))
  );
});

test('Scenario 8: Null or invalid Pledge IDs are rejected on creation and safely skipped in migration', async () => {
  const invalidIds: unknown[] = [null, undefined, '', '   ', 'A', 'AB', '---', 'AB/123', 'A B12', 12345];

  for (const badId of invalidIds) {
    assert.equal(isValidPledgeId(badId), false);
    assert.throws(() => extractReceiptPrefix(badId), InvalidPledgeIdError);
  }

  // Valid legacy and standard pledge IDs
  assert.equal(extractReceiptPrefix('abc12345'), 'ABC');
  assert.equal(extractReceiptPrefix(' TEP-2460 '), 'TEP');
  assert.equal(extractReceiptPrefix('GP-5'), 'GP-');

  // Transaction rejects invalid Pledge ID before writing anything
  const db = new InMemoryTransactionalDb();
  await assert.rejects(
    () =>
      db.createPaymentConcurrently({
        paymentId: 'bad-pay',
        pledgeId: '',
        shopId: 'shop-1',
        amount: 500,
      }),
    InvalidPledgeIdError
  );
  assert.equal(db.getAllPayments().length, 0);

  // Migration safely skips invalid/null Pledge IDs without losing or modifying valid ones
  const plan = planPaymentReceiptMigration([
    { id: 'p-null', pledgeId: null, paymentDate: '2026-01-01T10:00:00Z' },
    { id: 'p-short', pledgeId: 'AB', paymentDate: '2026-01-02T10:00:00Z' },
    { id: 'p-slash', pledgeId: 'AB/123', paymentDate: '2026-01-03T10:00:00Z' },
    { id: 'p-valid', pledgeId: 'ABC12345', paymentDate: '2026-01-04T10:00:00Z' },
  ]);

  assert.equal(plan.skippedInvalid.length, 3);
  assert.deepEqual(
    plan.skippedInvalid.map((s) => s.paymentId),
    ['p-null', 'p-short', 'p-slash']
  );
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].paymentId, 'p-valid');
  assert.equal(plan.updates[0].newReceiptNumber, 'ABC-1');
});

test('Migration assigns unique unpadded sequences per prefix across multiple pledges and normalizes padded receipts', () => {
  const plan = planPaymentReceiptMigration([
    { id: 'hzy8iMMhd5wBlULHbN8U', pledgeId: 'PSP-1251', paymentDate: '2026-01-01T10:00:00Z' },
    { id: 'PNyqi1hFs6IyDjFCWuTl', pledgeId: 'PSP-1251', paymentDate: '2026-01-02T10:00:00Z' },
    { id: 'atfBy3I0BHbuPI1pSGP5', pledgeId: 'TEP-2542', paymentDate: '2026-01-03T10:00:00Z' },
    { id: 'jPgHrX24nGmMEedcFqJa', pledgeId: 'PSP-1460', paymentDate: '2026-01-04T10:00:00Z' },
  ]);

  assert.deepEqual(
    plan.updates.map((u) => [u.paymentId, u.newReceiptNumber]),
    [
      ['hzy8iMMhd5wBlULHbN8U', 'PSP-1'],
      ['PNyqi1hFs6IyDjFCWuTl', 'PSP-2'],
      ['atfBy3I0BHbuPI1pSGP5', 'TEP-1'],
      ['jPgHrX24nGmMEedcFqJa', 'PSP-3'],
    ]
  );

  // Legacy zero-padded receipts are normalized to unpadded format
  const normalizePlan = planPaymentReceiptMigration([
    { id: 'p1', pledgeId: 'PSP-1251', paymentDate: '2026-01-01T10:00:00Z', receiptNumber: 'PSP-001' },
    { id: 'p2', pledgeId: 'PSP-1460', paymentDate: '2026-01-02T10:00:00Z' },
  ]);
  assert.deepEqual(
    normalizePlan.updates.map((u) => [u.paymentId, u.newReceiptNumber]),
    [
      ['p1', 'PSP-1'],
      ['p2', 'PSP-2'],
    ]
  );
});

test('Displays new receiptNumber when available and falls back safely for legacy records', () => {
  assert.equal(
    getDisplayReceiptNumber({ id: 'firestoreAutoId123456', receiptNumber: 'ABC-1' }),
    'ABC-1'
  );
  assert.equal(
    getDisplayReceiptNumber({ id: 'firestoreAutoId123456', receiptNumber: null }),
    '123456'
  );
  assert.equal(parseReceiptNumber('ABC-1')?.sequence, 1);
  assert.equal(parseReceiptNumber('ABC-001')?.sequence, 1);
  assert.equal(parseReceiptNumber('GP--12')?.prefix, 'GP-');
  assert.equal(parseReceiptNumber('invalid'), null);
  assert.equal(new DuplicateReceiptNumberError('ABC-1').code, 'DUPLICATE_RECEIPT_NUMBER');
});
