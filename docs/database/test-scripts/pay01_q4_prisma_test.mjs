// PAY-01 Q4 — Prisma $queryRaw integration test
// Target: disposable PG at 127.0.0.1:55432, db dentalease_q4_test
// Verifies: INSERT ... ON CONFLICT DO UPDATE RETURNING with ${uuid}::uuid cast,
//           three sequential allocations, rollback-preserves-no-gap.

process.env.DATABASE_URL =
  "postgresql://postgres@127.0.0.1:55432/dentalease_q4_test?schema=public";

// Import from repo root node_modules
const { PrismaClient, Prisma } = await import(
  "file:///D:/ravishori/DentistAptSystem/node_modules/@prisma/client/default.js"
);

const prisma = new PrismaClient();

let fails = 0;
function expect(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(ok ? "PASS" : "FAIL", name, "got", got, "want", want);
  if (!ok) fails++;
}

try {
  // Ensure clean table
  await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS clinic_invoice_counters`);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE clinic_invoice_counters (
      clinic_id  UUID        NOT NULL,
      year       INT         NOT NULL,
      next_seq   INT         NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (clinic_id, year)
    )`);

  const clinicA = "00000000-0000-0000-0000-000000000001";
  const clinicB = "00000000-0000-0000-0000-000000000002";
  const year = 2026;

  const alloc = async (tx, clinicId, y) =>
    tx.$queryRaw`
      INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
      VALUES (${clinicId}::uuid, ${y}, 2)
      ON CONFLICT (clinic_id, year) DO UPDATE
        SET next_seq = clinic_invoice_counters.next_seq + 1,
            updated_at = NOW()
      RETURNING next_seq - 1 AS allocated_seq`;

  // T1 — three sequential allocations
  const r1 = await alloc(prisma, clinicA, year);
  const r2 = await alloc(prisma, clinicA, year);
  const r3 = await alloc(prisma, clinicA, year);
  expect("T1-seq1", Number(r1[0].allocated_seq), 1);
  expect("T1-seq2", Number(r2[0].allocated_seq), 2);
  expect("T1-seq3", Number(r3[0].allocated_seq), 3);

  // T2 — rollback preserves no gap (next_seq stays at 4)
  try {
    await prisma.$transaction(async (tx) => {
      const r = await alloc(tx, clinicA, year);
      expect("T2-insideTx-seq4", Number(r[0].allocated_seq), 4);
      throw new Error("forced_rollback");
    });
  } catch (e) {
    if (e.message !== "forced_rollback") throw e;
  }
  const after = await prisma.$queryRaw`
    SELECT next_seq FROM clinic_invoice_counters
     WHERE clinic_id = ${clinicA}::uuid AND year = ${year}`;
  expect("T2-nextSeqAfterRollback", Number(after[0].next_seq), 4);

  // T3 — fresh clinic/year yields allocated_seq = 1
  const r4 = await alloc(prisma, clinicB, 2027);
  expect("T3-freshClinicYear", Number(r4[0].allocated_seq), 1);

  // T4 — next allocation on clinicA resumes at 4 (no-gap confirmed by actual use)
  const r5 = await alloc(prisma, clinicA, year);
  expect("T4-resumeAtFour", Number(r5[0].allocated_seq), 4);

  // T5 — ten concurrent allocations in clinicA produce distinct seqs; final next_seq = 15
  const concurrent = await Promise.all(
    Array.from({ length: 10 }, () => alloc(prisma, clinicA, year))
  );
  const seqs = concurrent.map((r) => Number(r[0].allocated_seq)).sort((a, b) => a - b);
  const expected = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  expect("T5-tenConcurrent", seqs, expected);
  const final = await prisma.$queryRaw`
    SELECT next_seq FROM clinic_invoice_counters
     WHERE clinic_id = ${clinicA}::uuid AND year = ${year}`;
  expect("T5-finalNextSeq", Number(final[0].next_seq), 15);

  // Cleanup
  await prisma.$executeRawUnsafe(`DROP TABLE clinic_invoice_counters`);
} catch (e) {
  console.error("UNEXPECTED ERROR:", e);
  fails++;
} finally {
  await prisma.$disconnect();
}

if (fails === 0) {
  console.log("\nALL PRISMA-LAYER CHECKS PASS");
  process.exit(0);
} else {
  console.log(`\n${fails} FAILURE(S)`);
  process.exit(1);
}
