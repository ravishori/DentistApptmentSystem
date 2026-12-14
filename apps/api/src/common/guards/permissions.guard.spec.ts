jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: {} } }), { virtual: true });

import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestMethod } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { PermissionsGuard, roleHasPermission, ADMIN_CLINICAL_GRANTS, CLINICAL_PERMISSIONS, ROLE_PERMISSIONS } from './permissions.guard';
import { PERMISSIONS_KEY, ANY_PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { PatientsController } from '../../modules/patients/patients.controller';
import { EhrController } from '../../modules/ehr/ehr.controller';
import { PrescriptionsController, PrescriptionTemplatesController } from '../../modules/prescriptions/prescriptions.controller';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { BillingController } from '../../modules/billing/billing.controller';

const ALL_ROLES = [UserRole.super_admin, UserRole.clinic_admin, UserRole.dentist, UserRole.receptionist, UserRole.assistant];

/** Execution context whose handler/class carry the given metadata. */
function ctx(opts: { permissions?: string[]; isPublic?: boolean; user?: { role: UserRole } }) {
  const handler = () => undefined;
  class Host {}
  if (opts.permissions) Reflect.defineMetadata(PERMISSIONS_KEY, opts.permissions, handler);
  if (opts.isPublic) Reflect.defineMetadata(IS_PUBLIC_KEY, true, handler);
  return { getHandler: () => handler, getClass: () => Host, switchToHttp: () => ({ getRequest: () => ({ user: opts.user }) }) } as any;
}
const guard = new PermissionsGuard(new Reflector());

describe('permission matrix (billing)', () => {
  it.each([
    [UserRole.super_admin, true, true], [UserRole.clinic_admin, true, true],
    [UserRole.receptionist, true, true],
    [UserRole.dentist, true, false],            // read-only on billing
    [UserRole.assistant, false, false],         // no billing access at all
  ])('%s → read=%p write=%p', (role, read, write) => {
    expect(roleHasPermission(role, 'billing:read')).toBe(read);
    expect(roleHasPermission(role, 'billing:write')).toBe(write);
    const run = (p: string) => { try { return guard.canActivate(ctx({ permissions: [p], user: { role } })); } catch (e) { return e instanceof ForbiddenException ? false : 'crash'; } };
    expect(run('billing:read')).toBe(read);
    expect(run('billing:write')).toBe(write);
  });
  it('unknown / missing role holds nothing', () => {
    expect(roleHasPermission(undefined, 'billing:read')).toBe(false);
    expect(roleHasPermission('hacker', 'billing:read')).toBe(false);
  });
});

describe('PermissionsGuard edge cases', () => {
  it('a @Public() route is never blocked and never crashes without a user (this used to be an HTTP 500)', () => {
    expect(guard.canActivate(ctx({ permissions: ['billing:read'], isPublic: true }))).toBe(true);
  });
  it('a protected route with NO user is a 403, not a TypeError', () => {
    expect(() => guard.canActivate(ctx({ permissions: ['billing:read'] }))).toThrow(ForbiddenException);
  });
  it('a route with no permission requirement passes through', () => {
    expect(guard.canActivate(ctx({ user: { role: UserRole.assistant } }))).toBe(true);
  });
});

describe('BillingController route inventory — nothing is accidentally open or write-open', () => {
  const proto = BillingController.prototype as any;
  const handlers = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor' && typeof proto[n] === 'function');
  const meta = (name: string) => ({
    method: Reflect.getMetadata('method', proto[name]) as RequestMethod,
    isPublic: !!Reflect.getMetadata(IS_PUBLIC_KEY, proto[name]),
    handlerPerm: Reflect.getMetadata(PERMISSIONS_KEY, proto[name]) as string[] | undefined,
  });
  const classPerm = Reflect.getMetadata(PERMISSIONS_KEY, BillingController) as string[] | undefined;

  it('the class requires billing:read by default', () => expect(classPerm).toEqual(['billing:read']));

  it('discovers the routes (guards against the inventory silently becoming empty)', () => {
    expect(handlers.length).toBeGreaterThanOrEqual(25);
  });

  it('only the two payment-checkout routes are public — a new public route fails this test and needs review', () => {
    const pub = handlers.filter((h) => meta(h).isPublic).sort();
    expect(pub).toEqual(['resolveCheckout', 'verifyPayment'].sort());
  });

  it('every non-public route is covered by a permission (handler or class)', () => {
    const uncovered = handlers.filter((h) => !meta(h).isPublic && !meta(h).handlerPerm && !classPerm).map((h) => h);
    expect(uncovered).toEqual([]);
  });

  it('every non-public mutating route (POST/PUT/PATCH/DELETE) requires billing:write', () => {
    const MUTATING = [RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH, RequestMethod.DELETE];
    const offenders = handlers
      .filter((h) => !meta(h).isPublic && MUTATING.includes(meta(h).method))
      .filter((h) => !(meta(h).handlerPerm ?? []).includes('billing:write'));
    expect(offenders).toEqual([]);
  });

  it('read routes never demand write (read-only roles can still view)', () => {
    const bad = handlers.filter((h) => !meta(h).isPublic && meta(h).method === RequestMethod.GET && (meta(h).handlerPerm ?? []).includes('billing:write'));
    expect(bad).toEqual([]);
  });

  it('end to end through the guard: assistant is blocked everywhere; dentist can read but not write', () => {
    const run = (role: UserRole, handler: string) => {
      const h = proto[handler];
      const c = { getHandler: () => h, getClass: () => BillingController, switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }) } as any;
      try { return guard.canActivate(c); } catch { return false; }
    };
    const reads = handlers.filter((h) => !meta(h).isPublic && meta(h).method === RequestMethod.GET);
    const writes = handlers.filter((h) => !meta(h).isPublic && meta(h).method !== RequestMethod.GET);
    for (const h of [...reads, ...writes]) expect(run(UserRole.assistant, h)).toBe(false);
    for (const h of reads) expect(run(UserRole.dentist, h)).toBe(true);
    for (const h of writes) expect(run(UserRole.dentist, h)).toBe(false);
    for (const h of [...reads, ...writes]) { expect(run(UserRole.receptionist, h)).toBe(true); expect(run(UserRole.clinic_admin, h)).toBe(true); }
  });

  it('role coverage sanity: every role is exercised', () => expect(ALL_ROLES).toHaveLength(5));
});

