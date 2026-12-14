/**
 * Dashboard / clinic statistics: DATE-column comparisons must use UTC calendar dates (never local midnight).
 * Evidence type: unit tests with a recording fake Prisma (no database). A PostgreSQL-backed counterpart is dashboard-calendar-dates.int.spec.ts.
 *
 * Time zones: jest's sandbox cannot switch the process zone at runtime, so the zone-sensitive suite runs in CHILD jest processes
 * that START with TZ set (DASH_TZ_EXPECT names the zone; each child asserts it really ran in that zone). The parent only drives them.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: class { static keys = {}; } }), { virtual: true });

import { spawnSync } from 'child_process';
import { calendarRanges } from '../../common/calendar-date';
import { AnalyticsService, PENDING_APPOINTMENT_STATUSES } from './analytics.service';
import { ClinicService } from '../clinic/clinic.service';

/** zone -> what `new Date(2026, 11, 6, 0, 0, 0)` and `new Date(2026, 11, 6, 23, 59, 59)` are as UTC instants */
const ZONE_FACTS: Record<string, { midnight: string; endOfDay: string; resolved: string }> = {
  'Asia/Kolkata':        { midnight: '2026-12-05T18:30:00.000Z', endOfDay: '2026-12-06T18:29:59.000Z', resolved: 'Asia/Calcutta' },
  'America/Los_Angeles': { midnight: '2026-12-06T08:00:00.000Z', endOfDay: '2026-12-07T07:59:59.000Z', resolved: 'America/Los_Angeles' },
  'Pacific/Kiritimati':  { midnight: '2026-12-05T10:00:00.000Z', endOfDay: '2026-12-06T09:59:59.000Z', resolved: 'Pacific/Kiritimati' },
  'UTC':                 { midnight: '2026-12-06T00:00:00.000Z', endOfDay: '2026-12-06T23:59:59.000Z', resolved: 'UTC' },
};
const EXPECT = process.env.DASH_TZ_EXPECT;

describe('driver: spawns one child jest per time zone (TZ set at process start)', () => {
  it.each(Object.keys(ZONE_FACTS))('%s', (tz) => {
    const r = spawnSync(process.execPath, [require.resolve('jest/bin/jest'), '--runTestsByPath', __filename, '-t', 'ZONECHILD'],
      { env: { ...process.env, TZ: tz, DASH_TZ_EXPECT: tz }, encoding: 'utf8', cwd: process.cwd() });
    const out = `${r.stdout}${r.stderr}`;
    expect(out).toMatch(/Tests:\s+(\d+ skipped, )?\d+ passed/);
    expect(out).not.toMatch(/\d+ failed/);
    expect(r.status).toBe(0);
  }, 60_000);
});

const iso = (d: Date) => d.toISOString();
afterEach(() => { jest.useRealTimers(); });
const zoneSuite = EXPECT ? describe : describe.skip;   // named ZONECHILD below so the driver's own title never matches the child's -t filter

