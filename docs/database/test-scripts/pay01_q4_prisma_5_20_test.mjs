// PAY-01 Q4 — Prisma 5.20.0 (exact) integration test
process.env.DATABASE_URL =
  "postgresql://postgres@127.0.0.1:55432/dentalease_q4_test?schema=public";

const { PrismaClient } = await import("@prisma/client");
const prisma = new PrismaClient();

let fails = 0;
function expect(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(ok ? "PASS" : "FAIL", name, "got", got, "want", want);
  if (!ok) fails++;
}

try {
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

  const r1 = await alloc(prisma, clinicA, year);
  const r2 = await alloc(prisma, clinicA, year);
  const r3 = await alloc(prisma, clinicA, year);
  expect("T1-seq1", Number(r1[0].allocated_seq), 1);
  expect("T1-seq2", Number(r2[0].allocated_seq), 2);
  expect("T1-seq3", Number(r3[0].allocated_seq), 3);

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

  const r4 = await alloc(prisma, clinicB, 2027);
  expect("T3-freshClinicYear", Number(r4[0].allocated_seq), 1);

  const r5 = await alloc(prisma, clinicA, year);
  expect("T4-resumeAtFour", Number(r5[0].allocated_seq), 4);

  const concurrent = await Promise.all(
    Array.from({ length: 10 }, () => alloc(prisma, clinicA, year))
  );
  const seqs = concurrent.map((r) => Number(r[0].allocated_seq)).sort((a, b) => a - b);
  expect("T5-tenConcurrent", seqs, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  const final = await prisma.$queryRaw`
    SELECT next_seq FROM clinic_invoice_counters
     WHERE clinic_id = ${clinicA}::uuid AND year = ${year}`;
  expect("T5-finalNextSeq", Number(final[0].next_seq), 15);

  await prisma.$executeRawUnsafe(`DROP TABLE clinic_invoice_counters`);
} catch (e) {
  console.error("UNEXPECTED ERROR:", e);
  fails++;
} finally {
  await prisma.$disconnect();
}

if (fails === 0) {
  console.log("\nALL PRISMA 5.20.0 CHECKS PASS");
  process.exit(0);
} else {
  console.log(`\n${fails} FAILURE(S)`);
  process.exit(1);
}
