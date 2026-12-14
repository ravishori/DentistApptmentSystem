/**
 * WP-TP-1 frontend. EVIDENCE TYPE: server-rendered markup + pure functions (no DOM events, no real browser, no network).
 * Covers loading / empty / error states, role-aware actions, progress and totals display, and the form validation rules.
 */
import * as React from 'react';
import TreatmentsPage from '@/app/(dashboard)/treatments/page';
import { PlanCard } from '@/components/treatments/plan-card';
import { validateRows } from '@/components/treatments/new-plan-dialog';
import { inr, previewLine, planActions, isTwoDecimalAmount, patientRows } from '@/components/treatments/plan-helpers';
import { navFor } from '@/components/layout/nav-items';
import { hasPermission } from '@/lib/permissions';
import { html, newClient, failQueries, succeedQueries, unavailable503 } from './helpers';

let mockRole = 'dentist';
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', fullName: 'T', role: mockRole }, tenant: { name: 'C' }, isLoading: false }) }));

const item = (o: any = {}) => ({ id: 'i1', description: 'Composite filling', quantity: 3, unitPrice: '1500.50', discountPct: '10.00', lineTotal: '4051.35', status: 'planned', toothNumber: '26', surfaces: ['O'], ...o });
const plan = (o: any = {}) => ({
  id: 'p1', planTitle: 'Upper left restoration', status: 'draft', totalCost: '4501.50', totalDiscount: '450.15', netCost: '4051.35',
  patient: { fullName: 'Asha Rao' }, dentist: { fullName: 'Arjun Demo' }, progress: { completed: 0, total: 1 }, items: [item()], ...o,
});
const renderPage = (role: string, seed?: (qc: ReturnType<typeof newClient>) => void) => {
  mockRole = role; const qc = newClient();
  html(<TreatmentsPage />, qc);                                  // first render registers the query
  seed?.(qc);
  return { qc, m: html(<TreatmentsPage />, qc) };
};
const card = (role: string, p: any) => { mockRole = role; return html(<PlanCard plan={p} canWrite={hasPermission(role, 'plans:write')} />, newClient()); };

describe('page states', () => {
  it('loading: skeletons, no plans, no error and no empty message', () => {
    const { m } = renderPage('dentist');
    expect(m).toContain('data-testid="plans-loading"'); expect(m).not.toContain('No treatment plans yet'); expect(m).not.toContain('role="alert"');
  });
  it('FAILED load: an error with retry, never the empty state', () => {
    const { m } = renderPage('dentist', (qc) => failQueries(qc, unavailable503(), (k) => k[0] === 'treatments'));
    expect(m).toContain('Could not load treatment plans'); expect(m).toContain('role="alert"'); expect(m).not.toContain('No treatment plans yet');
  });
  it('genuinely EMPTY: dentist is invited to create the first plan; receptionist is not', () => {
    const d = renderPage('dentist', (qc) => succeedQueries(qc, [], (k) => k[0] === 'treatments')).m;
    expect(d).toContain('No treatment plans yet'); expect(d).toContain('New Plan');
    const r = renderPage('receptionist', (qc) => succeedQueries(qc, [], (k) => k[0] === 'treatments')).m;
    expect(r).toContain('No treatment plans yet'); expect(r).not.toContain('New Plan'); expect(r).toContain('Plans created by dentists will appear here');
  });
  it('lists plans with the server totals', () => {
    const m = renderPage('dentist', (qc) => succeedQueries(qc, [plan()], (k) => k[0] === 'treatments')).m;
    expect(m).toContain('Upper left restoration'); expect(m).toContain('Asha Rao'); expect(m).toContain('₹4,051.35'); expect(m).toContain('after ₹450.15 discount');
  });
  it('a role without plans:read sees an explanation and no request is registered', () => {
    for (const role of ['assistant', 'super_admin']) {
      const { m, qc } = renderPage(role);
      expect(m).toContain('You do not have access to treatment plans');
      expect(qc.getQueryCache().getAll().every((q) => (q.options as any).enabled === false)).toBe(true);   // the plans query is registered but disabled: no request
    }
  });
  it('the catalog tab exists; only administrators get catalog controls (checked via permissions)', () => {
    const m = renderPage('dentist').m; expect(m).toContain('Procedure catalog');
    expect(hasPermission('clinic_admin', 'catalog:manage')).toBe(true);
    for (const r of ['dentist', 'receptionist', 'assistant']) expect(hasPermission(r, 'catalog:manage')).toBe(false);
  });
});

