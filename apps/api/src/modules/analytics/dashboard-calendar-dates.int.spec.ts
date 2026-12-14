/**
 * Real-PostgreSQL test: dashboard and clinic "today"/month appointment counts against a DATE column.
 * Skipped unless TEST_DATABASE_URL is set. Writes rows: use ONLY a disposable database on 127.0.0.1:55432 (never port 5432, never dentalease_db).
 * Expected values come from plain date strings, not from the code under test.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: class { static keys = {}; } }), { virtual: true });

import { PrismaClient } from '@prisma/client';
import { AnalyticsService } from './analytics.service';
import { ClinicService } from '../clinic/clinic.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
describeTargetGuard();

const p2 = (n: number) => String(n).padStart(2, '0');
/** server-local calendar date shifted by `days`, as YYYY-MM-DD (independent of calendar-date.ts) */
const ymd = (days: number) => { const n = new Date(); const x = new Date(n.getFullYear(), n.getMonth(), n.getDate() + days, 12); return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`; };

d('Dashboard calendar-date counts on PostgreSQL', () => {
  let prisma: PrismaClient; const tag = Date.now().toString(36); let A: string, B: string; let dentistA: string, dentistB: string, patA: string, patB: string;

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    const mk = (s: string) => prisma.clinic.create({ data: { name: s + tag, slug: s + tag, email: `${s}${tag}@dash.test` } as any });
    A = (await mk('da')).id; B = (await mk('db')).id;
    const mkUser = async (s: string, clinicId: string) => (await prisma.user.create({ data: { clinicId, email: `${s}${tag}@dash.test`, passwordHash: 'x', fullName: s, role: 'dentist' } as any })).id;
    dentistA = await mkUser('dena', A); dentistB = await mkUser('denb', B);
    const mkPat = async (s: string, clinicId: string) => (await prisma.patient.create({ data: { clinicId, patientCode: `${s}-${tag}`, fullName: `P ${s}`, phone: `+9100000${s === 'a' ? 1 : 2}000` } as any })).id;
    patA = await mkPat('a', A); patB = await mkPat('b', B);
  });
  afterAll(async () => { if (prisma) await prisma.$disconnect(); });

  const appt = (clinicId: string, dentistId: string, patientId: string, date: string, status: string, n: number) => prisma.appointment.create({ data: {
    clinicId, dentistId, patientId, appointmentDate: new Date(date), startTime: `${p2(8 + n)}:00:00`, endTime: `${p2(8 + n)}:30:00`, status,
  } as any });

  it('counts exactly the server-local calendar day, with completed/pending, month bounds and clinic isolation', async () => {
    const today = ymd(0);
    const monthPrefix = today.slice(0, 7);
    // clinic A: today = 2 completed + 2 scheduled + 1 confirmed + 1 in_progress + 1 cancelled + 1 no_show; neighbours on both sides
    let n = 0;
    for (const st of ['completed', 'completed', 'scheduled', 'scheduled', 'confirmed', 'in_progress', 'cancelled', 'no_show']) await appt(A, dentistA, patA, today, st, n++);
    await appt(A, dentistA, patA, ymd(-1), 'completed', n++);          // yesterday: must not count as today
    await appt(A, dentistA, patA, ymd(1), 'scheduled', n++);           // tomorrow: must not count as today
    // month-edge rows (independent expectations by YYYY-MM prefix)
    const firstThis = `${monthPrefix}-01`; const lastPrev = ymd(-Number(today.slice(8)));   // last day of previous month
    if (firstThis !== today) await appt(A, dentistA, patA, firstThis, 'scheduled', n++);   // (on the 1st it IS today: already counted)
    await appt(A, dentistA, patA, lastPrev, 'scheduled', n++);
    const prevPrefix = lastPrev.slice(0, 7);
    // clinic B: noise that would be unmistakable if it leaked
    for (let i = 0; i < 7; i++) await appt(B, dentistB, patB, today, 'completed', i);

    const svc = new AnalyticsService(prisma as any);
    const out: any = await svc.getDashboardSummary(A);
    expect(out.today).toEqual({ appointments: 8, completed: 2, pending: 4 });
    const outB: any = await svc.getDashboardSummary(B);
    expect(outB.today).toEqual({ appointments: 7, completed: 7, pending: 0 });

    // expected month counts from raw SQL on the same rows, using string prefixes (not the service's bounds)
    const q = async (clinic: string, prefix: string) => Number((await prisma.$queryRawUnsafe<any[]>(`select count(*)::int c from appointments where clinic_id=$1::uuid and to_char(appointment_date,'YYYY-MM')=$2`, clinic, prefix))[0].c);
    expect(out.thisMonth.appointments).toBe(await q(A, monthPrefix));
    const prevCount = await q(A, prevPrefix);
    expect(prevCount).toBeGreaterThanOrEqual(1);                        // the last-of-previous-month row is in the previous month, not this one
    // growth = (cur - prev) / prev
    expect(out.thisMonth.appointmentGrowth).toBe(Math.round(((await q(A, monthPrefix)) - prevCount) / prevCount * 100));

    const stats: any = await new ClinicService(prisma as any, {} as any).getStats(A);
    expect(stats.todayAppointments).toBe(7);                            // cancelled excluded by existing rule: 8 today minus 1 cancelled
    expect(((await new ClinicService(prisma as any, {} as any).getStats(B)) as any).todayAppointments).toBe(7);
  });
});
