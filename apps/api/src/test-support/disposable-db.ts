/**
 * Shared safeguards for every database-backed spec (SEC/Continuous Testing phase 0). One implementation of the "is this a disposable
 * target?" rule instead of eight copies. It is the STRICTEST of the former copies (protocol, explicit port, never 5432, only port 55432,
 * local host, name must say it is disposable and contain no '/'), so no spec is weaker than before. Test-only: excluded from the build.
 */
export const PORT = '55432';
export const NAME = /disposable|test|tmp|e2e|rehearsal/i;

export function assertTarget(u: string | undefined): void {
  const refuse = (why: string): never => { throw new Error(`TEST_DATABASE_URL is not a safe disposable target (${why}); refusing to run`); };
  if (!u) return refuse('empty');
  let x: URL; try { x = new URL(u); } catch { return refuse('not a URL'); }
  if (!['postgresql:', 'postgres:'].includes(x.protocol)) refuse('not a postgres URL');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)) refuse('host is not local');
  if (x.port === '') refuse('port not given explicitly');
  if (x.port === '5432') refuse('port 5432');
  if (x.port !== PORT) refuse(`port is not ${PORT}`);
  const name = decodeURIComponent(x.pathname.replace(/^\//, ''));
  if (!name || name.includes('/') || !NAME.test(name)) refuse('database name does not say it is disposable');
}

/** After connecting: the SERVER itself must confirm port 55432 and a disposable database name (a URL can lie, e.g. through a proxy). */
export async function assertServerIdentity(prisma: { $queryRawUnsafe: (q: string) => Promise<any>; $disconnect: () => Promise<void> }): Promise<void> {
  const id: any[] = await prisma.$queryRawUnsafe('select inet_server_port()::int as port, current_database() as db');
  if (Number(id[0].port) !== Number(PORT) || !NAME.test(String(id[0].db))) {
    await prisma.$disconnect();
    throw new Error(`connected server is not the disposable target (port ${id[0].port}, db ${id[0].db}); refusing to run`);
  }
}

/** The guard's own tests (no database contacted). Call once at the top level of a DB-backed spec. */
export function describeTargetGuard(acceptable = 'postgresql://u@127.0.0.1:55432/x_disposable_1'): void {
  describe('target guard (no database contacted)', () => {
    it.each(['postgresql://u@127.0.0.1:5432/x_rehearsal', 'postgresql://u@127.0.0.1/x_rehearsal', 'postgresql://u@db.example.com:55432/x_rehearsal', 'postgresql://u@127.0.0.1:55432/dentalease_db', ''])('refuses %s', (u) => {
      expect(() => assertTarget(u)).toThrow(/not a safe disposable target/);
    });
    it('accepts a local 55432 disposable name', () => { expect(() => assertTarget(acceptable)).not.toThrow(); });
  });
}
