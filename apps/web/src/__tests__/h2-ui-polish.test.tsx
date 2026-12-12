/**
 * H2 browser findings: UI polish. EVIDENCE TYPE: server-rendered markup and pure functions (no DOM, no clicks, no real viewport).
 * The 406px layout is asserted through the classes that make it work; real rendering was checked separately in a browser.
 */
import * as React from 'react';
import { formatDentist } from '@/lib/utils';
import { PrescriptionPreview } from '@/components/prescriptions/PrescriptionPreview';
import { ToothModal } from '@/components/dental-chart/ToothModal';
import { navFor } from '@/components/layout/nav-items';
import { html, newClient } from './helpers';

jest.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', fullName: 'X', role: 'dentist' }, tenant: { name: 'C' }, isLoading: false }) }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'p1' }), usePathname: () => '/', useRouter: () => ({ push: jest.fn() }), useSearchParams: () => new URLSearchParams('') }));

describe('prescriber labels: no doubled title', () => {
  it.each([
    ['Arjun Demo', 'Dr. Arjun Demo'], ['Dr. Arjun Demo', 'Dr. Arjun Demo'], ['Dr Arjun Demo', 'Dr Arjun Demo'], ['dr. arjun', 'dr. arjun'],
    ['  Dr. Arjun  ', 'Dr. Arjun'], ['Drake Ross', 'Dr. Drake Ross'], ['', 'Dentist'], [null, 'Dentist'], [undefined, 'Dentist'],
  ])('%j -> %j', (name, out) => expect(formatDentist(name as any)).toBe(out));
  const rx = (name: string) => ({ id: 'rx-12345678', createdAt: '2026-12-06T00:00:00.000Z', dentist: { fullName: name }, items: [], visitId: null });
  it('the prescription preview never renders "Dr. Dr."', () => {
    for (const name of ['Dr. Arjun Demo', 'Arjun Demo']) {
      const m = html(<PrescriptionPreview patientId="p1" prescription={rx(name)} />, newClient());
      expect(m).not.toMatch(/Dr\.\s*(<!-- -->)?\s*Dr\./); expect(m).toContain('Dr. Arjun Demo');
    }
  });
});

describe('Treatments navigation follows plans:read (WP-TP-1)', () => {
  const has = (role?: string | null) => navFor(role).some((n) => n.label === 'Treatments');
  it('dentists, receptionists and clinic administrators are offered it; nobody else', () => {
    for (const r of ['dentist', 'receptionist', 'clinic_admin']) expect(has(r)).toBe(true);
    for (const r of ['assistant', 'super_admin', 'mystery', '', null, undefined]) expect(has(r as any)).toBe(false);
  });
});

describe('tooth dialog at narrow widths', () => {
  const tooth = { id: 't16', fdiNumber: 16, condition: 'healthy', affectedSurfaces: [], notes: '', history: [] } as any;
  const m = html(<ToothModal tooth={tooth} onClose={() => undefined} onSave={async () => undefined} />, newClient());
  it('the card is height-bounded and a column, the body scrolls, header and footer do not shrink', () => {
    expect(m).toContain('max-h-[calc(100dvh-2rem)]'); expect(m).toContain('flex-col');
    expect(m).toMatch(/overflow-y-auto min-h-0/);
    expect((m.match(/shrink-0/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
  it('Save and Cancel are present and the condition grid has a 3-column narrow layout', () => {
    expect(m).toContain('>Save<'); expect(m).toContain('>Cancel<'); expect(m).toContain('grid-cols-3 sm:grid-cols-4');
  });
});
