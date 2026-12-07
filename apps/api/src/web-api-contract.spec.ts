/**
 * Frontend ↔ API contract guard.
 *
 * Reads every `api.<verb>('<path>')` call in apps/web/src/lib/api.ts and checks it against the controllers that are
 * actually MOUNTED in AppModule (walked through the Nest module metadata), using Express's matching rules: routes are
 * tried in declaration order and the first route with the same method and a matching path wins. A call therefore fails
 * when the method is wrong, the path does not exist, or a literal segment (e.g. "stats") would be swallowed by an
 * earlier `:id` route.
 */
jest.mock('./prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import * as fs from 'fs';
import * as path from 'path';
import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { AppModule } from './app.module';

const VERB: Record<number, string> = {
  [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT',
  [RequestMethod.PATCH]: 'PATCH', [RequestMethod.DELETE]: 'DELETE',
};

interface Route { verb: string; path: string; rx: RegExp }

function mountedControllers(): any[] {
  const seen = new Set<any>();
  const controllers: any[] = [];
  const visit = (m: any) => {
    const mod = m?.module ?? m;                      // dynamic modules: { module, imports }
    if (!mod || seen.has(mod) || typeof mod !== 'function') return;
    seen.add(mod);
    for (const c of Reflect.getMetadata('controllers', mod) ?? []) controllers.push(c);
    for (const c of m?.controllers ?? []) controllers.push(c);
    for (const i of [...(Reflect.getMetadata('imports', mod) ?? []), ...(m?.imports ?? [])]) visit(i);
  };
  visit(AppModule);
  return controllers;
}

function routeTable(): Route[] {
  const table: Route[] = [];
  for (const ctrl of mountedControllers()) {
    const base: string = Reflect.getMetadata('path', ctrl) ?? '';
    for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {        // declaration order = registration order
      const handler = ctrl.prototype[name];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata('method', handler);
      if (method === undefined) continue;
      const sub: string = Reflect.getMetadata('path', handler) ?? '';
      const full = '/' + [base, sub].map((p) => p.replace(/^\/|\/$/g, '')).filter(Boolean).join('/');
      table.push({ verb: VERB[method], path: full, rx: new RegExp('^' + full.replace(/:[A-Za-z]+/g, '[^/]+') + '$') });
    }
  }
  return table;
}

interface WebCall { verb: string; path: string }
interface Unsupported { verb: string; expr: string; reason: string }

/**
 * Finite string union declared on a parameter just before the call, e.g. `type: 'daily-revenue' | 'outstanding' | 'gst'`.
 * Deliberately narrow: only an inline union of string literals on `<name>:` within the preceding 600 characters (the enclosing
 * function signature). Aliases, imports and anything else are NOT resolved; the caller treats the name as an ordinary parameter.
 */
function finiteUnion(before: string, name: string): string[] | null {
  const rx = new RegExp(`\\b${name}\\??\\s*:\\s*((?:'[^']+'\\s*\\|\\s*)+'[^']+')`, 'g');
  let last: RegExpExecArray | null = null; let m: RegExpExecArray | null;
  const window = before.slice(-600);
  while ((m = rx.exec(window))) last = m;
  return last ? [...last[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null;
}

/**
 * Every `api.<verb>('<path>')` call in the client source. A `${ident}` that is a whole path segment is an ordinary parameter
 * (':p'), unless the identifier has a finite string-union type in the enclosing signature: then ONE concrete call is produced
 * per value. Any other dynamic expression (call, operator, ternary, or text glued to the placeholder inside a segment) cannot be
 * checked and is returned in `unsupported` so it is reported, never silently dropped.
 */
/** Drop the query string, ignoring a '?' inside a ${...} expression. */
function stripQuery(p: string): string {
  let depth = 0;
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '$' && p[i + 1] === '{') depth++;
    else if (p[i] === '}' && depth) depth--;
    else if (p[i] === '?' && !depth) return p.slice(0, i);
  }
  return p;
}

function scanCalls(src: string): { calls: WebCall[]; unsupported: Unsupported[] } {
  const out = new Map<string, WebCall>(); const unsupported: Unsupported[] = [];
  for (const m of src.matchAll(/api\.(get|post|put|patch|delete)\(\s*([`'"])(.*?)\2/gs)) {
    const verb = m[1].toUpperCase();
    const segs = stripQuery(m[3]).split('/');
    let variants: string[][] = [segs];
    for (let i = 0; i < segs.length && variants.length; i++) {
      if (!segs[i].includes('${')) continue;
      const ident = /^\$\{([A-Za-z_]\w*)\}$/.exec(segs[i])?.[1];
      if (!ident) { unsupported.push({ verb, expr: segs[i], reason: 'not a plain identifier, or mixed with literal text' }); variants = []; break; }
      const values = finiteUnion(src.slice(0, m.index), ident);
      variants = variants.flatMap((v) => (values ? values : [':p']).map((val) => v.map((x, j) => (j === i ? val : x))));
    }
    for (const v of variants) { const p = v.join('/'); out.set(`${verb} ${p}`, { verb, path: p }); }
  }
  return { calls: [...out.values()], unsupported };
}
const clientSource = () => fs.readFileSync(path.resolve(__dirname, '../../web/src/lib/api.ts'), 'utf8');
const webCalls = (): WebCall[] => scanCalls(clientSource()).calls;

/** Resolve like Express: first registered route with the same method whose pattern matches. */
function resolve(table: Route[], call: WebCall): Route | undefined {
  return table.find((r) => r.verb === call.verb && r.rx.test(call.path));
}

/** A literal segment in the call must hit a literal route segment, never an earlier `:param` route. */
function shadowed(route: Route, call: WebCall): boolean {
  const a = route.path.split('/'), b = call.path.split('/');
  return a.some((seg, i) => seg.startsWith(':') && b[i] !== undefined && !b[i].startsWith(':'));
}

/** Calls that target controllers which are deliberately NOT mounted yet; the UI must not make them. */
const UNAVAILABLE_PREFIXES = ['/treatments'];

describe('apps/web/src/lib/api.ts matches the mounted API', () => {
  const table = routeTable();
  const calls = webCalls();

  it('the route table was built from the mounted modules', () => {
    expect(table.length).toBeGreaterThan(100);
    expect(table.some((r) => r.verb === 'POST' && r.path === '/appointments/:id/reschedule')).toBe(true);
    expect(table.some((r) => r.path.startsWith('/treatments') || r.path.startsWith('/users') || r.path.startsWith('/tenant'))).toBe(false);
    expect(calls.length).toBeGreaterThan(80);
  });

  const available = calls.filter((c) => !UNAVAILABLE_PREFIXES.some((p) => c.path === p || c.path.startsWith(p + '/')));
  it.each(available.map((c) => [`${c.verb} ${c.path}`, c] as const))('%s resolves to a mounted route with the same method', (_n, call) => {
    const route = resolve(table, call);
    const otherMethods = table.filter((r) => r.rx.test(call.path)).map((r) => `${r.verb} ${r.path}`);
    expect({ call: `${call.verb} ${call.path}`, found: !!route, serverHas: route ? undefined : otherMethods }).toMatchObject({ found: true });
    expect(shadowed(route!, call)).toBe(false);
  });

  it('the reported mismatches stay fixed', () => {
    const has = (verb: string, p: string) => calls.some((c) => c.verb === verb && c.path === p);
    expect(has('PUT', '/patients/:p')).toBe(false);
    expect(has('PATCH', '/patients/:p')).toBe(true);
    expect(has('PATCH', '/appointments/:p/reschedule')).toBe(false);
    expect(has('POST', '/appointments/:p/reschedule')).toBe(true);
    expect(has('PATCH', '/notifications/:p/read')).toBe(false);
    expect(has('PATCH', '/notifications/read')).toBe(true);
    expect(has('PATCH', '/appointments/slots/:p/block')).toBe(true);        // slot manager
    expect(has('PATCH', '/appointments/slots/:p/unblock')).toBe(true);
    expect(calls.some((c) => c.path.startsWith('/users'))).toBe(false);
    expect(resolve(table, { verb: 'GET', path: '/patients/stats' })?.path).toBe('/patients/stats');   // not swallowed by /patients/:id
  });

  describe('intentionally unavailable features', () => {
    const treatmentCalls = calls.filter((c) => UNAVAILABLE_PREFIXES.some((p) => c.path.startsWith(p)));
    const src = fs.readFileSync(path.resolve(__dirname, '../../web/src/lib/api.ts'), 'utf8');
    const page = fs.readFileSync(path.resolve(__dirname, '../../web/src/app/(dashboard)/treatments/page.tsx'), 'utf8');

    it('treatment calls exist only while the API does not mount them, and the flag says so', () => {
      const mounted = table.some((r) => r.path.startsWith('/treatments'));
      expect(src).toMatch(/TREATMENTS_API_AVAILABLE\s*=\s*false/);
      expect(mounted).toBe(false);                      // if this fails: mount reviewed → flip the flag and update this test
      expect(treatmentCalls.length).toBeGreaterThan(0);
    });
    it('the treatments page shows an explicit unavailable state before issuing any request', () => {
      expect(page).toContain('Treatment plans are not available yet');
      expect(page.indexOf('!TREATMENTS_API_AVAILABLE')).toBeGreaterThan(-1);
      expect(page.indexOf('!TREATMENTS_API_AVAILABLE')).toBeLessThan(page.indexOf('useQuery({'));
    });
  });
});

describe('contract scanner: finite unions and dynamic expressions', () => {
  const table = routeTable();
  const exportSrc = (union: string, verb = 'get') => `
export const reportsApi = {
  exportCsv: (type: ${union}, params: Record<string, string>): Promise<Blob> =>
    api.${verb}(\`/billing/reports/\${type}\`, { params: { ...params, format: 'csv' } }).then(r => r.data),
};`;
  const U3 = `'daily-revenue' | 'outstanding' | 'gst'`;
  const check = (c: WebCall) => !!resolve(table, c);

  it('the real client: exportCsv expands to exactly the three billing report paths, each checked on its own', () => {
    const { calls, unsupported } = scanCalls(clientSource());
    const reports = calls.filter((c) => c.path.startsWith('/billing/reports/') && c.path !== '/billing/reports/:p');
    expect(calls.some((c) => c.path === '/billing/reports/:p')).toBe(false);   // the placeholder is gone
    for (const t of ['daily-revenue', 'outstanding', 'gst']) {
      const call = { verb: 'GET', path: `/billing/reports/${t}` };
      expect(reports).toContainEqual(call);
      expect(check(call)).toBe(true);                                          // each resolves to a mounted GET route
    }
    expect(unsupported).toEqual([]);
  });

  it('a union value with no mounted route is reported as a failure for that value only', () => {
    const { calls } = scanCalls(exportSrc(`${U3} | 'monthly-summary'`));
    expect(calls.map((c) => c.path).sort()).toEqual(['/billing/reports/daily-revenue', '/billing/reports/gst', '/billing/reports/monthly-summary', '/billing/reports/outstanding']);
    expect(calls.filter((c) => !check(c)).map((c) => c.path)).toEqual(['/billing/reports/monthly-summary']);
  });

  it('a wrong HTTP method on an expanded union is caught', () => {
    const { calls } = scanCalls(exportSrc(U3, 'post'));
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.verb === 'POST')).toBe(true);
    expect(calls.some(check)).toBe(false);                                       // the routes are GET only
  });

  it('ordinary parameters are unchanged: ${id} stays ":p" and still resolves', () => {
    const { calls, unsupported } = scanCalls("const x = { a: (id: string) => api.patch(`/patients/${id}`, {}), b: (id: string) => api.post(`/appointments/${id}/reschedule`, {}) };");
    expect(calls).toEqual([{ verb: 'PATCH', path: '/patients/:p' }, { verb: 'POST', path: '/appointments/:p/reschedule' }]);
    expect(unsupported).toEqual([]);
    expect(calls.every(check)).toBe(true);
  });

  it('a name that is typed with a non-literal type (string, alias) is an ordinary parameter, not expanded', () => {
    expect(scanCalls("const f = (type: string) => api.get(`/billing/reports/${type}`);").calls).toEqual([{ verb: 'GET', path: '/billing/reports/:p' }]);
    expect(scanCalls("const f = (type: ReportType) => api.get(`/billing/reports/${type}`);").calls).toEqual([{ verb: 'GET', path: '/billing/reports/:p' }]);
  });

  it('unsupported dynamic expressions are REPORTED, never silently ignored', () => {
    const r = scanCalls([
      "const a = (t: boolean) => api.get(`/x/${t ? 'a' : 'b'}`);",
      "const b = (id: string) => api.get(`/x/${id.trim()}/y`);",
      "const c = (id: string) => api.get(`/x/prefix-${id}`);",
    ].join('\n'));
    expect(r.calls).toEqual([]);
    expect(r.unsupported.map((u) => u.expr)).toEqual(["${t ? 'a' : 'b'}", '${id.trim()}', 'prefix-${id}']);
    expect(r.unsupported.every((u) => u.reason.length > 0 && u.verb === 'GET')).toBe(true);
  });

  it('only a union on the enclosing signature is used (the nearest declaration wins)', () => {
    const src = "const first = (type: 'a' | 'b') => 1;\n" + "const second = (type: 'gst' | 'outstanding') => api.get(`/billing/reports/${type}`);";
    expect(scanCalls(src).calls.map((c) => c.path)).toEqual(['/billing/reports/gst', '/billing/reports/outstanding']);
  });
});
