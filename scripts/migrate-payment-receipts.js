#!/usr/bin/env node
/**
 * Idempotent Firestore Migration Script:
 * Updates existing `payments` documents with sequential `receiptNumber` values
 * formatted as `[First 3 Characters of Pledge ID]-[Running Number]` (e.g., ABC-001).
 *
 * Usage:
 *   Dry run (default, no writes):
 *     node scripts/migrate-payment-receipts.js --email <email> --password <password>
 *     node scripts/migrate-payment-receipts.js --service-account <path-to-key.json>
 *
 *   Apply changes (creates JSON backup first):
 *     node scripts/migrate-payment-receipts.js --apply --email <email> --password <password>
 *     node scripts/migrate-payment-receipts.js --apply --service-account <path-to-key.json>
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');

// Node.js 25+ removed buffer.SlowBuffer, which transitive dependency
// buffer-equal-constant-time@1.0.1 accesses at load time via SlowBuffer.prototype.
const bufferModule = require('buffer');
if (!bufferModule.SlowBuffer) {
  bufferModule.SlowBuffer = bufferModule.Buffer;
}

function promptInput(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

function parseArgs(argv) {
  const args = {
    apply: false,
    email: process.env.FIREBASE_AUTH_EMAIL || '',
    password: process.env.FIREBASE_AUTH_PASSWORD || '',
    serviceAccount: process.env.GOOGLE_APPLICATION_CREDENTIALS || '',
    backupDir: path.resolve(__dirname, 'backups'),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') args.apply = true;
    else if (arg === '--dry-run') args.apply = false;
    else if (arg === '--email' && argv[i + 1]) args.email = argv[++i];
    else if (arg === '--password' && argv[i + 1]) args.password = argv[++i];
    else if (arg === '--service-account' && argv[i + 1]) args.serviceAccount = argv[++i];
    else if (arg === '--backup-dir' && argv[i + 1]) args.backupDir = path.resolve(argv[++i]);
  }
  return args;
}

async function createFirestoreAdapter(args) {
  if (args.serviceAccount) {
    const resolvedPath = path.resolve(args.serviceAccount);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(
        `Service account JSON file not found at "${resolvedPath}". ` +
          'Download a service account key (.json) from Firebase Console -> Project Settings -> Service Accounts, ' +
          'or run without --service-account using --email <email> --password <password> (which uses src/firebase/config.ts automatically).'
      );
    }
    let serviceAccountJson;
    try {
      serviceAccountJson = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
    } catch {
      throw new Error(
        `Invalid service account file "${resolvedPath}": expected a Firebase Admin JSON key file (not a .ts config file). ` +
          'Run without --service-account using --email <email> --password <password> instead.'
      );
    }
    if (!serviceAccountJson.private_key || !serviceAccountJson.client_email) {
      throw new Error(
        `File "${resolvedPath}" is missing "private_key" or "client_email" required for a Firebase Admin service account.`
      );
    }
    const admin = require('firebase-admin');
    const app = admin.initializeApp({
      credential: admin.credential.cert(serviceAccountJson),
    });
    const db = admin.firestore(app);

    return {
      mode: 'firebase-admin',
      async fetchAll(colName) {
        const snap = await db.collection(colName).get();
        return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      },
      async runTransaction(fn) {
        return db.runTransaction(async (tx) => {
          const txAdapter = {
            async get(colName, docId) {
              const snap = await tx.get(db.collection(colName).doc(docId));
              return { exists: snap.exists, data: snap.exists ? snap.data() : null };
            },
            update(colName, docId, data) {
              tx.update(db.collection(colName).doc(docId), data);
            },
            set(colName, docId, data, merge = false) {
              tx.set(db.collection(colName).doc(docId), data, { merge });
            },
          };
          return fn(txAdapter);
        });
      },
    };
  }

  // Fallback to Firebase client SDK (matches existing scripts/* pattern)
  const { initializeApp } = require('firebase/app');
  const { getAuth, signInWithEmailAndPassword } = require('firebase/auth');
  const {
    getFirestore,
    collection,
    getDocs,
    doc,
    runTransaction,
  } = require('firebase/firestore');

  const configMod = await import('../src/firebase/config.ts');
  const app = initializeApp(configMod.firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);

  if (!args.email && process.stdin.isTTY) {
    args.email = (await promptInput('Firebase login email: ')).trim();
  }
  if (!args.password && process.stdin.isTTY) {
    args.password = await promptInput('Firebase login password: ');
  }

  if (args.email && args.password) {
    await signInWithEmailAndPassword(auth, args.email, args.password);
  } else {
    throw new Error(
      'Authentication required: pass --email <email> --password <password> (uses src/firebase/config.ts automatically) or --service-account <key.json>.'
    );
  }

  return {
    mode: 'firebase-client',
    async fetchAll(colName) {
      const snap = await getDocs(collection(db, colName));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async runTransaction(fn) {
      return runTransaction(db, async (tx) => {
        const txAdapter = {
          async get(colName, docId) {
            const snap = await tx.get(doc(db, colName, docId));
            return { exists: snap.exists(), data: snap.exists() ? snap.data() : null };
          },
          update(colName, docId, data) {
            tx.update(doc(db, colName, docId), data);
          },
          set(colName, docId, data, merge = false) {
            tx.set(doc(db, colName, docId), data, { merge });
          },
        };
        return fn(txAdapter);
      });
    },
  };
}

function writeBackup(backupDir, payload) {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupDir, `payments-backup-${stamp}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(payload, null, 2), 'utf8');
  return backupPath;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const receiptLib = await import('../src/lib/receipt-number.ts');
  const {
    planPaymentReceiptMigration,
    validateNoDuplicateReceiptNumbers,
    parseReceiptNumber,
    formatReceiptNumber,
    extractReceiptPrefix,
  } = receiptLib;

  console.log(`=== Payment Receipt Migration (${args.apply ? 'APPLY' : 'DRY-RUN'}) ===`);
  const store = await createFirestoreAdapter(args);
  console.log(`Connected using ${store.mode}.`);

  const [payments, pledges, receiptLocks, counters] = await Promise.all([
    store.fetchAll('payments'),
    store.fetchAll('pledges'),
    store.fetchAll('receipt_numbers').catch(() => []),
    store.fetchAll('counters').catch(() => []),
  ]);

  console.log(`Fetched ${payments.length} payments, ${pledges.length} pledges.`);

  // 1. Verify existing receiptNumber data before modifying anything
  const existingDupCheck = validateNoDuplicateReceiptNumbers(payments);
  if (!existingDupCheck.valid) {
    console.warn(
      `[WARNING] Found ${existingDupCheck.duplicates.length} duplicate receiptNumber(s) in existing data:`,
      existingDupCheck.duplicates
    );
  } else {
    console.log('Pre-check: no duplicate receipt numbers found in existing payments.');
  }

  const existingPledgeIds = new Set(pledges.map((p) => p.id));
  const existingReservedReceipts = new Set(receiptLocks.map((r) => r.id));

  // 2. Plan deterministic, idempotent migration
  const plan = planPaymentReceiptMigration(payments, {
    existingPledgeIds,
    existingReservedReceipts,
  });

  console.log('\n--- Migration Plan Summary ---');
  console.log(`Total payments:             ${payments.length}`);
  console.log(`Already valid (unchanged):  ${plan.alreadyValidCount}`);
  console.log(`To update:                  ${plan.updates.length}`);
  console.log(`Skipped (invalid PledgeID): ${plan.skippedInvalid.length}`);
  console.log(`Orphan PledgeID warnings:   ${plan.orphanPledgeIds.length}`);
  console.log('Prefix max sequences:', plan.prefixMaxSequences);

  if (plan.skippedInvalid.length > 0) {
    console.warn('\nSkipped payments with null/invalid Pledge ID:');
    for (const item of plan.skippedInvalid.slice(0, 20)) {
      console.warn(`  - paymentId=${item.paymentId}, pledgeId=${JSON.stringify(item.pledgeId)}: ${item.reason}`);
    }
  }

  if (plan.orphanPledgeIds.length > 0) {
    console.warn('\nPayments referencing Pledge IDs not found in pledges collection:');
    for (const item of plan.orphanPledgeIds.slice(0, 20)) {
      console.warn(`  - paymentId=${item.paymentId}, pledgeId=${item.pledgeId}`);
    }
  }

  if (plan.updates.length > 0) {
    console.log('\nSample planned updates (up to 20):');
    for (const u of plan.updates.slice(0, 20)) {
      console.log(
        `  - payment=${u.paymentId} | pledge=${u.pledgeId} | ${u.oldReceiptNumber ?? '(none)'} -> ${u.newReceiptNumber}`
      );
    }
  }

  if (!args.apply) {
    console.log('\nDry-run complete. No records were modified. Re-run with --apply to execute.');
    return;
  }

  // 3. Create safety backup before modifying any records
  const backupPath = writeBackup(args.backupDir, {
    createdAt: new Date().toISOString(),
    paymentsCount: payments.length,
    payments,
    counters,
  });
  console.log(`\nBackup created: ${backupPath}`);

  // 4. Apply payment updates in atomic transactions (only modifying `receiptNumber`)
  const CHUNK_SIZE = 100; // 100 payments * 2 writes = 200 ops (< 500 Firestore tx limit)
  const nowIso = new Date().toISOString();
  const paymentById = new Map(payments.map((p) => [p.id, p]));

  for (let i = 0; i < plan.updates.length; i += CHUNK_SIZE) {
    const chunk = plan.updates.slice(i, i + CHUNK_SIZE);
    await store.runTransaction(async (tx) => {
      // Perform all reads first (Firestore transaction requirement)
      const checks = [];
      for (const upd of chunk) {
        const paymentSnap = await tx.get('payments', upd.paymentId);
        const lockSnap = await tx.get('receipt_numbers', upd.newReceiptNumber);
        checks.push({ upd, paymentSnap, lockSnap });
      }

      // Perform writes
      for (const { upd, paymentSnap, lockSnap } of checks) {
        if (!paymentSnap.exists) {
          throw new Error(`Payment ${upd.paymentId} disappeared during migration.`);
        }
        if (lockSnap.exists && lockSnap.data?.paymentId !== upd.paymentId) {
          throw new Error(
            `Receipt number ${upd.newReceiptNumber} already claimed by payment ${lockSnap.data?.paymentId}.`
          );
        }
        const orig = paymentById.get(upd.paymentId) || {};
        // Update ONLY the receiptNumber column; never delete or recreate the payment document.
        tx.update('payments', upd.paymentId, { receiptNumber: upd.newReceiptNumber });
        tx.set('receipt_numbers', upd.newReceiptNumber, {
          receiptNumber: upd.newReceiptNumber,
          paymentId: upd.paymentId,
          pledgeId: upd.pledgeId,
          shopId: orig.shopId || '',
          prefix: upd.prefix,
          sequence: upd.sequence,
          migratedAt: nowIso,
        });
      }
    });
    console.log(
      `Committed payment updates ${Math.min(i + CHUNK_SIZE, plan.updates.length)} / ${plan.updates.length}`
    );
  }

  // 5. Ensure receipt_numbers lock docs exist for already-valid payments (idempotent sync)
  const missingLocks = [];
  for (const p of payments) {
    const parsed = parseReceiptNumber(p.receiptNumber);
    if (!parsed) continue;
    const canonical = formatReceiptNumber(parsed.prefix, parsed.sequence);
    if (!existingReservedReceipts.has(canonical)) {
      let expectedPrefix = null;
      try {
        expectedPrefix = extractReceiptPrefix(p.pledgeId);
      } catch {
        expectedPrefix = null;
      }
      if (expectedPrefix === parsed.prefix) {
        missingLocks.push({ payment: p, receiptNumber: canonical, ...parsed });
      }
    }
  }

  for (let i = 0; i < missingLocks.length; i += CHUNK_SIZE) {
    const chunk = missingLocks.slice(i, i + CHUNK_SIZE);
    await store.runTransaction(async (tx) => {
      const snaps = [];
      for (const item of chunk) {
        const lockSnap = await tx.get('receipt_numbers', item.receiptNumber);
        snaps.push({ item, lockSnap });
      }
      for (const { item, lockSnap } of snaps) {
        if (!lockSnap.exists) {
          tx.set('receipt_numbers', item.receiptNumber, {
            receiptNumber: item.receiptNumber,
            paymentId: item.payment.id,
            pledgeId: item.payment.pledgeId || '',
            shopId: item.payment.shopId || '',
            prefix: item.prefix,
            sequence: item.sequence,
            migratedAt: nowIso,
          });
        }
      }
    });
  }

  // 6. Synchronize per-prefix receipt counters atomically so future payments continue seamlessly
  const prefixEntries = Object.entries(plan.prefixMaxSequences);
  for (let i = 0; i < prefixEntries.length; i += CHUNK_SIZE) {
    const chunk = prefixEntries.slice(i, i + CHUNK_SIZE);
    await store.runTransaction(async (tx) => {
      const reads = [];
      for (const [prefix, maxSeq] of chunk) {
        const snap = await tx.get('counters', `receipt_${prefix}`);
        reads.push({ prefix, maxSeq, snap });
      }
      for (const { prefix, maxSeq, snap } of reads) {
        const existingLastId = snap.exists ? Number(snap.data?.lastId) || 0 : 0;
        const targetLastId = Math.max(existingLastId, maxSeq);
        tx.set(
          'counters',
          `receipt_${prefix}`,
          { lastId: targetLastId, prefix, updatedAt: nowIso },
          true
        );
      }
    });
  }

  // 7. Post-migration verification
  const postPayments = await store.fetchAll('payments');
  const postDupCheck = validateNoDuplicateReceiptNumbers(postPayments);
  if (!postDupCheck.valid) {
    throw new Error(
      `Post-migration duplicate check failed: ${JSON.stringify(postDupCheck.duplicates)}`
    );
  }
  console.log('\nPost-migration verification passed: 0 duplicate receipt numbers.');
  console.log('=== Migration Complete ===');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
