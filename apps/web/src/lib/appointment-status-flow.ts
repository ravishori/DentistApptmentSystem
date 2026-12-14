/**
 * One status change, as a plain async function the page, the row/detail actions and the no-show dialog all share (and the
 * tests drive directly: web jest runs in node, so click-level DOM tests are not available). The API is the authority: a
 * refusal (invalid transition, 409 conflict, 403, 404) comes back as `{ ok:false, message }` and the lists are re-read so the
 * screen shows the appointment's real state.
 */
import { describeApiError } from './api-error';

/** Lists/summaries that show an appointment's status. */
export const STATUS_QUERY_KEYS = ['appointments', 'appointments-week', 'dashboard-stats'] as const;
/** After a refusal the status may have changed elsewhere (another user, another tab): re-read the lists. */
export const REFUSAL_REFRESH_KEYS = ['appointments', 'appointments-week'] as const;

export type StatusOutcome = { ok: true } | { ok: false; message: string };

export async function applyStatusChange(
  deps: { update: (id: string, dto: { status: string }) => Promise<unknown>; invalidate: (key: string) => unknown },
  id: string, status: string, failureFallback = 'Failed to update status',
): Promise<StatusOutcome> {
  try {
    await deps.update(id, { status });
  } catch (e) {
    for (const k of REFUSAL_REFRESH_KEYS) deps.invalidate(k);
    return { ok: false, message: describeApiError(e, failureFallback) };
  }
  for (const k of STATUS_QUERY_KEYS) deps.invalidate(k);
  return { ok: true };
}
