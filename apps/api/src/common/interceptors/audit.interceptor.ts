import {
  Injectable, NestInterceptor, ExecutionContext, CallHandler, Logger,
} from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import { Observable, tap } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';
import { AppRequest } from '../types/request.types';
import { errText, templatePath } from '../observability/redaction';
import { classifyException } from '../observability/error-classifier';
import { getRequestId } from '../observability/context-store';

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

const METHOD_TO_ACTION: Record<string, AuditAction> = {
  POST:   AuditAction.create,
  PUT:    AuditAction.update,
  PATCH:  AuditAction.update,
  DELETE: AuditAction.delete,
};

/**
 * AuditInterceptor: persists an immutable, METADATA-ONLY audit row for every state-changing request (owner policy,
 * Phase 1 error management): who (user, clinic, ip, user agent), what (action, entity type/id, templated endpoint,
 * method), outcome (HTTP status, stable error code) and when/how long. It NEVER stores the request body, the response
 * body or the exception message (messages can embed patient data), so `new_data` is left null.
 * Fires after the handler resolves so it captures the outcome.
 *
 * Stored in the `AuditLog` Prisma model (append-only: no updates/deletes).
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(private readonly prisma: PrismaService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<any> {
    const req: AppRequest = ctx.switchToHttp().getRequest();

    if (!MUTATING.has(req.method)) return next.handle();

    const startMs = Date.now();
    const res = ctx.switchToHttp().getResponse<{ statusCode?: number }>();

    return next.handle().pipe(
      tap({
        next: () => {
          this.writeLog(req, { status: res?.statusCode ?? 200 }, Date.now() - startMs).catch(
            (e) => this.logger.warn(`Audit log write failed: ${errText(e)}`),
          );
        },
        error: (err) => {
          this.writeLog(req, this.failure(err), Date.now() - startMs).catch(
            (e) => this.logger.warn(`Audit log write failed: ${errText(e)}`),
          );
        },
      }),
    );
  }

  /** Outcome of a failed request: the classifier's HTTP status and stable code only (never the exception text). */
  private failure(err: unknown): { status: number; errorCode: string } {
    try { const c = classifyException(err); return { status: c.status, errorCode: c.code }; }
    catch { return { status: 500, errorCode: 'INTERNAL_ERROR' }; }
  }

  private async writeLog(
    req:        AppRequest,
    outcome:    { status: number; errorCode?: string },
    durationMs: number,
  ) {
    const userId   = req.user?.id   ?? null;
    const clinicId = req.clinicId   ?? req.user?.clinicId ?? null;

    // Extract resource type + ID from URL: /v1/patients/<uuid> → patients, uuid
    const parts      = req.path.replace(/^\/v\d+\//, '').split('/');
    const entityType = parts[0] ?? 'unknown';
    const entityId   = this.isUuid(parts[1] ?? '') ? parts[1] : null;

    const action = METHOD_TO_ACTION[req.method] ?? AuditAction.create;

    await this.prisma.auditLog.create({
      data: {
        userId,
        clinicId,
        action,
        entityType,
        entityId,
        ipAddress: this.getIp(req),
        userAgent: req.headers['user-agent'] ?? null,
        meta: {
          method:     req.method,
          endpoint:   templatePath(req.path),
          statusCode: outcome.status,
          ...(outcome.errorCode ? { errorCode: outcome.errorCode } : {}),
          durationMs,
          requestId:  (req as any).requestId ?? getRequestId() ?? null,
        },
      },
    });
  }

  private getIp(req: AppRequest): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string') return forwarded.split(',')[0].trim();
    return req.socket?.remoteAddress ?? 'unknown';
  }

  private isUuid(s: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
  }
}
