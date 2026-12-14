/**
 * Quick-start booking (PFSR D6): the dashboard "New Appointment" button now goes to `/appointments?new=1`, which opens the
 * booking modal, and is offered only to roles that can book. Server-rendered; the page effect that opens the modal and
 * strips the flag is covered by the manual browser check recorded in the tracker, not here (no DOM).
 */
import * as React from 'react';
import DashboardPage from '@/app/(dashboard)/dashboard/page';
import { BOOK_NEW_HREF, BOOK_NEW_PARAM, shouldOpenBooking } from '@/lib/booking-entry';
import { html, newClient } from './helpers';

jest.mock('@/components/layout/header', () => jest.requireActual('@/components/layout/header'));
let mockRole = 'clinic_admin';
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', fullName: 'T', role: mockRole }, tenant: { name: 'C' }, isLoading: false }) }));
afterEach(() => { mockRole = 'clinic_admin'; });

describe('shouldOpenBooking', () => {
  it('opens only for ?new=1 AND a role that can book', () => {
    expect(shouldOpenBooking('1', true)).toBe(true);
    expect(shouldOpenBooking('1', false)).toBe(false);
    for (const v of [null, undefined, '', '0', 'true', 'yes']) expect(shouldOpenBooking(v as never, true)).toBe(false);
  });
  it('the shared href carries exactly that flag', () => {
    expect(BOOK_NEW_HREF).toBe(`/appointments?${BOOK_NEW_PARAM}=1`);
  });
});

describe('dashboard New Appointment entry', () => {
  const render = (role: string) => { mockRole = role; return html(<DashboardPage />, newClient()); };
  it.each(['clinic_admin', 'super_admin', 'receptionist', 'dentist'])('%s gets a link that opens the booking modal', (role) => {
    const m = render(role);
    expect(m).toContain('New Appointment');
    expect(m).toContain(`href="${BOOK_NEW_HREF}"`);
  });
  it('assistant (no appointments:write) is not offered a button the API would refuse', () => {
    const m = render('assistant');
    expect(m).not.toContain('New Appointment');
    expect(m).not.toContain(BOOK_NEW_HREF);
  });
});
