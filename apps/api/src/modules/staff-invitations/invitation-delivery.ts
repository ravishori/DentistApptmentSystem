/**
 * Delivery seam for invitations. Phase 2 binds MailInvitationDelivery (mail module) in StaffInvitationsModule; `NoopInvitationDelivery` remains for tests.
 * The token lifecycle does not change.
 * The plaintext token exists only in memory, between generation and this call; it is never stored, logged or audited.
 */
export interface InvitationMessage {
  clinicId: string; clinicName: string; userId: string; to: string; fullName: string; role: string; token: string; expiresAt: Date;
}
export abstract class InvitationDelivery {
  /** `queued` = handed to a transport (not "delivered"). Must not throw for ordinary transport failures. */
  abstract send(message: InvitationMessage): Promise<{ queued: boolean }>;
}
export class NoopInvitationDelivery extends InvitationDelivery {
  async send(): Promise<{ queued: boolean }> { return { queued: false }; }
}
