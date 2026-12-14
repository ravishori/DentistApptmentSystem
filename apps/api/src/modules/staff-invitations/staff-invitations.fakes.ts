/**
 * In-memory stand-in for the Prisma calls the invitation service uses (NOT PostgreSQL). `$transaction` is all-or-nothing: any throw
 * restores the state taken at its start. The partial unique index (one OPEN invitation per user) and the unique token hash are
 * modelled with P2002 errors like the real constraints. JavaScript is single-threaded, so each updateMany is atomic here; real
 * concurrency is proven by staff-invitations.int.spec.ts on PostgreSQL.
 */
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x), (_k, v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? new Date(v) : v));

export function makeInviteDb(hooks: { afterInvitationRead?: () => void; failInvitationCreate?: () => boolean; failInvitationUpdate?: () => boolean } = {}) {
  const st = { clinics: [] as any[], users: [] as any[], invitations: [] as any[], audit: [] as any[], sessions: [] as any[], countWrites: 0 };
  let seq = 0; const id = (_p: string) => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;   // UUID-shaped: the HTTP routes parse ids with ParseUUIDPipe
  const ok = (row: any, where: any): boolean => Object.entries(where).every(([k, v]: [string, any]) => {
    if (v === undefined) return true;
    if (v && typeof v === 'object' && !(v instanceof Date) && 'gt' in v) return row[k] > v.gt;
    if (v instanceof Date) return +row[k] === +v;
    return row[k] === v;
  });
  const pick = (row: any, select?: any) => (row && select ? Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, row[k]])) : row && { ...row });
  const open = (i: any) => i.consumedAt === null && i.revokedAt === null;
  const withRel = (inv: any, include: any) => ({
    ...inv,
    ...(include?.user ? { user: pick(st.users.find((u) => u.id === inv.userId), include.user.select) } : {}),
    ...(include?.clinic ? { clinic: pick(st.clinics.find((c) => c.id === inv.clinicId), include.clinic.select) } : {}),
  });
  const prisma: any = {
    clinic: { findUnique: async ({ where, select }: any) => pick(st.clinics.find((c) => c.id === where.id), select) ?? null },
    user: {
      findFirst: async ({ where, select }: any) => pick(st.users.find((u) => ok(u, where)), select) ?? null,
      findMany: async ({ where, select }: any) => st.users.filter((u) => ok(u, where)).map((u) => {
        const { staffInvitations, ...cols } = select ?? {}; const out: any = pick(u, cols);
        if (staffInvitations) out.staffInvitations = st.invitations.filter((i) => i.userId === u.id).sort((a, b) => +b.createdAt - +a.createdAt).slice(0, staffInvitations.take ?? 99).map((i) => pick(i, staffInvitations.select));
        return out;
      }),
      create: async ({ data, select }: any) => {
        if (st.users.some((u) => u.clinicId === data.clinicId && u.email === data.email)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const u = { id: id('user'), isActive: true, emailVerified: false, failedLoginCount: 0, lockedUntil: null, activatedAt: null, ...data }; st.users.push(u); return pick(u, select);
      },
      updateMany: async ({ where, data }: any) => { const hit = st.users.filter((u) => ok(u, where)); hit.forEach((u) => Object.assign(u, data)); return { count: hit.length }; },
      findFirstOrThrow: async ({ where, include }: any) => {
        const u = st.users.find((x) => ok(x, where)); if (!u) throw new Error('not found');
        return { ...u, ...(include?.clinic ? { clinic: st.clinics.find((c) => c.id === u.clinicId) } : {}) };
      },
    },
    staffInvitation: {
      create: async ({ data, select }: any) => {
        if (hooks.failInvitationCreate?.()) throw new Error('invitation insert failed');
        if (st.invitations.some((i) => i.tokenHash === data.tokenHash) || st.invitations.some((i) => i.userId === data.userId && open(i))) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const row = { id: id('inv'), consumedAt: null, revokedAt: null, createdAt: new Date(), lastSentAt: null, sendCount: 0, ...data }; st.invitations.push(row); return pick(row, select);
      },
      findUnique: async ({ where, include }: any) => { const r = st.invitations.find((i) => i.tokenHash === where.tokenHash); if (!r) return null; const out = withRel(r, include); hooks.afterInvitationRead?.(); return out; },
      findFirst: async ({ where, select, orderBy }: any) => { const hit = st.invitations.filter((i) => ok(i, where)); if (orderBy?.createdAt === 'desc') hit.reverse(); return pick(hit[0], select) ?? null; },
      updateMany: async ({ where, data }: any) => { const hit = st.invitations.filter((i) => ok(i, where)); hit.forEach((i) => Object.assign(i, data)); return { count: hit.length }; },
    },
    /** Models the raw SQL the service issues (values: userId, clinicId): the user-row lock (pending-only variant when the text has `activated_at IS NULL`) and the atomic send-count statement. */
    $queryRaw: async (sql: TemplateStringsArray, userId: string, clinicId: string) => {
      const text = sql.join('?');
      if (text.includes('UPDATE staff_invitations')) {
        if (hooks.failInvitationUpdate?.()) throw new Error('invitation update failed');
        st.countWrites++;
        const mine = st.invitations.filter((i) => i.userId === userId && i.clinicId === clinicId); if (!mine.length) return [];
        const latest = mine.reduce((a, b) => (+b.createdAt >= +a.createdAt ? b : a));
        latest.sendCount = Math.max(...mine.map((i) => i.sendCount)) + 1; latest.lastSentAt = new Date();
        return [{ send_count: latest.sendCount }];
      }
      const pendingOnly = text.includes('activated_at IS NULL');
      return st.users.filter((u) => u.id === userId && u.clinicId === clinicId && (!pendingOnly || (u.isActive === true && !u.activatedAt))).map((u) => ({ id: u.id }));
    },
    auditLog: { create: async ({ data }: any) => { st.audit.push({ ...data }); return data; } },
  };
  prisma.$transaction = async (fn: (tx: any) => Promise<unknown>) => {
    const before = clone({ users: st.users, invitations: st.invitations, audit: st.audit });
    try { return await fn(prisma); } catch (e) { st.users.splice(0, st.users.length, ...before.users); st.invitations.splice(0, st.invitations.length, ...before.invitations); st.audit.splice(0, st.audit.length, ...before.audit); throw e; }
  };
  const addClinic = (name: string) => { const c = { id: id('clinic'), name, slug: name.toLowerCase().replace(/\W+/g, '-') }; st.clinics.push(c); return c; };
  const addUser = (clinicId: string, o: Record<string, unknown> = {}) => { const u = { id: id('user'), clinicId, fullName: 'Existing', email: `${id('e')}@x.test`, role: 'clinic_admin', passwordHash: '$2a$12$x', isActive: true, activatedAt: new Date(), emailVerified: true, failedLoginCount: 0, lockedUntil: null, ...o }; st.users.push(u); return u; };
  return { prisma, st, addClinic, addUser };
}