describe('SEC-02 phase 1: clinical permissions are not part of the administrator bypass', () => {
  it.each([
    // role, patients:read, patients:write, treatments:read, treatments:write
    [UserRole.assistant, false, false, false, false],
    [UserRole.receptionist, true, true, false, false],
    [UserRole.dentist, true, false, true, true],
    [UserRole.clinic_admin, true, true, false, false],
    [UserRole.super_admin, true, true, false, false],
  ])('%s → patients r/w = %p/%p, treatments r/w = %p/%p', (role, pr, pw, tr, tw) => {
    expect(roleHasPermission(role, 'patients:read')).toBe(pr);
    expect(roleHasPermission(role, 'patients:write')).toBe(pw);
    expect(roleHasPermission(role, 'treatments:read')).toBe(tr);
    expect(roleHasPermission(role, 'treatments:write')).toBe(tw);
  });

  it('the guard agrees with roleHasPermission for every role and clinical permission', () => {
    for (const role of ALL_ROLES) for (const p of CLINICAL_PERMISSIONS) {
      let allowed = true;
      try { guard.canActivate(ctx({ permissions: [p], user: { role } })); } catch { allowed = false; }
      expect(allowed).toBe(roleHasPermission(role, p));
    }
  });

  it('administrators still hold every NON-clinical permission', () => {
    for (const role of [UserRole.super_admin, UserRole.clinic_admin]) {
      for (const p of ['patients:read', 'patients:write', 'billing:read', 'billing:write', 'appointments:write', 'whatsapp:send', 'analytics:read'] as const) {
        expect(roleHasPermission(role, p)).toBe(true);
      }
    }
  });

  it('an administrator holds a clinical permission ONLY through an explicit ADMIN_CLINICAL_GRANTS entry (no bypass)', () => {
    expect(ADMIN_CLINICAL_GRANTS.clinic_admin).toEqual(['plans:read', 'plans:invoice', 'plans:reconcile']);   // WP-TP-1 plus R-01 D-01 and D-16/D-28: the only administrator clinical grants
    expect(ADMIN_CLINICAL_GRANTS.super_admin).toEqual([]);
    ADMIN_CLINICAL_GRANTS.clinic_admin.length = 0;
    try {
      ADMIN_CLINICAL_GRANTS.clinic_admin.push('treatments:read');
      expect(roleHasPermission(UserRole.clinic_admin, 'treatments:read')).toBe(true);
      expect(roleHasPermission(UserRole.clinic_admin, 'treatments:write')).toBe(false);   // grants are per permission
      expect(roleHasPermission(UserRole.super_admin, 'treatments:read')).toBe(false);     // and per role
    } finally { ADMIN_CLINICAL_GRANTS.clinic_admin.length = 0; ADMIN_CLINICAL_GRANTS.clinic_admin.push('plans:read', 'plans:invoice', 'plans:reconcile'); }
    expect(roleHasPermission(UserRole.clinic_admin, 'treatments:read')).toBe(false);
  });

  it('only dentist and receptionist have entries in the role matrix; the receptionist holds no treatments:*', () => {
    expect(Object.keys(ROLE_PERMISSIONS).sort()).toEqual(['dentist', 'receptionist']);
    expect(Array.from(ROLE_PERMISSIONS.receptionist).filter((p) => p.startsWith('treatments:'))).toEqual([]);
  });

  describe('@RequireAnyPermission', () => {
    const anyCtx = (any: string[], role: UserRole) => {
      const handler = () => undefined; class Host {}
      Reflect.defineMetadata(ANY_PERMISSIONS_KEY, any, handler);
      return { getHandler: () => handler, getClass: () => Host, switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }) } as any;
    };
    it.each([
      [UserRole.receptionist, true], [UserRole.dentist, true], [UserRole.clinic_admin, true], [UserRole.assistant, false],
    ])('patients:write OR treatments:write: %s → %p', (role, ok) => {
      const run = () => guard.canActivate(anyCtx(['patients:write', 'treatments:write'], role));
      if (ok) expect(run()).toBe(true); else expect(run).toThrow(ForbiddenException);
    });
  });
});