describe('role-aware actions (the API enforces the same rules)', () => {
  it('dentist on a draft plan: present and cancel', () => {
    const m = card('dentist', plan());
    expect(m).toContain('Present to patient'); expect(m).toContain('Cancel plan');
  });
  it('receptionist and administrator get no action buttons at all', () => {
    for (const role of ['receptionist', 'clinic_admin']) {
      const m = card(role, plan({ status: 'presented' }));
      for (const label of ['Present to patient', 'Record acceptance', 'Cancel plan', 'Back to draft']) expect(m).not.toContain(label);
    }
  });
  it('presented: acceptance is offered; accepted/in_progress: only a reasoned cancel; completed/cancelled: nothing', () => {
    expect(planActions('presented').map((a) => a.to)).toEqual(['accepted', 'draft', 'cancelled']);
    expect(planActions('accepted')).toEqual([{ to: 'cancelled', label: 'Cancel plan', needsReason: true }]);
    expect(planActions('in_progress')).toHaveLength(1);
    expect(planActions('completed')).toEqual([]); expect(planActions('cancelled')).toEqual([]);
  });
  it('accepted plan items: dentist sees Mark done / Edit / Cancel item only on planned items; completed ones show no controls', () => {
    const open = plan({ status: 'accepted', items: [item(), item({ id: 'i2', status: 'completed', completedAt: '2026-12-12T10:00:00Z' })] });
    const m = html(<PlanCardExpanded plan={open} role="dentist" />, newClient());
    expect((m.match(/Mark done/g) ?? []).length).toBe(1); expect((m.match(/Cancel item/g) ?? []).length).toBe(1);
    expect(m).toContain('Completed');
    const ro = html(<PlanCardExpanded plan={open} role="receptionist" />, newClient());
    expect(ro).not.toContain('Mark done'); expect(ro).not.toContain('Edit'); expect(ro).toContain('₹4,051.35');
  });
  it('navigation: plans:read roles are offered Treatments; assistants and super admins are not', () => {
    const has = (r: string) => navFor(r).some((n) => n.label === 'Treatments');
    expect([has('dentist'), has('receptionist'), has('clinic_admin')]).toEqual([true, true, true]);
    expect([has('assistant'), has('super_admin')]).toEqual([false, false]);
  });
});

describe('display and validation helpers', () => {
  it('patient search accepts the real { items } response and a bare array, never throws', () => {
    expect(patientRows({ items: [{ id: 'a' }], total: 1 })).toEqual([{ id: 'a' }]);
    expect(patientRows([{ id: 'b' }])).toEqual([{ id: 'b' }]);
    for (const bad of [undefined, null, {}, { items: 'x' }, 5]) expect(patientRows(bad)).toEqual([]);
  });
  it('shows paise (two decimals), unlike the whole-rupee formatter', () => { expect(inr('1500.5')).toBe('₹1,500.50'); expect(inr('0')).toBe('₹0.00'); expect(inr('abc')).toBe('-'); });
  it('preview uses integer paise with half-up rounding (matches the server)', () => {
    expect(previewLine(3, '1500.50', '10')).toBe(405135);
    expect(previewLine(1, '0.05', '50')).toBe(3);
    expect(previewLine(1, '10.005', '0')).toBeNull(); expect(previewLine(0, '10', '0')).toBeNull(); expect(previewLine(1, '10', '100.01')).toBeNull();
  });
  it('amount rule: at most 2 decimals, no exponent, no negatives', () => {
    for (const ok of ['0', '10', '10.5', '10.55']) expect(isTwoDecimalAmount(ok)).toBe(true);
    for (const bad of ['10.555', '1e5', '-1', '', 'abc', '1,000']) expect(isTwoDecimalAmount(bad)).toBe(false);
  });
  const row = (o: any = {}) => ({ key: 1, procedureId: 'x', description: '', toothNumber: '', quantity: '1', unitPrice: '10.00', discountPct: '0', ...o });
  it('form validation messages', () => {
    expect(validateRows([])).toMatch(/at least one/);
    expect(validateRows([row({ procedureId: '' })])).toMatch(/choose a procedure/);
    expect(validateRows([row({ unitPrice: '10.555' })])).toMatch(/2 decimals/);
    expect(validateRows([row({ quantity: '0' })])).toMatch(/quantity/);
    expect(validateRows([row({ discountPct: '101' })])).toMatch(/discount/);
    expect(validateRows([row()])).toBeNull();
    expect(validateRows([row({ procedureId: '', description: 'Custom' })])).toBeNull();
  });
});

function PlanCardExpanded({ plan: p, role }: { plan: any; role: string }) {
  return <PlanCard plan={p} canWrite={hasPermission(role, 'plans:write')} defaultExpanded />;
}
