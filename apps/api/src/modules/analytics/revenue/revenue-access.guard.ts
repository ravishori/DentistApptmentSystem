import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AppRequest } from '../../../common/types/request.types';
import { RevenueAccessService } from './revenue-access.service';

/**
 * Route guard for revenue analytics. Runs AFTER the global JwtAuthGuard/TenantIsolationGuard, so
 * `req.user` is the verified identity. Fails closed: no user, or no owner role / explicit grant → 403.
 * The 403 body is deliberately generic and carries no financial information.
 */
@Injectable()
export class RevenueAccessGuard implements CanActivate {
  constructor(private readonly access: RevenueAccessService) {}

  /** O-8: this guard protects CLINIC-WIDE revenue, so a dentist's grant is not enough (see OwnScopeRevenueGuard). */
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    // Use the verified clinic from the token — never a clinic id supplied by the client
    const viewer = req.user ? { id: req.user.id, role: req.user.role, clinicId: req.user.clinicId } : null;
    if (!(await this.access.canViewClinicWide(viewer))) {
      throw new ForbiddenException('You do not have access to revenue analytics');
    }
    return true;
  }
}

/**
 * O-8: for endpoints that are SCOPED to the caller's own patients/appointments (patient LTV, high-value patients, LTV export).
 * A granted dentist passes, and the service confines the figures to that dentist; owners and granted staff are clinic-wide.
 */
@Injectable()
export class OwnScopeRevenueGuard implements CanActivate {
  constructor(private readonly access: RevenueAccessService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const viewer = req.user ? { id: req.user.id, role: req.user.role, clinicId: req.user.clinicId } : null;
    if (!(await this.access.canView(viewer))) throw new ForbiddenException('You do not have access to revenue analytics');
    return true;
  }
}
