/**
 * Who can be chosen as the prescribing dentist. Mirrors the API rule (PrescriptionsService.create): a `dentist` can only
 * issue a prescription in their own name; a clinic admin may choose any listed dentist. The API enforces this; the UI
 * just stops offering a choice that would be refused.
 */
export interface PrescriberOption { id: string; fullName: string }
export interface PrescriberUser { id: string; role: string }

export function selectablePrescribers<T extends PrescriberOption>(dentists: T[], user: PrescriberUser | null | undefined): T[] {
  if (user?.role === 'dentist') return dentists.filter((d) => d.id === user.id);
  return dentists;
}

/** The signed-in user when they are an available prescriber, otherwise nothing (the user must choose). */
export function defaultPrescriberId(options: PrescriberOption[], user: PrescriberUser | null | undefined): string {
  return user && options.some((d) => d.id === user.id) ? user.id : '';
}
