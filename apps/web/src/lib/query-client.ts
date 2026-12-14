import { QueryCache, QueryClient, type DefaultOptions } from '@tanstack/react-query';
import { isAuthzFailure, shouldRetryQuery } from '@/lib/api-error';

/**
 * The app's QueryClient configuration. Retry only transient failures (network, timeout, 5xx, 429), at most twice; never 4xx. Mutations are
 * NEVER retried automatically (a repeated POST could duplicate a booking or a payment).
 * R2-01d / O-8: an authorization failure (403/404) on a refetch drops the previously cached data, so a record the user may no longer see
 * is never shown again from cache; the page falls back to its error state. The backend stays the authority; this only stops stale display.
 */
export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => { if (isAuthzFailure(error)) query.setState({ ...query.state, data: undefined }); },
    }),
    defaultOptions: { queries: { staleTime: 30_000, retry: shouldRetryQuery, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
}

/**
 * The app's single QueryClient (registered by <Providers>), reachable from the auth store.
 * Cached query data belongs to ONE signed-in session. Sign-out and sign-in are client-side navigations (no page reload), so the
 * cache would otherwise survive into the next user's session and show them the previous user's data until a refetch lands.
 *
 * While signed out, queries that do not state their own `enabled` are switched off (a default), so components still mounted
 * during the navigation to /login cannot refetch the just-cleared data without credentials (a 401 there would hard-redirect).
 */
let active: QueryClient | null = null;
let baseline: DefaultOptions = {};

export function registerQueryClient(client: QueryClient): QueryClient {
  if (active === client) return client;   // idempotent: never capture the signed-out (gated) defaults as the baseline
  active = client;
  baseline = client.getDefaultOptions();
  return client;
}

function discardEverything(client: QueryClient) {
  void client.cancelQueries();   // in-flight fetches are cancelled: their late results are discarded, never written into a cache entry
  client.clear();                // every query and mutation removed
}

/** Sign-out: drop everything cached and stop un-gated queries from running until the next sign-in. */
export function closeQuerySession(): void {
  if (!active) return;
  discardEverything(active);
  active.setDefaultOptions({ ...baseline, queries: { ...baseline.queries, enabled: false } });
}

/** Successful sign-in: start from an empty cache with normal query behaviour, before the new identity is visible. */
export function openQuerySession(): void {
  if (!active) return;
  discardEverything(active);
  active.setDefaultOptions(baseline);
}
