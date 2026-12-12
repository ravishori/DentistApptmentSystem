/**
 * Dashboard "Today's Schedule" scope. A signed-in dentist sees their own day; every other role keeps the clinic-wide list.
 * `dentistId` here is only a convenience: since R2-01b the API itself confines a dentist to their own appointments
 * (the query ignores any other dentistId), and clinic-wide roles keep the clinic list.
 */
export const SCHEDULE_LIMIT = 8;

export interface ScheduleUser { id?: string | null; role?: string | null }

export type SchedulePlan =
  | { kind: 'pending' }                       // identity not known yet: send nothing
  | { kind: 'missing-dentist'; title: string } // a dentist account without an id: never fall back to the clinic list
  | { kind: 'run'; title: string; scope: string; params: { date: string; limit: number; dentistId?: string }; personal: boolean };

export function schedulePlan(user: ScheduleUser | null | undefined, date: string, tenantId?: string | null): SchedulePlan {
  if (!user || !user.role) return { kind: 'pending' };
  if (user.role === 'dentist') {
    if (!user.id) return { kind: 'missing-dentist', title: 'My Schedule' };
    return { kind: 'run', title: 'My Schedule', scope: user.id, personal: true, params: { date, limit: SCHEDULE_LIMIT, dentistId: user.id } };
  }
  return { kind: 'run', title: "Today's Schedule", scope: `clinic:${tenantId ?? '-'}`, personal: false, params: { date, limit: SCHEDULE_LIMIT } };
}

/** "Showing 8 of N appointments" when the API holds more than the card shows. */
export function scheduleNotice(shown: number, total: number | undefined): string | null {
  return typeof total === 'number' && total > shown ? `Showing ${shown} of ${total} appointments` : null;
}
