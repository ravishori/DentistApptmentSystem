import { ConflictException, Inject, Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { AuditAction, Prisma, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { errText } from '../../common/observability/redaction';
import { InvitationDelivery } from './invitation-delivery';
import { generateInvitationToken, hashesEqual, hashInvitationToken, INVITATION_TTL_MS, looksLikeToken } from './invitation-token';
import { validatePassword } from './password-policy';

/** One message for every way an invitation can be unusable (unknown, malformed, expired, consumed, revoked, user no longer pending). */
export const INVITATION_INVALID = 'This invitation is invalid or has expired';
export interface RequestContext { ip?: string; userAgent?: string }
export interface StaffInput { fullName: string; email: string; phone: string; role: UserRole | string; specialization?: string }

class InvitationRejected extends Error {}

const SAFE_USER = { id: true, fullName: true, role: true, email: true, specialization: true } as const;

/**
 * E1 Phase 1: staff profiles are created PENDING (activated_at NULL, empty password hash: they cannot sign in) together with a
 * single-use invitation; the staff member activates the account by choosing a password with the invitation token.
 * Trust model: clinic and role always come from database rows (the admin's token on creation, the invited user's row on
 * acceptance); the acceptance request carries only the token and the password.
 */
@Injectable()
export class StaffInvitationsService {
  private readonly log = new Logger(StaffInvitationsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    @Inject(InvitationDelivery) private readonly delivery: InvitationDelivery,
  ) {}

  // ── admin side ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** Creates the pending staff profile and its invitation in ONE transaction (both or neither). */
  async createStaff(clinicId: string, actorId: string, input: StaffInput, ctx: RequestContext = {}) {
    const exists = await this.prisma.user.findFirst({ where: { clinicId, email: input.email }, select: { id: true } });
    if (exists) throw new ConflictException('A staff member with this email already exists in this clinic');

    const token = generateInvitationToken(); const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { clinicId, fullName: input.fullName, email: input.email, phone: input.phone, role: input.role as UserRole,
                specialization: input.specialization, passwordHash: '', isActive: true, activatedAt: null },
        select: SAFE_USER,
      });
      const inv = await tx.staffInvitation.create({
        data: { clinicId, userId: user.id, tokenHash: hashInvitationToken(token), expiresAt, createdById: actorId, sendCount: 0 },     // D3: counted only when the transport accepts the send (recordSend)
        select: { id: true },
      });
      await this.audit(tx, 'staff.invited', AuditAction.create, { clinicId, actorId, invitationId: inv.id, userId: user.id, ctx, extra: { role: user.role } });
      return { user, invitationId: inv.id };
    });
    const emailAccepted = await this.deliver(clinicId, created.user, token, expiresAt);
    const sendCount = await this.recordSend(clinicId, created.user.id, emailAccepted, 0);
    return { ...created.user, invitation: { id: created.invitationId, status: 'pending', expiresAt, emailAccepted, sendCount } };
  }

  /**
   * Revokes any open invitation of a PENDING user of the caller's clinic and issues a replacement (never two valid at once).
   * D5: the "still pending" check is made INSIDE the transaction under a row lock on the user (SELECT ... FOR UPDATE), and acceptance takes the
   * same lock first. Concurrent resend/accept therefore serialise: if the acceptance commits first, the re-check under the lock finds the
   * user activated and the resend is refused (404); if the resend commits first, the acceptance's claim of the revoked token fails.
   * D3: the replacement inherits the running send total; it grows only when the transport accepts the new message.
   */
  async resend(clinicId: string, actorId: string, userId: string, ctx: RequestContext = {}) {
    const token = generateInvitationToken(); const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
    let issued: { invitationId: string; user: { id: string; fullName: string; role: string; email: string; specialization: string | null }; carried: number };
    try {
      issued = await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${userId}::uuid AND clinic_id = ${clinicId}::uuid AND is_active = true AND activated_at IS NULL FOR UPDATE`;
        if (locked.length !== 1) throw new NotFoundException('No pending staff member found');
        const user = await tx.user.findFirstOrThrow({ where: { id: userId, clinicId }, select: SAFE_USER });
        const prior = await tx.staffInvitation.findFirst({ where: { userId, clinicId }, orderBy: { createdAt: 'desc' }, select: { sendCount: true } });
        await tx.staffInvitation.updateMany({ where: { userId, clinicId, consumedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
        const carried = prior?.sendCount ?? 0;
        const inv = await tx.staffInvitation.create({
          data: { clinicId, userId, tokenHash: hashInvitationToken(token), expiresAt, createdById: actorId, sendCount: carried },
          select: { id: true },
        });
        await this.audit(tx, 'invitation.resent', AuditAction.update, { clinicId, actorId, invitationId: inv.id, userId, ctx });
        return { invitationId: inv.id, user, carried };
      });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') throw new ConflictException('Another resend is in progress; try again');
      throw e;
    }
    const emailAccepted = await this.deliver(clinicId, issued.user, token, expiresAt);
    const sendCount = await this.recordSend(clinicId, userId, emailAccepted, issued.carried);
    return { userId, invitation: { id: issued.invitationId, status: 'pending', expiresAt, emailAccepted, sendCount } };
  }

  /** Revokes the open invitation of a user of the caller's clinic. Touches no user row and no session. */
  async revoke(clinicId: string, actorId: string, userId: string, ctx: RequestContext = {}) {
    const result = await this.prisma.$transaction(async (tx) => {
      const open = await tx.staffInvitation.findFirst({ where: { userId, clinicId, consumedAt: null, revokedAt: null }, select: { id: true } });
      if (!open) return null;
      const r = await tx.staffInvitation.updateMany({ where: { id: open.id, clinicId, consumedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
      if (r.count !== 1) return null;
      await this.audit(tx, 'invitation.revoked', AuditAction.update, { clinicId, actorId, invitationId: open.id, userId, ctx });
      return open.id;
    });
    if (!result) throw new NotFoundException('No open invitation found');
    return { userId, revoked: true };
  }

  /** Read-only staff roster for the admin UI: safe columns plus the status of the LATEST invitation. Clinic-scoped; no tokens/hashes. */
  async listStaff(clinicId: string) {
    const users = await this.prisma.user.findMany({
      where: { clinicId },
      select: {
        id: true, fullName: true, email: true, role: true, isActive: true, activatedAt: true, createdAt: true,
        staffInvitations: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, expiresAt: true, consumedAt: true, revokedAt: true, lastSentAt: true, sendCount: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const now = new Date();
    return users.map(({ staffInvitations, ...u }) => {
      const i = staffInvitations[0];
      const status = !i ? 'none' : i.consumedAt ? 'accepted' : i.revokedAt ? 'revoked' : i.expiresAt <= now ? 'expired' : 'pending';
      return { ...u, accountState: u.activatedAt ? 'active' : 'pending', invitation: i ? { status, expiresAt: i.expiresAt, lastSentAt: i.lastSentAt, sendCount: i.sendCount } : null };
    });
  }

  // ── public side ─────────────────────────────────────────────────────────────────────────────────────────────────

  /** Safe, read-only information for the accept page. Never consumes the invitation. */
  async lookup(token: string) {
    const inv = await this.findUsable(token);
    if (!inv) throw new NotFoundException(INVITATION_INVALID);
    return { clinicName: inv.clinic.name, role: inv.user.role, fullName: inv.user.fullName, expiresAt: inv.expiresAt };
  }

  /**
   * Activates the account: the conditional claim of the invitation, the password and activated_at are ONE transaction; sessions are
   * issued only after it commits. Concurrent acceptance: exactly one request sees count 1.
   */
  async accept(token: string, password: string, ctx: RequestContext = {}) {
    const early = validatePassword(password);                       // token-independent rules first: nothing about the token is revealed
    if (early) throw new BadRequestException(early);

    const inv = await this.findUsable(token);
    if (!inv) { await this.acceptFailed(null, ctx); throw new NotFoundException(INVITATION_INVALID); }
    const rule = validatePassword(password, inv.user.email);        // e-mail rule needs the (valid) invitation's user; nothing is consumed on failure
    if (rule) throw new BadRequestException(rule);

    const passwordHash = await bcrypt.hash(password, 12);           // outside the transaction (slow)
    const tokenHash = hashInvitationToken(token);
    let user;
    try {
      user = await this.prisma.$transaction(async (tx) => {
        // Same lock, same order as resend() (user row first), so the two can never interleave or deadlock. Re-checked under the lock.
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${inv.userId}::uuid AND clinic_id = ${inv.clinicId}::uuid AND is_active = true AND activated_at IS NULL FOR UPDATE`;
        if (locked.length !== 1) throw new InvitationRejected();
        const won = await tx.staffInvitation.updateMany({
          where: { tokenHash, consumedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
          data:  { consumedAt: new Date() },
        });
        if (won.count !== 1) throw new InvitationRejected();
        // Clinic and role come from the invited user's row, never from the request. Only a pending, enabled account can be activated.
        const act = await tx.user.updateMany({
          where: { id: inv.userId, clinicId: inv.clinicId, isActive: true, activatedAt: null },
          data:  { passwordHash, activatedAt: new Date(), emailVerified: true, failedLoginCount: 0, lockedUntil: null },
        });
        if (act.count !== 1) throw new InvitationRejected();
        await this.audit(tx, 'invitation.accepted', AuditAction.update, { clinicId: inv.clinicId, actorId: inv.userId, invitationId: inv.id, userId: inv.userId, ctx });
        return tx.user.findFirstOrThrow({ where: { id: inv.userId, clinicId: inv.clinicId }, include: { clinic: true } });
      });
    } catch (e) {
      if (e instanceof InvitationRejected) { await this.acceptFailed(inv, ctx); throw new NotFoundException(INVITATION_INVALID); }
      throw e;
    }
    return this.auth.issueSession(user, user.clinic);
  }

  // ── internals ───────────────────────────────────────────────────────────────────────────────────────────────────

  /** The invitation for `token` if it is open (not consumed, revoked or expired) and its user is still pending and enabled; else null. */
  private async findUsable(token: unknown) {
    if (!looksLikeToken(token)) return null;
    const hash = hashInvitationToken(token);
    const inv = await this.prisma.staffInvitation.findUnique({
      where: { tokenHash: hash },
      include: { user: { select: { id: true, fullName: true, email: true, role: true, isActive: true, activatedAt: true } }, clinic: { select: { name: true } } },
    });
    if (!inv || !hashesEqual(inv.tokenHash, hash)) return null;
    if (inv.consumedAt || inv.revokedAt || inv.expiresAt <= new Date()) return null;
    if (!inv.user.isActive || inv.user.activatedAt) return null;
    return inv;
  }

  private async deliver(clinicId: string, user: { id: string; fullName: string; email: string; role: string }, token: string, expiresAt: Date): Promise<boolean> {
    try {
      const clinic = await this.prisma.clinic.findUnique({ where: { id: clinicId }, select: { name: true } });
      const r = await this.delivery.send({ clinicId, clinicName: clinic?.name ?? '', userId: user.id, to: user.email, fullName: user.fullName, role: user.role, token, expiresAt });
      return !!r?.queued;
    } catch (e) {
      this.log.warn(`Invitation delivery failed: ${errText(e)}`);   // never includes the token
      return false;
    }
  }

  /**
   * D3: counts a send only when the transport ACCEPTED it, ATOMICALLY. In one short transaction the user row is locked (the same lock the
   * resend/accept path takes, user row first), and a single statement sets the user's LATEST invitation to max(send_count over the user's
   * invitations) + 1. Concurrent resends therefore serialise here and every accepted send adds exactly one, whichever invitation row it was
   * issued under (a superseded invitation's late send still counts, on the latest row the roster shows). Returns the persisted count. A failed
   * delivery changes nothing; a bookkeeping failure is logged and the best-known count is returned.
   */
  private async recordSend(clinicId: string, userId: string, accepted: boolean, before: number): Promise<number> {
    if (!accepted) return before;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid AND clinic_id = ${clinicId}::uuid FOR UPDATE`;
        const rows = await tx.$queryRaw<{ send_count: number }[]>`
          UPDATE staff_invitations SET send_count = (SELECT COALESCE(MAX(send_count), 0) + 1 FROM staff_invitations WHERE user_id = ${userId}::uuid AND clinic_id = ${clinicId}::uuid), last_sent_at = now()
          WHERE id = (SELECT id FROM staff_invitations WHERE user_id = ${userId}::uuid AND clinic_id = ${clinicId}::uuid ORDER BY created_at DESC, id DESC LIMIT 1)
          RETURNING send_count`;
        if (rows.length !== 1) throw new Error('no invitation row to count the send on');
        return Number(rows[0].send_count);
      });
    } catch (e) {
      this.log.warn(`Could not record invitation send: ${errText(e)}`);
      return before;
    }
  }

  /** Audit row. `meta` carries only operational facts: no token, no hash, no password, no credentials. */
  private audit(db: Pick<Prisma.TransactionClient, 'auditLog'>, event: string, action: AuditAction,
    a: { clinicId: string | null; actorId: string | null; invitationId?: string | null; userId?: string | null; ctx: RequestContext; extra?: Record<string, unknown> }) {
    return db.auditLog.create({
      data: {
        clinicId: a.clinicId, userId: a.actorId, action, entityType: 'staff_invitation', entityId: a.invitationId ?? null,
        ipAddress: a.ctx.ip ?? null, userAgent: a.ctx.userAgent ?? null,
        meta: { event, targetUserId: a.userId ?? null, ...(a.extra ?? {}) } as Prisma.InputJsonValue,
      },
    });
  }

  private async acceptFailed(inv: { id: string; clinicId: string } | null, ctx: RequestContext) {
    try {
      await this.audit(this.prisma, 'invitation.accept_failed', AuditAction.update, { clinicId: inv?.clinicId ?? null, actorId: null, invitationId: inv?.id ?? null, ctx });
    } catch (e) { this.log.warn(`Audit write failed: ${errText(e)}`); }
  }
}
