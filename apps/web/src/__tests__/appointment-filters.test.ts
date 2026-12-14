import { dayListParams, defaultDentistFilter, filterBySearch, truncationNotice, weekParams } from '@/lib/appointment-filters';

describe('params', () => {
  it('day list: date always, status/dentist only when chosen, never a server-side "search"', () => {
    expect(dayListParams({ date: '2026-12-10', status: 'all', dentistId: 'all' })).toEqual({ date: '2026-12-10', status: undefined, dentistId: undefined, limit: 50 });
    const p = dayListParams({ date: '2026-12-10', status: 'confirmed', dentistId: 'd1' });
    expect(p).toMatchObject({ status: 'confirmed', dentistId: 'd1' });
    expect(p).not.toHaveProperty('search');
  });
  it('week: API names startDate/endDate (not dateFrom/dateTo), optional dentist, limit 100 (the API maximum)', () => {
    const p = weekParams({ startDate: '2026-12-07', endDate: '2026-12-13', dentistId: 'd2' });
    expect(p).toEqual({ startDate: '2026-12-07', endDate: '2026-12-13', dentistId: 'd2', limit: 100 });
    expect(p).not.toHaveProperty('dateFrom');
    expect(p).not.toHaveProperty('dateTo');
    expect(weekParams({ startDate: 'a', endDate: 'b', dentistId: 'all' }).dentistId).toBeUndefined();
  });
});

describe('defaultDentistFilter', () => {
  it('a dentist starts on their own column; everyone else on all dentists', () => {
    expect(defaultDentistFilter({ id: 'd1', role: 'dentist' })).toBe('d1');
    for (const role of ['receptionist', 'clinic_admin', 'super_admin', 'assistant']) expect(defaultDentistFilter({ id: 'u', role })).toBe('all');
    expect(defaultDentistFilter(null)).toBe('all');
    expect(defaultDentistFilter({ role: 'dentist' })).toBe('all');
  });
});

describe('filterBySearch', () => {
  const rows = [
    { id: 1, patient: { fullName: 'Riya Sharma', phone: '+919822222222' } },
    { id: 2, patient: { fullName: 'Asha Rao', phone: '+919800000001' } },
    { id: 3, patient: null },
  ];
  it('matches name (any case) and phone fragments', () => {
    expect(filterBySearch(rows, 'RIYA').map((r) => r.id)).toEqual([1]);
    expect(filterBySearch(rows, '0000').map((r) => r.id)).toEqual([2]);
  });
  it('blank returns everything (including rows without a patient); no match returns []', () => {
    expect(filterBySearch(rows, '  ')).toHaveLength(3);
    expect(filterBySearch(rows, 'zzz')).toEqual([]);
    expect(filterBySearch(undefined, 'a')).toEqual([]);
  });
});

import { appointmentDay } from '@/lib/appointment-filters';
describe('appointmentDay (week grid placement)', () => {
  it('reads the API field appointmentDate as a local calendar day, without a timezone shift', () => {
    const d = appointmentDay({ appointmentDate: '2026-12-10T00:00:00.000Z' })!;
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([2026, 12, 10]);
  });
  it('still accepts the old `date` field; a row with no usable date returns null instead of crashing', () => {
    expect(appointmentDay({ date: '2026-01-02' })!.getDate()).toBe(2);
    for (const bad of [{}, { appointmentDate: null }, { appointmentDate: 'garbage' }, null, undefined]) expect(appointmentDay(bad as never)).toBeNull();
  });
});

describe('truncationNotice', () => {
  it('says so only when the API holds more than was returned', () => {
    expect(truncationNotice(100, 137)).toBe('Showing the first 100 of 137 appointments.');
    expect(truncationNotice(5, 5)).toBeNull();
    expect(truncationNotice(0, 0)).toBeNull();
  });
});
