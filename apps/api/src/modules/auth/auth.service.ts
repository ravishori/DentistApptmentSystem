import {
  Injectable, UnauthorizedException, ConflictException,
  BadRequestException, Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../cache/cache.service';
import { TokenBlacklistService } from '../../cache/token-blacklist.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import * as bcrypt from 'bcryptjs';
import { v4 as uuid } from 'uuid';

/** A valid bcrypt hash (cost 12) of a random string: only used to spend the same time as a real comparison. */
const PENDING_DUMMY_HASH = bcrypt.hashSync('e1-pending-account-timing-equaliser', 12);

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);
  constructor(
    private readonly prisma:     PrismaService,
    private readonly jwt:        JwtService,
    private readonly config:     ConfigService,
    private readonly cache:      CacheService,
    private readonly blacklist:  TokenBlacklistService,
  ) {}

  // ── Register ──────────────────────────────────────────────────────────────

  async register(dto: RegisterDto) {
    const exists = await this.prisma.clinic.findUnique({
      where: { email: dto.email },
    });
    if (exists) throw new ConflictException('Email already registered');

    const slug = this.buildSlug(dto.clinicName);

    const clinic = await this.prisma.clinic.create({
      data: {
        slug,
        name:      dto.clinicName,
        ownerName: dto.ownerName,
        email:     dto.email,
        phone:     dto.phone,
        city:      dto.city,
        plan:      'starter',
        subStatus: 'trial',
        trialEndsAt: new Date(Date.now() + 14 * 86_400_000),
      },
    });

    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.prisma.user.create({
      data: {
        activatedAt:  new Date(),   // E1: the registering owner chose their own password, so the account is active
        clinicId:     clinic.id,
        fullName:     dto.ownerName,
        email:        dto.email,
        phone:        dto.phone,
        passwordHash,
        role:         'clinic_admin',
      },
    });

    return this.buildTokenPair(user, clinic);
  }

  // ── Login ─────────────────────────────────────────────────────────────────

  async login(dto: LoginDto) {
    // S1-A: only ELIGIBLE accounts take part in login (a password hash exists and the account has been activated), so a pending or
    // unactivated row can never shadow an active account that shares the e-mail. `take: 2` is enough to detect ambiguity.
    const candidates = await this.prisma.user.findMany({
      where: {
        email: dto.email,
        passwordHash: { not: '' },
        activatedAt:  { not: null },
        ...(dto.clinicSlug ? { clinic: { slug: dto.clinicSlug } } : {}),
      },
      include: { clinic: true },
      orderBy: { createdAt: 'asc' },
      take: 2,
    });

    // No eligible account (unknown e-mail, or pending/unactivated only): same generic answer as a wrong password, NO counter update
    // (a stranger cannot lock a pending account), and a dummy bcrypt comparison keeps the response time close to a real check.
    if (candidates.length === 0) {
      await bcrypt.compare(dto.password, PENDING_DUMMY_HASH);
      throw new UnauthorizedException('Invalid credentials');
    }
    // Several ACTIVE accounts share this e-mail (and no clinic was given, or the clinic does not separate them): never pick one
    // arbitrarily and never reveal that others exist. Refuse generically, touch no counters, and record the condition for operators
    // (the e-mail itself is not logged). A caller who supplies `clinicSlug` is not affected.
    if (candidates.length > 1) {
      await bcrypt.compare(dto.password, PENDING_DUMMY_HASH);
      this.log.warn('Login refused: more than one active account matches the supplied identifier (ambiguous e-mail across clinics)');
      throw new UnauthorizedException('Invalid credentials');
    }
    const user = candidates[0];
    if (!user.isActive) throw new UnauthorizedException('Account deactivated');

    // Brute-force protection
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException(
        `Account locked until ${user.lockedUntil.toISOString()}`,
      );
    }

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      const failCount = user.failedLoginCount + 1;
      const lockedUntil = failCount >= 5
        ? new Date(Date.now() + 15 * 60_000)  // 15 min lock
        : undefined;

      await this.prisma.user.update({
        where: { id: user.id },
        data:  { failedLoginCount: failCount, ...(lockedUntil ? { lockedUntil } : {}) },
      });

      throw new UnauthorizedException('Invalid credentials');
    }

    // Reset fail counter on success
    await this.prisma.user.update({
      where: { id: user.id },
      data:  { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    return this.buildTokenPair(user, user.clinic);
  }

  // ── Refresh ───────────────────────────────────────────────────────────────

  async refresh(refreshToken: string) {
    let payload: any;
    try {
      payload = this.jwt.verify(refreshToken, {
        secret: this.config.get('jwt.refreshSecret'),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const session = await this.prisma.userSession.findFirst({
      where: {
        refreshToken,
        userId:    payload.sub,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: { user: { include: { clinic: true } } },
    });

    if (!session) throw new UnauthorizedException('Session expired — please login again');

    // Rotate (strict single use). The claim is ONE conditional UPDATE (… WHERE id = ? AND revoked_at IS NULL AND expires_at > now()):
    // PostgreSQL serialises concurrent updates of the row, and a loser re-evaluates the predicate after the winner commits and
    // matches nothing. Only the request that sees count === 1 may issue a successor. Claim and successor insert share one
    // transaction, so a failure while issuing rolls the revocation back instead of stranding the user without a session.
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.userSession.updateMany({
        where: { id: session.id, revokedAt: null, expiresAt: { gt: new Date() } },
        data:  { revokedAt: new Date() },
      });
      if (claimed.count !== 1) throw new UnauthorizedException('Session expired — please login again');
      return this.buildTokenPair(session.user, session.user.clinic, tx);
    });
  }

  // ── Logout ────────────────────────────────────────────────────────────────

  async logout(userId: string, refreshToken: string, accessToken?: string) {
    await this.prisma.userSession.updateMany({
      where: { userId, refreshToken },
      data:  { revokedAt: new Date() },
    });

    // Immediately revoke the access token so it can't be reused before expiry
    if (accessToken) {
      await this.blacklist.revoke(accessToken);
    }
  }

  // ── Revoke all sessions (password change, suspension) ─────────────────────

  async revokeAllSessions(userId: string) {
    await this.prisma.userSession.updateMany({
      where:  { userId, revokedAt: null },
      data:   { revokedAt: new Date() },
    });
    await this.blacklist.revokeAllForUser(userId);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /** Session for an account that has just been activated by invitation (called only after the activation transaction committed). */
  issueSession(user: any, clinic: any) {
    return this.buildTokenPair(user, clinic);
  }

  private async buildTokenPair(user: any, clinic: any, db: { userSession: { create: (a: any) => Promise<unknown> } } = this.prisma) {
    const jwtPayload = {
      sub:        user.id,
      email:      user.email,
      role:       user.role,
      clinicId:   clinic.id,
      clinicSlug: clinic.slug,
      clinicName: clinic.name,
    };

    const accessToken = this.jwt.sign(jwtPayload, {
      secret:    this.config.get('jwt.secret'),
      expiresIn: this.config.get('jwt.expiresIn'),
    });

    const refreshToken = this.jwt.sign(
      { sub: user.id },
      // jwtid makes every refresh token unique. Without it two tokens issued for one user in the same second are
      // byte-identical, so a rotated (revoked) token could be replayed against its own replacement.
      { secret: this.config.get('jwt.refreshSecret'), expiresIn: '30d', jwtid: uuid() },
    );

    await db.userSession.create({
      data: {
        userId:       user.id,
        clinicId:     clinic.id,
        refreshToken,
        expiresAt:    new Date(Date.now() + 30 * 86_400_000),
      },
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id, fullName: user.fullName,
        email: user.email, role: user.role,
      },
      clinic: {
        id: clinic.id, slug: clinic.slug,
        name: clinic.name, plan: clinic.plan, subStatus: clinic.subStatus,
      },
    };
  }

  private buildSlug(name: string): string {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return `${base}-${uuid().slice(0, 6)}`;
  }
}
