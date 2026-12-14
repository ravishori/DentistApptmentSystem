/**
 * O-8: a 403/404 on a refetch must remove previously cached sensitive data. Uses the app's REAL client factory (createAppQueryClient,
 * the same one <Providers> mounts) with a real QueryObserver (what useQuery subscribes through) and the real ErrorState component.
 * Server rendering only (no DOM in this suite), so "what the user sees" is the markup rendered from the live cache.
 */
import * as React from 'react';
import { QueryObserver, useQuery } from '@tanstack/react-query';
import { createAppQueryClient } from '@/lib/query-client';
import { ErrorState } from '@/components/ui/error-state';
import { html, httpError } from './helpers';

const SECRET = 'RX-SECRET-Amoxicillin-for-Asha';
const KEY = ['prescriptions', 'p1'] as const;

function Page() {
  const q = useQuery({ queryKey: KEY, queryFn: async () => ({ items: [{ medicine: SECRET }] }), retryOnMount: false, refetchOnMount: false });   // SSR snapshot of the live cache (no refetch)
  if (q.data === undefined && q.isError) return <ErrorState title="Could not load prescriptions" error={q.error} />;
  return <ul>{(q.data?.items ?? []).map((i: any) => <li key={i.medicine}>{i.medicine}</li>)}</ul>;
}

async function scenario(status: number) {
  const qc = createAppQueryClient();
  let fail = false;
  const queryFn = async () => { if (fail) throw httpError(status); return { items: [{ medicine: SECRET }] }; };
  const observer = new QueryObserver(qc, { queryKey: KEY, queryFn, staleTime: 0 });
  const unsub = observer.subscribe(() => undefined);
  await observer.refetch();                                            // 1. a successful query populates the cache
  expect(qc.getQueryData(KEY)).toEqual({ items: [{ medicine: SECRET }] });
  expect(html(<Page />, qc)).toContain(SECRET);
  fail = true; await observer.refetch();                               // 2. the refetch is refused
  return { qc, observer, unsub };
}

describe.each([403, 404])('refetch refused with %i', (status) => {
  it('removes the cached data, exposes the error, and shows the error state instead of the record', async () => {
    const { qc, observer, unsub } = await scenario(status);
    expect(qc.getQueryData(KEY)).toBeUndefined();
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(observer.getCurrentResult().isError).toBe(true);
    const out = html(<Page />, qc);
    expect(out).not.toContain(SECRET);
    expect(out).toContain('Could not load prescriptions');
    unsub();
  });

  it('unauthorised data does not reappear on later renders or on a window-less re-subscribe', async () => {
    const { qc, unsub } = await scenario(status);
    for (let i = 0; i < 3; i++) expect(html(<Page />, qc)).not.toContain(SECRET);
    const again = new QueryObserver(qc, { queryKey: KEY, queryFn: async () => { throw httpError(status); }, staleTime: 0 });
    const u2 = again.subscribe(() => undefined); await again.refetch();
    expect(again.getCurrentResult().data).toBeUndefined();
    expect(html(<Page />, qc)).not.toContain(SECRET);
    u2(); unsub();
  });
});

it('a transient 500 keeps the last good data (only authorization decisions drop it)', async () => {
  const qc = createAppQueryClient(); let fail = false;
  const observer = new QueryObserver(qc, { queryKey: KEY, queryFn: async () => { if (fail) throw httpError(500); return { items: [{ medicine: 'kept' }] }; }, staleTime: 0, retry: false });
  const unsub = observer.subscribe(() => undefined);
  await observer.refetch(); fail = true; await observer.refetch();
  expect(qc.getQueryData(KEY)).toEqual({ items: [{ medicine: 'kept' }] });
  unsub();
});

describe('isAuthzFailure (also used by DocumentGallery to empty its list)', () => {
  const { isAuthzFailure } = jest.requireActual('@/lib/api-error');
  it('is true only for 403 and 404', () => {
    expect([403, 404].map((s) => isAuthzFailure(httpError(s)))).toEqual([true, true]);
    expect([400, 401, 429, 500, 503].map((s) => isAuthzFailure(httpError(s)))).toEqual([false, false, false, false, false]);
    expect(isAuthzFailure(new Error('boom'))).toBe(false);
  });
});
