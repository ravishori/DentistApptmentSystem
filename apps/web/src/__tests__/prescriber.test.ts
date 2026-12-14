import { defaultPrescriberId, selectablePrescribers } from '@/lib/prescriber';

const D1 = { id: 'd1', fullName: 'Asha Rao' };
const D2 = { id: 'd2', fullName: 'Ravi Shah' };

describe('prescribing dentist choices (mirror of the API rule)', () => {
  it('a dentist can only choose themselves', () => {
    expect(selectablePrescribers([D1, D2], { id: 'd1', role: 'dentist' })).toEqual([D1]);
  });
  it('a dentist who is not in the list gets no options (the API would refuse any choice)', () => {
    expect(selectablePrescribers([D1, D2], { id: 'x', role: 'dentist' })).toEqual([]);
  });
  it('a clinic admin may choose any listed dentist', () => {
    expect(selectablePrescribers([D1, D2], { id: 'admin', role: 'clinic_admin' })).toEqual([D1, D2]);
  });
  it('no signed-in user → the list is unchanged (the API still enforces access)', () => {
    expect(selectablePrescribers([D1, D2], null)).toEqual([D1, D2]);
  });
});

describe('default prescriber', () => {
  it('is the signed-in user when they are an option', () => {
    expect(defaultPrescriberId([D1, D2], { id: 'd2', role: 'clinic_admin' })).toBe('d2');
    expect(defaultPrescriberId([D1], { id: 'd1', role: 'dentist' })).toBe('d1');
  });
  it('is empty when the signed-in user is not an option, or there is no user (the user must choose)', () => {
    expect(defaultPrescriberId([D1, D2], { id: 'admin', role: 'clinic_admin' })).toBe('');
    expect(defaultPrescriberId([D1], null)).toBe('');
  });
});