zoneSuite('ZONECHILD', () => {
  const F = ZONE_FACTS[EXPECT ?? 'UTC'];
  const at = (...a: [number, number, number, number?, number?, number?, number?]) => new Date(...(a as [number, number, number]));

  it('really runs in the requested zone', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(F.resolved);
    expect(iso(new Date(2026, 11, 6, 0, 0, 0))).toBe(F.midnight);
    expect(iso(new Date(2026, 11, 6, 23, 59, 59))).toBe(F.endOfDay);
  });

  describe('calendarRanges: UTC calendar dates for the server-local day', () => {
    it('midnight, noon and 23:59:59.999 are the same calendar day', () => {
      for (const d of [new Date(2026, 11, 6, 0, 0, 0, 0), new Date(2026, 11, 6, 12), new Date(2026, 11, 6, 23, 59, 59, 999)]) {
        expect(iso(calendarRanges(d).today)).toBe('2026-12-06T00:00:00.000Z');
      }
    });
    it('the old value (local midnight) hit the PREVIOUS UTC date in zones ahead of UTC; the new value is always the calendar date', () => {
      const midnight = new Date(2026, 11, 6);
      const aheadOfUtc = ['Asia/Kolkata', 'Pacific/Kiritimati'].includes(EXPECT!);
      expect(iso(midnight).slice(0, 10)).toBe(aheadOfUtc ? '2026-12-05' : '2026-12-06');
      expect(iso(calendarRanges(midnight).today)).toBe('2026-12-06T00:00:00.000Z');
    });
    it('month bounds are first-of-month UTC dates', () => {
      const r = calendarRanges(new Date(2026, 11, 15, 10));
      expect([iso(r.prevMonthStart), iso(r.monthStart), iso(r.nextMonthStart)]).toEqual(['2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z']);
    });
    it.each([
      ['1 Jan 00:00:00: previous month rolls back to December of the previous year', at(2027, 0, 1, 0, 0, 0), '2026-12-01', '2027-01-01', '2027-02-01'],
      ['31 Dec 23:59:59: next month rolls forward to January', at(2026, 11, 31, 23, 59, 59), '2026-11-01', '2026-12-01', '2027-01-01'],
      ['1 Dec 00:00:00', at(2026, 11, 1, 0, 0, 0), '2026-11-01', '2026-12-01', '2027-01-01'],
      ['30 Nov 23:59:59', at(2026, 10, 30, 23, 59, 59), '2026-10-01', '2026-11-01', '2026-12-01'],
      ['29 Feb in a leap year', at(2028, 1, 29, 12), '2028-01-01', '2028-02-01', '2028-03-01'],
    ])('%s', (_n, now, prev, cur, next) => {
      const r = calendarRanges(now as Date);
      expect([iso(r.prevMonthStart), iso(r.monthStart), iso(r.nextMonthStart)].map((x) => x.slice(0, 10))).toEqual([prev, cur, next]);
    });
  });

  /** Recording fake: appointment.groupBy serves "today by status" (Date equality) and the 90-day no-show window (range). */
  function fakePrisma(rows: Array<{ clinicId: string; status: string }>, calls: any[]) {
    return {
      payment: { findMany: async () => [], aggregate: async () => ({ _sum: { amount: 0 } }) },
      patient: { count: async () => 0 },
      invoice: { aggregate: async () => ({ _sum: { balanceAmount: 0 } }) },
      appointment: {
        count: async (a: any) => { calls.push({ op: 'count', where: a.where }); return 0; },
        groupBy: async (a: any) => {
          calls.push({ op: 'groupBy', where: a.where });
          if (!(a.where.appointmentDate instanceof Date)) return [];
          const by: Record<string, number> = {};
          rows.filter((r) => r.clinicId === a.where.clinicId).forEach((r) => { by[r.status] = (by[r.status] ?? 0) + 1; });
          return Object.entries(by).map(([status, n]) => ({ status, _count: { id: n } }));
        },
      },
    } as any;
  }
  const summary = async (rows: Array<{ clinicId: string; status: string }>, now: Date, clinic = 'cA', calls: any[] = []) => {
    jest.useFakeTimers().setSystemTime(now);
    return (await new AnalyticsService(fakePrisma(rows, calls)).getDashboardSummary(clinic)) as any;
  };

  describe('AnalyticsService.getDashboardSummary', () => {
    it.each([['start of day', new Date(2026, 11, 6, 0, 0, 1)], ['end of day', new Date(2026, 11, 6, 23, 59, 58)]])(
      '%s: today is queried as 2026-12-06 UTC; month bounds are half-open; previous month is November', async (_n, now) => {
        const calls: any[] = [];
        await summary([], now, 'cA', calls);
        const wheres = calls.map((c) => c.where);
        expect(wheres.some((w) => w.appointmentDate instanceof Date && iso(w.appointmentDate) === '2026-12-06T00:00:00.000Z')).toBe(true);
        const month = wheres.find((w) => w.appointmentDate?.gte && iso(w.appointmentDate.gte) === '2026-12-01T00:00:00.000Z')!;
        expect(iso(month.appointmentDate.lt)).toBe('2027-01-01T00:00:00.000Z');
        const prev = wheres.find((w) => w.appointmentDate?.gte && iso(w.appointmentDate.gte) === '2026-11-01T00:00:00.000Z')!;
        expect(iso(prev.appointmentDate.lt)).toBe('2026-12-01T00:00:00.000Z');
        expect(prev.appointmentDate.lte).toBeUndefined();            // the old 23:59:59-local upper bound is gone
        for (const w of wheres.filter((x) => x.appointmentDate)) expect(w.clinicId).toBe('cA');
      });
    it('1 January: the previous month is December of the previous year and the current month ends 1 Feb', async () => {
      const calls: any[] = [];
      await summary([], new Date(2027, 0, 1, 0, 0, 5), 'cA', calls);
      const wheres = calls.map((c) => c.where);
      const cur = wheres.find((x) => x.appointmentDate?.gte && iso(x.appointmentDate.gte) === '2027-01-01T00:00:00.000Z')!;
      const prev = wheres.find((x) => x.appointmentDate?.gte && iso(x.appointmentDate.gte) === '2026-12-01T00:00:00.000Z')!;
      expect(iso(cur.appointmentDate.lt)).toBe('2027-02-01T00:00:00.000Z');
      expect(iso(prev.appointmentDate.lt)).toBe('2027-01-01T00:00:00.000Z');
    });
    it('completed and pending come from status counts; the total keeps counting every status', async () => {
      const rows = [...Array(2).fill('completed'), ...Array(2).fill('scheduled'), 'confirmed', 'in_progress', 'cancelled', 'no_show', 'rescheduled']
        .map((status) => ({ clinicId: 'cA', status }));
      const out = await summary(rows, new Date(2026, 11, 6, 9));
      expect(out.today).toEqual({ appointments: 9, completed: 2, pending: 4 });   // pending = scheduled 2 + confirmed 1 + in_progress 1
    });
    it('an empty day is zeros, not undefined', async () => {
      expect((await summary([], new Date(2026, 11, 6, 9))).today).toEqual({ appointments: 0, completed: 0, pending: 0 });
    });
    it("clinic isolation: another clinic's rows never reach this clinic's counts", async () => {
      const rows = [{ clinicId: 'cA', status: 'completed' }, { clinicId: 'cB', status: 'completed' }, { clinicId: 'cB', status: 'scheduled' }, { clinicId: 'cB', status: 'scheduled' }];
      const now = new Date(2026, 11, 6, 9);
      expect((await summary(rows, now, 'cA')).today).toEqual({ appointments: 1, completed: 1, pending: 0 });
      expect((await summary(rows, now, 'cB')).today).toEqual({ appointments: 3, completed: 1, pending: 2 });
    });
    it('the pending set is exactly the statuses the day-of-visit workflow can still advance', () => {
      expect([...PENDING_APPOINTMENT_STATUSES]).toEqual(['scheduled', 'confirmed', 'in_progress']);
    });
  });

  describe('ClinicService.getStats', () => {
    it('queries 2026-12-06 UTC at local midnight and at 23:59:59, keeps the cancelled filter and the clinic scope', async () => {
      for (const now of [new Date(2026, 11, 6, 0, 0, 0), new Date(2026, 11, 6, 23, 59, 59)]) {
        jest.useFakeTimers().setSystemTime(now);
        const seen: any[] = [];
        const prisma: any = {
          patient: { count: async () => 3 },
          appointment: { count: async (a: any) => { seen.push(a.where); return 5; } },
          invoice: { aggregate: async () => ({ _count: 0, _sum: { balanceAmount: null } }) },
          user: { count: async () => 4 },
        };
        const out: any = await new ClinicService(prisma, {} as any).getStats('cA');
        expect(seen).toHaveLength(1);
        expect(iso(seen[0].appointmentDate)).toBe('2026-12-06T00:00:00.000Z');
        expect(seen[0].clinicId).toBe('cA');
        expect(seen[0].status).toEqual({ notIn: ['cancelled'] });
        expect(out.todayAppointments).toBe(5);
        jest.useRealTimers();
      }
    });
  });
});
