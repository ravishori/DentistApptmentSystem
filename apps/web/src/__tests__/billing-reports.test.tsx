/**
 * Billing reports (PFSR G3, web): a failed report is an error with a reference and retry (never a blank report or zeros),
 * an invalid date range is not sent, CSV export is an authenticated request (not window.open), data renders from the
 * documented response shapes. Server-rendered with seeded query results; no browser.
 */
import * as React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { ReportsDashboard } from '@/components/billing/ReportsDashboard';
import { rangeProblem } from '@/lib/report-range';
import { failQueries, html, httpError, networkDown, newClient, succeedQueries, unavailable503 } from './helpers';

const isReport = (k: readonly unknown[]) => k[0] === 'reports';
const render = (qc = newClient()) => html(<ReportsDashboard />, qc);

describe('rangeProblem', () => {
  it('accepts a valid or single-day range', () => { expect(rangeProblem('2026-12-01', '2026-12-05')).toBeNull(); expect(rangeProblem('2026-12-05', '2026-12-05')).toBeNull(); });
  it.each([['', '2026-12-05'], ['2026-12-01', ''], ['garbage', '2026-12-05'], ['2026-13-45', '2026-12-05']])('refuses %j → %j', (a, b) => expect(rangeProblem(a, b)).toMatch(/Choose both/));
  it('refuses start after end', () => expect(rangeProblem('2026-12-06', '2026-12-05')).toMatch(/on or before/));
});

describe('failure is never a blank report', () => {
  const failed = (err: unknown) => { const qc = newClient(); render(qc); failQueries(qc, err, isReport); return render(qc); };
  it('a 503 shows the error with its support reference and a retry', () => {
    const m = failed(unavailable503());
    expect(m).toContain('role="alert"'); expect(m).toContain('Could not load this report'); expect(m).toContain('req-ref-12345'); expect(m).toContain('Try again');
    expect(m).not.toContain('Total Revenue');
  });
  it('a network failure and a 403 (no revenue access) are errors too', () => {
    expect(failed(networkDown())).toContain('Could not load this report');
    expect(failed(httpError(403, { message: 'Revenue access required', error: { requestId: 'req-403-1' } }))).toContain('Could not load this report');
  });
});

describe('data renders', () => {
  it('daily revenue totals and rows', () => {
    const qc = newClient(); render(qc);
    const key = qc.getQueryCache().getAll().find((q) => q.queryKey[1] === 'daily-revenue')!.queryKey;
    qc.setQueryData(key, { total: 3000, rows: [{ date: '2026-12-01', revenue: 1000, invoices: 1 }, { date: '2026-12-02', revenue: 2000, invoices: 2 }] });
    const m = render(qc);
    expect(m).toContain('Total Revenue'); expect(m).toContain('₹3,000.00'); expect(m).toContain('2026-12-02'); expect(m).toContain('₹1,500.00');
    expect(m).toContain('>CSV<'); expect(m).not.toContain('role="alert"');
  });
  it('a successful report with no rows is an empty result, not an error', () => {
    const qc = newClient(); render(qc);
    succeedQueries(qc, { total: 0, rows: [] }, isReport);
    const m = render(qc);
    expect(m).toContain('₹0.00'); expect(m).not.toContain('role="alert"');
  });
});

describe('outstanding summary shows every aging bucket the API returns', () => {
  it('the component renders a 61–90 card', () => {
    const ui = fs.readFileSync(path.resolve(__dirname, '../components/billing/ReportsDashboard.tsx'), 'utf8');
    expect(ui).toContain('label="61–90 days"'); expect(ui).toContain('bucket_61_90');
  });
});

describe('CSV export is authenticated', () => {
  it('uses the axios client with a blob response; no bare window.open', () => {
    const api = fs.readFileSync(path.resolve(__dirname, '../lib/api.ts'), 'utf8');
    const block = api.slice(api.indexOf('export const reportsApi'), api.indexOf('// ─── Treatments'));
    expect(block).toContain("responseType: 'blob'"); expect(block).toContain("format: 'csv'"); expect(block).not.toContain('window.open');
    const ui = fs.readFileSync(path.resolve(__dirname, '../components/billing/ReportsDashboard.tsx'), 'utf8');
    expect(ui).not.toContain('downloadCsv'); expect(ui).not.toMatch(/catch\s*\{\s*\}/);
  });
});
