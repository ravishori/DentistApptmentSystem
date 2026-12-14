/**
 * Protected dashboard layout (M2): the server render AND the first client render are the neutral loading state, so no
 * hydration mismatch and no protected child (hence no analytics/revenue query) mounts before the session is resolved.
 */
import * as React from 'react';
import Layout from '@/app/(dashboard)/layout';
import { html, newClient } from './helpers';

let mockToken: string | null = 'tok';
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/components/layout/sidebar', () => ({ Sidebar: () => require('react').createElement('nav', null, 'SIDEBAR') }));
jest.mock('@/components/layout/command-palette', () => ({ CommandPalette: () => null }));
jest.mock('@/lib/auth', () => ({ useAuth: (sel?: (s: unknown) => unknown) => (sel ? sel({ accessToken: mockToken }) : { accessToken: mockToken }) }));
afterEach(() => { mockToken = 'tok'; });

const render = () => html(<Layout><div>PROTECTED-CHILD</div></Layout>, newClient());

describe('protected layout', () => {
  it('first render with a stored session is still the loading state (session trusted only after mount)', () => {
    const m = render();
    expect(m).toContain('role="status"');
    expect(m).toContain('aria-busy="true"');
    expect(m).not.toContain('PROTECTED-CHILD');
    expect(m).not.toContain('SIDEBAR');
  });
  it('signed out: loading state only, never the children', () => {
    mockToken = null;
    const m = render();
    expect(m).toContain('aria-busy="true"');
    expect(m).not.toContain('PROTECTED-CHILD');
  });
});