describe('SEC-02 phase 1: route inventories (nothing relies on authentication alone)', () => {
  const routes = (C: any) => {
    const proto = C.prototype as any;
    return Object.getOwnPropertyNames(proto)
      .filter((n) => n !== 'constructor' && typeof proto[n] === 'function' && Reflect.getMetadata('method', proto[n]) !== undefined)
      .map((n) => ({
        name: n,
        all: (Reflect.getMetadata(PERMISSIONS_KEY, proto[n]) ?? Reflect.getMetadata(PERMISSIONS_KEY, C) ?? []) as string[],
        any: (Reflect.getMetadata(ANY_PERMISSIONS_KEY, proto[n]) ?? []) as string[],
      }));
  };
  it('PatientsController: all 8 routes declare an explicit permission', () => {
    const r = routes(PatientsController);
    expect(r.map((x) => x.name).sort()).toEqual(['create', 'findAll', 'findOne', 'getFamily', 'getTimeline', 'linkFamily', 'stats', 'update']);
    for (const x of r) expect([x.name, x.all.length + x.any.length > 0]).toEqual([x.name, true]);
  });
  it('PatientsController: reads need patients:read; create and family-link need patients:write; update needs one of patients:write / treatments:write', () => {
    const by = Object.fromEntries(routes(PatientsController).map((x) => [x.name, x]));
    for (const n of ['findAll', 'stats', 'findOne', 'getFamily', 'getTimeline']) expect(by[n].all).toEqual(['patients:read']);
    for (const n of ['create', 'linkFamily']) expect(by[n].all).toEqual(['patients:write']);
    expect(by.update.any.sort()).toEqual(['patients:write', 'treatments:write']);
  });
  it('EhrController: every route is clinical (treatments:*), none is satisfied by patients:read alone', () => {
    const r = routes(EhrController);
    expect(r.length).toBeGreaterThanOrEqual(8);
    for (const x of r) { expect(x.all.length).toBeGreaterThan(0); for (const p of x.all) expect(p).toMatch(/^treatments:(read|write)$/); }
  });
  it('Prescription and template controllers: every route is clinical (treatments:*)', () => {
    for (const C of [PrescriptionsController, PrescriptionTemplatesController]) {
      const r = routes(C);
      expect(r.length).toBeGreaterThan(0);
      for (const x of r) { expect(x.all.length).toBeGreaterThan(0); for (const p of x.all) expect(p).toMatch(/^treatments:(read|write)$/); }
    }
  });
});
