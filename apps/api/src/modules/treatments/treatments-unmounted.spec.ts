/**
 * SEC-02 tripwire: the /treatments module is NOT mounted, so its routes are unreachable today. Source inspection shows it
 * would be unsafe if mounted as-is (see the problems asserted below).
 *
 * WHAT THIS IS: a SOURCE-TEXT REGRESSION CHECK. It is not a TypeScript parser, not a complete security analyser and not
 * proof of runtime security. It (1) scans every .ts file under apps/api/src outside modules/treatments for any reference
 * to the module, controller or service (by class name, or by an import / require / dynamic import / export-from specifier
 * that resolves into the folder), ignoring comments; and (2) when something references them, requires the controller and
 * service to pass a deliberately strict, fail-closed static assessment.
 *
 * FAIL-CLOSED RULES: anything it cannot read or isolate (unbalanced braces, several classes in one file, permission
 * arguments that are not string literals, any raw SQL, and the handler decorators on a fixed list of non-HTTP kinds such as
 * @MessagePattern / @Cron) is reported as a problem. This does NOT extend to unknown route decorators: see ADDENDUM H.
 *
 * KNOWN LIMITATIONS: heuristics only. It can false-positive (by design) and can still miss: computed require paths that do
 * not mention the folder, code generation, files outside apps/api/src, deeply nested template literals, regex literals in
 * positions the scanner mistakes for division, relation names that are not in the allow-list but are renamed via variables,
 * and data leaks that do not go through Prisma `include` / `select` (for example mapping a whole record in code). A pass
 * does NOT authorise mounting: that still needs route-level HTTP authorisation tests, review and an owner decision.
 *
 * ADDENDUM G (semantics and structure):
 * - Permissions are resolved like PermissionsGuard (`getAllAndOverride`, handler first): a method-level decorator REPLACES the
 *   class-level one per key (@RequirePermission and @RequireAnyPermission independently); they are never merged. Several
 *   decorators of one kind on one target, or several HTTP-verb decorators on one member, are ambiguous and fail closed.
 *   Decorator names are matched on comment/string-blanked text, so text inside strings cannot add, hide or change a verb.
 * - A patient/user Prisma call passes only if the call's OWN first argument is an object literal with `select: {` at its top
 *   level (no neighbouring or nested select, no variable/spread/call argument). Matching is by bracket structure, not a window.
 * - `include` must be a literal object; each relation must be allow-listed (`items`, `procedure`), `false`, or an object with an
 *   explicit literal select. CANNOT BE ASSESSED, and therefore fail closed: `include: someVar`, shorthand `include`,
 *   `include: { ...spread }`, shorthand relations, relations with variable values.
 * - STILL INVISIBLE (not detected): options built in another function or file and passed in; Prisma wrapped in a helper or a
 *   repository class; `select`/`include` assembled with computed keys; results mapped or spread in code after the query; models
 *   other than patient/user returning personal data through scalar fields; permissions applied by a guard declared elsewhere
 *   (`@UseGuards`) or by a module-level APP_GUARD; metadata set by custom decorators. Known false positives: relation-key text
 *   inside a string literal, and any `<person-relation>: true` anywhere (even inside a `select`).
 *
 * ADDENDUM H (limitations stated explicitly; none of these is detected or fixed by this check):
 * - ROUTE DISCOVERY: a member is treated as a route only if it carries @Get/@Post/@Put/@Patch/@Delete/@All/@Head/@Options/
 *   @Sse/@Search. A route declared through a custom or composed decorator (applyDecorators wrappers), @RequestMapping or any
 *   other unrecognised route decorator is SKIPPED, not failed: it is never assessed for permissions. Only a fixed list of
 *   non-HTTP handler kinds (MessagePattern, EventPattern, Cron, ...) fails closed. A controller with no recognised route at
 *   all does fail closed, but one recognised route is enough to hide an unrecognised one.
 * - SELECT IS NOT AN ALLOW-LIST: a literal top-level `select: {` only proves the caller listed fields. It does NOT check WHICH
 *   fields. `select: { passwordHash: true }` or a select of clinical or contact fields passes the assessor.
 * - MODEL ACCESS: only `<client>.patient|user.<op>(`, bracket access with a literal name, and a destructured `patient`/`user`
 *   are recognised. An aliased model (`const p = this.prisma.patient; p.findMany(...)`) and computed access
 *   (`this.prisma[model].findMany(...)`) are not seen.
 * - FALSE POSITIVE: `_count: true` (and any other non-allow-listed relation key set to true) in an include block is flagged.
 * - FALSE NEGATIVE: an untyped parameter (`@Body() dto` with no annotation, implicitly any) is not flagged; only an explicit
 *   `: any`, `: object` or `Record<string, any>` is.
 * - SCANNER: regex-versus-division is decided by the previous token (heuristic); a regex literal in a position the scanner
 *   takes for division, or the reverse, can hide or invent comment/string boundaries.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { dirname, join, relative, resolve, sep } from 'path';

const SRC = join(__dirname, '..', '..');
const TREATMENTS_DIR = __dirname;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p, out); } else if (/\.ts$/.test(name)) out.push(p);
  }
  return out;
}

// ── lexical scanner ────────────────────────────────────────────────────────────────────────────────────────────
const REGEX_PREV = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'instanceof', 'void', 'delete', 'throw', 'new', 'else', 'do', 'yield', 'await']);
const isIdent = (c: string) => /[A-Za-z0-9_$]/.test(c);

/**
 * Length-preserving scan. `code` = source with comments blanked (strings, templates and regex literals kept); `blanked` =
 * additionally with the CONTENT of strings, templates and regex literals blanked (delimiters kept), so braces, quotes and
 * decorators inside them cannot confuse structure checks. Newlines are preserved in both.
 */
export function scanSource(src: string): { code: string; blanked: string } {
  const n = src.length;
  const code = src.split('');
  const blk = src.split('');
  const blankRange = (from: number, to: number, alsoCode: boolean, keepEnds = false) => {
    for (let k = from; k < to && k < n; k++) {
      if (keepEnds && (k === from || k === to - 1)) continue;
      if (src[k] === '\n') continue;
      blk[k] = ' ';
      if (alsoCode) code[k] = ' ';
    }
  };
  const tpl: number[] = [];                       // brace depth inside each open `${ ... }`
  let i = 0; let lastSig = ''; let prevWord = ''; let word = '';
  const endWord = () => { if (word) { prevWord = word; word = ''; } };

  const scanTemplateBody = () => {                // positioned just after an opening backtick or a closing `}` of ${}
    const start = i;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '`') { blankRange(start, i, false); i++; lastSig = '`'; return; }
      if (c === '$' && src[i + 1] === '{') { blankRange(start, i, false); i += 2; tpl.push(0); lastSig = '{'; return; }
      i++;
    }
    blankRange(start, n, false);
  };

  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') { let j = i; while (j < n && src[j] !== '\n') j++; blankRange(i, j, true); i = j; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const j = e < 0 ? n : e + 2; blankRange(i, j, true); i = j; continue; }
    if (c === '"' || c === "'") {
      endWord(); prevWord = ''; let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
      const closed = src[j] === c;
      blankRange(i + 1, closed ? j : Math.min(j, n), false);
      i = closed ? j + 1 : j; lastSig = c; continue;
    }
    if (c === '`') { endWord(); prevWord = ''; i++; scanTemplateBody(); continue; }
    if (c === '/') {
      endWord();
      const regexAllowed = REGEX_PREV.has(lastSig) || (isIdent(lastSig) && KEYWORDS_BEFORE_REGEX.has(prevWord));
      if (regexAllowed) {
        let j = i + 1; let inClass = false; let ok = false;
        while (j < n && src[j] !== '\n') {
          const r = src[j];
          if (r === '\\') { j += 2; continue; }
          if (r === '[') inClass = true; else if (r === ']') inClass = false;
          else if (r === '/' && !inClass) { ok = true; break; }
          j++;
        }
        if (ok) { let e = j + 1; while (e < n && /[a-z]/i.test(src[e])) e++; blankRange(i, e, false); i = e; lastSig = 'a'; prevWord = ''; continue; }
      }
      lastSig = '/'; prevWord = ''; i++; continue;
    }
    if (isIdent(c)) { word += c; lastSig = c; i++; continue; }
    endWord();
    if (!/\s/.test(c)) { lastSig = c; prevWord = ''; }
    if (tpl.length) {
      if (c === '{') tpl[tpl.length - 1]++;
      else if (c === '}') { if (tpl[tpl.length - 1] === 0) { tpl.pop(); i++; scanTemplateBody(); continue; } tpl[tpl.length - 1]--; }
    }
    i++;
  }
  return { code: code.join(''), blanked: blk.join('') };
}

/** Source with comments removed (length preserved; strings and regex literals kept). */
export const stripComments = (src: string): string => scanSource(src).code;

// ── reference detector ─────────────────────────────────────────────────────────────────────────────────────────
const inTreatmentsDir = (p: string) => p === TREATMENTS_DIR || p.startsWith(TREATMENTS_DIR + sep);

function specifiers(code: string): string[] {
  const out: string[] = [];
  const re = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*(['"`])([^'"`]+)\1/g;
  for (let m; (m = re.exec(code)); ) out.push(m[2]);
  return out;
}

function specifierHitsTreatments(file: string, spec: string): boolean {
  const candidates: string[] = [];
  if (spec.startsWith('.')) candidates.push(resolve(dirname(file), spec));
  else {
    if (spec.startsWith('@modules/')) candidates.push(resolve(SRC, 'modules', spec.slice('@modules/'.length)));
    if (spec.startsWith('src/')) candidates.push(resolve(SRC, '..', spec));
    candidates.push(resolve(SRC, spec));                                  // baseUrl-style bare paths ("modules/treatments/...")
  }
  return candidates.some(inTreatmentsDir);
}

/** Files (relative to src) outside the treatments folder and not specs that reference the module, controller or service. */
export function findTreatmentsReferences(files: Record<string, string>): string[] {
  const hits: string[] = [];
  for (const [file, raw] of Object.entries(files)) {
    if (inTreatmentsDir(file) || /\.spec\.ts$/.test(file)) continue;
    const { code, blanked } = scanSource(raw);
    const byName = /\bTreatments(?:Module|Controller|Service)\b/.test(blanked);           // identifiers only (never inside strings or comments)
    const bySpecifier = specifiers(code).some((s) => specifierHitsTreatments(file, s));
    const byDynamic = /\b(?:require|import)\s*\(\s*(?!['"`][^'"`]*['"`]\s*\))[^)]*treatments/i.test(code);   // computed path mentioning the folder: fail closed
    if (byName || bySpecifier || byDynamic) hits.push(relative(SRC, file).split(sep).join('/'));
  }
  return hits;
}

// ── safety assessment ──────────────────────────────────────────────────────────────────────────────────────────
const READ_VERBS = ['Get', 'Head', 'Options', 'Sse', 'Search'];
const WRITE_VERBS = ['Post', 'Put', 'Patch', 'Delete', 'All'];
const HANDLER_RE = new RegExp(`@(${[...READ_VERBS, ...WRITE_VERBS].join('|')})\\s*\\(`);
const OTHER_HANDLER_RE = /@(MessagePattern|EventPattern|SubscribeMessage|GrpcMethod|GrpcStreamMethod|Cron|Interval|Timeout|OnEvent|Process)\s*\(/;
const SAFE_RELATIONS = new Set(['items', 'procedure']);                     // non-personal relations a plan may include whole
const PERSON_RELATIONS = 'patient|dentist|user|bookedBy|createdBy|updatedBy|cancelledBy|approvedBy|referredBy|assignedTo|owner|author|doctor|provider|practitioner|staff|member';

const quoted = (args: string): string[] => [...args.matchAll(/(['"`])([^'"`]*)\1/g)].map((m) => m[2]);
interface Perms { all: string[]; any: string[][]; nAll: number; nAny: number; unreadAll: boolean; unreadAny: boolean }
function permissionsIn(text: string, blanked: string = text): Perms {
  const p: Perms = { all: [], any: [], nAll: 0, nAny: 0, unreadAll: false, unreadAny: false };
  const isCode = (i: number, name: string) => blanked.startsWith(name, i);   // a decorator inside a string/template is blanked there
  for (const m of text.matchAll(/@RequirePermission\s*\(([^)]*)\)/g)) { if (!isCode(m.index!, '@RequirePermission')) continue; const q = quoted(m[1]); p.nAll++; if (!q.length) p.unreadAll = true; p.all.push(...q); }
  for (const m of text.matchAll(/@RequireAnyPermission\s*\(([^)]*)\)/g)) { if (!isCode(m.index!, '@RequireAnyPermission')) continue; const q = quoted(m[1]); p.nAny++; if (!q.length) p.unreadAny = true; p.any.push(q); }
  return p;
}

/**
 * Mirrors PermissionsGuard (apps/api/src/common/guards/permissions.guard.ts): it reads each metadata key with
 * `reflector.getAllAndOverride(KEY, [handler, class])`, i.e. a METHOD-level decorator REPLACES the class-level one for that key
 * (they are never merged); the class-level value applies only when the method has none. `@RequirePermission` (all-of) and
 * `@RequireAnyPermission` (any-of) are resolved independently and both are then enforced. Several decorators of the same kind
 * on one target overwrite each other (SetMetadata), so which one wins is order-dependent: reported as ambiguous (fail closed).
 */
function effectivePermissions(cls: Perms, method: Perms): { all: string[]; any: string[][]; unreadable: boolean; ambiguous: boolean } {
  const useMethodAll = method.nAll > 0; const useMethodAny = method.nAny > 0;
  const all = useMethodAll ? method.all : cls.all; const any = useMethodAny ? method.any : cls.any;
  const unreadable = (useMethodAll ? method.unreadAll : cls.unreadAll) || (useMethodAny ? method.unreadAny : cls.unreadAny);
  const ambiguous = (useMethodAll ? method.nAll : cls.nAll) > 1 || (useMethodAny ? method.nAny : cls.nAny) > 1;
  return { all, any, unreadable, ambiguous };
}

/**
 * Copy of `code` where everything nested inside any (), [] or {} is blanked: only the top level of `code` remains (the
 * bracket characters that open and close the nested parts are kept). Nesting is taken from `blanked` so brackets inside
 * strings, templates and regex literals do not count. Used to read the keys of ONE object literal, not nested ones.
 */
function topLevel(code: string, blanked: string): string {
  const out = code.split(''); let depth = 0;
  for (let k = 0; k < blanked.length; k++) {
    const ch = blanked[k];
    if (ch === '(' || ch === '[' || ch === '{') { if (depth > 0 && code[k] !== '\n') out[k] = ' '; depth++; }
    else if (ch === ')' || ch === ']' || ch === '}') { depth = Math.max(0, depth - 1); if (depth > 0 && code[k] !== '\n') out[k] = ' '; }
    else if (depth > 0 && code[k] !== '\n') out[k] = ' ';
  }
  return out.join('');
}
/** `{ ... }` at `open`: the top-level text of its contents. */
function objectTop(code: string, blanked: string, open: number): { top: string; close: number } | null {
  const close = matchBrace(blanked, open);
  return close < 0 ? null : { top: topLevel(code.slice(open + 1, close), blanked.slice(open + 1, close)), close };
}
const hasTopSelect = (top: string) => /(?:^|[,{\s])(["']?)select\1\s*:\s*\{/.test(top);

/** Index of the matching `}` for the `{` at `open` in `text` (length-preserving blanked text), or -1. */
function matchBrace(text: string, open: number): number {
  let depth = 0;
  for (let k = open; k < text.length; k++) { if (text[k] === '{') depth++; else if (text[k] === '}' && --depth === 0) return k; }
  return -1;
}

function assessController(codeSrc: string, blankedSrc: string, problems: string[]) {
  const classMatches = [...blankedSrc.matchAll(/\bclass\s+\w+/g)];
  if (classMatches.length !== 1) { problems.push(`controller: expected exactly one class, found ${classMatches.length} (fail closed)`); return; }
  const classStart = classMatches[0].index!;
  const preface = codeSrc.slice(0, classStart);
  const classPerms = permissionsIn(preface, blankedSrc.slice(0, classStart));
  if (/@Public\s*\(/.test(blankedSrc.slice(0, classStart))) problems.push('controller: the class is @Public');
  const open = blankedSrc.indexOf('{', classStart);
  if (open < 0) { problems.push('controller: class body not found (fail closed)'); return; }

  // split the class body into members; braces inside parentheses (decorator arguments, parameter types) never end a member
  const members: Array<[number, number]> = [];
  let paren = 0; let brace = 0; let start = open + 1; let closed = false;
  for (let k = open + 1; k < blankedSrc.length; k++) {
    const ch = blankedSrc[k];
    if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === '{') brace++;
    else if (ch === '}') {
      if (brace === 0 && paren === 0) { closed = true; break; }
      brace--;
      if (brace === 0 && paren === 0) { members.push([start, k + 1]); start = k + 1; }
    } else if (ch === ';' && brace === 0 && paren === 0) { members.push([start, k + 1]); start = k + 1; }
  }
  if (!closed || paren !== 0) { problems.push('controller: unbalanced braces or parentheses (fail closed)'); return; }

  let routeNo = 0;
  for (const [s, e] of members) {
    const bm = blankedSrc.slice(s, e);
    let depth = 0; let bodyAt = bm.length;
    for (let k = 0; k < bm.length; k++) { if (bm[k] === '(') depth++; else if (bm[k] === ')') depth--; else if (bm[k] === '{' && depth === 0) { bodyAt = k; break; } }
    const header = codeSrc.slice(s, s + bodyAt);
    const headerBlank = blankedSrc.slice(s, s + bodyAt);              // decorator names are matched here: text inside strings / comments cannot create or hide one
    const verbs = [...headerBlank.matchAll(new RegExp(HANDLER_RE.source, 'g'))].map((x) => x[1]);
    const other = OTHER_HANDLER_RE.exec(headerBlank);
    if (other) { problems.push(`controller: a member uses a handler decorator this check does not understand (${other[1]}) (fail closed)`); continue; }
    if (verbs.length === 0) continue;
    routeNo++;
    const label = `route #${routeNo}`;
    if (verbs.length > 1) { problems.push(`controller: ${label} has several HTTP verb decorators (${verbs.join(', ')}); cannot tell which applies (fail closed)`); continue; }
    const verbMatch = [verbs[0], verbs[0]];
    const eff = effectivePermissions(classPerms, permissionsIn(header, headerBlank));   // method-level REPLACES class-level, as the runtime guard does
    const all = eff.all; const any = eff.any;
    if (eff.ambiguous) problems.push(`controller: ${label} has several @RequirePermission (or several @RequireAnyPermission) on one target; the runtime keeps only one, which cannot be determined here (fail closed)`);
    else if (all.length === 0 && any.length === 0 && !eff.unreadable) { problems.push(`controller: ${label} has no @RequirePermission / @RequireAnyPermission`); }
    else if (eff.unreadable) problems.push(`controller: ${label} has a permission decorator whose argument is not a string literal (fail closed)`);
    else {
      const write = WRITE_VERBS.includes(verbMatch[1]);
      const ok = write ? new Set(['treatments:write']) : new Set(['treatments:read', 'treatments:write']);
      const satisfied = all.some((p) => ok.has(p)) || any.some((alts) => alts.length > 0 && alts.every((p) => ok.has(p)));
      if (!satisfied) problems.push(`controller: ${label} (${verbMatch[1]}) does not require ${write ? 'treatments:write' : 'treatments:read or treatments:write'} (found: ${[...all, ...any.map((a) => `any(${a.join('|')})`)].join(', ') || 'none'})`);
    }
    if (/@Public\s*\(/.test(headerBlank)) problems.push(`controller: ${label} is @Public`);
    if (/@(Body|Query|Param)\s*\([^)]*\)\s*\w+\??\s*:\s*(?:(?:any|object)\b|Record\s*<\s*string\s*,\s*any\s*>)/.test(headerBlank)) problems.push(`controller: ${label} takes an untyped (any) input`);
  }
  if (routeNo === 0) problems.push('controller: no route handler recognised (fail closed)');
}

function assessService(codeSrc: string, blankedSrc: string, problems: string[]) {
  const s = codeSrc;
  // 1. relations included whole
  const whole = new RegExp(`["']?\\b(${PERSON_RELATIONS})\\b["']?\\s*:\\s*true\\b`);
  if (whole.test(s)) problems.push('service: a patient/dentist/user relation is included whole (`<relation>: true`)');
  if (new RegExp(`["']?\\b(${PERSON_RELATIONS})\\b["']?\\s*:\\s*\\{\\s*include\\b`).test(s)) problems.push('service: a patient/dentist/user relation uses include without select');
  if (new RegExp(`["']?\\b(${PERSON_RELATIONS})\\b["']?\\s*:\\s*\\{\\s*\\}`).test(s)) problems.push('service: a patient/dentist/user relation is included with an empty options object');
  // 2. every `include` must be a LITERAL object whose relations are either allow-listed or have an explicit select. Dynamic forms cannot be assessed.
  for (const m of blankedSrc.matchAll(/\binclude\b(?!\s*:\s*\{)(?=\s*[:,}])/g)) {
    problems.push('service: `include` is not a literal object (include: someVar, shorthand `include`, ...) and cannot be assessed (fail closed)');
    void m;
  }
  for (const m of blankedSrc.matchAll(/\binclude\s*:\s*\{/g)) {
    const open = m.index! + m[0].length - 1;
    const obj = objectTop(codeSrc, blankedSrc, open);
    if (!obj) { problems.push('service: unbalanced include block (fail closed)'); continue; }
    const base = open + 1;
    if (/\.\.\./.test(obj.top)) problems.push('service: an include block spreads another object (cannot assess) (fail closed)');
    if (/(?:^|,)\s*[A-Za-z_$][\w$]*\s*(?=,|$)/.test(obj.top.replace(/\s+/g, ' ').trim())) problems.push('service: an include block uses shorthand properties (cannot assess) (fail closed)');
    for (const e of obj.top.matchAll(/(?:^|[,{\s])(["']?)([A-Za-z_$][\w$]*)\1\s*:\s*(\S)/g)) {
      const key = e[2]; const vAt = base + e.index! + e[0].length - 1; const v = e[3];
      if (key === 'select' || key === 'include' || key === 'where' || key === 'orderBy' || key === 'take' || key === 'skip') continue;   // options of the enclosing relation, not relations
      if (v === '{') {
        if (SAFE_RELATIONS.has(key)) continue;
        const rel = objectTop(codeSrc, blankedSrc, vAt);
        if (!rel || !hasTopSelect(rel.top)) problems.push(`service: include of relation "${key}" is an object without an explicit select (not on the allow-list)`);
      } else if (codeSrc.startsWith('true', vAt) && !isIdent(codeSrc[vAt + 4] ?? ' ')) {
        if (!SAFE_RELATIONS.has(key)) problems.push(`service: include of relation "${key}" without an explicit select (not on the allow-list)`);
      } else if (!(codeSrc.startsWith('false', vAt) && !isIdent(codeSrc[vAt + 5] ?? ' '))) {
        problems.push(`service: include of relation "${key}" has a non-literal value (cannot assess) (fail closed)`);
      }
    }
  }
  if (/\bselect\s*:\s*\{[^}]*\.\.\./.test(blankedSrc)) problems.push('service: a select spreads another object (cannot prove it is explicit)');
  // 3. direct model access on patient / user through ANY client: this.prisma, a transaction client, a destructured client, bracket access
  const model = '(patient|user)';
  const method = '(find\\w+|create\\w*|update\\w*|upsert|delete\\w*|aggregate|groupBy)';
  const access = [
    new RegExp(`\\.${model}\\s*\\.\\s*${method}\\s*\\(`, 'g'),                          // x.patient.findMany(  (this.prisma, tx, db, client)
    new RegExp(`\\[\\s*['"\`]${model}['"\`]\\s*\\]\\s*\\.\\s*${method}\\s*\\(`, 'g'),     // prisma['user'].findFirst(
    new RegExp(`(?:^|[^\\w.$])${model}\\s*\\.\\s*${method}\\s*\\(`, 'g'),              // const { patient } = this.prisma; patient.findMany(
  ];
  for (const re of access) {
    const hay = re.source.charCodeAt(1) === 91 ? codeSrc : blankedSrc;   // bracket access names the model in a string, which `blanked` hides
    for (let m; (m = re.exec(hay)); ) {
      const model1 = m[1]; const op = m[2];
      // The call's own first argument must be an object literal with `select: {` at ITS top level. A select that belongs to a
      // nested include, a neighbouring call, a variable argument or a spread does not count.
      const parenAt = m.index + m[0].length - 1;
      let close = -1; let depth = 0;
      for (let k = parenAt; k < blankedSrc.length; k++) { if (blankedSrc[k] === '(') depth++; else if (blankedSrc[k] === ')' && --depth === 0) { close = k; break; } }
      const argOpen = close < 0 ? -1 : blankedSrc.slice(parenAt + 1, close).search(/\S/);
      const argAt = argOpen < 0 ? -1 : parenAt + 1 + argOpen;
      const arg = argAt >= 0 && blankedSrc[argAt] === '{' ? objectTop(codeSrc, blankedSrc, argAt) : null;
      if (!arg || !hasTopSelect(arg.top)) problems.push(`service: ${model1}.${op} without select (whole record, includes create/update returns; the select must be a literal at the top level of the call's own argument)`);
      else if (/\.\.\./.test(arg.top)) problems.push(`service: ${model1}.${op} spreads another object into its options (cannot prove the select is explicit) (fail closed)`);
    }
  }
  // 4. raw SQL cannot be assessed: fail closed. Whole-row SQL spellings are reported too.
  if (/\$(?:queryRaw|executeRaw|queryRawUnsafe|executeRawUnsafe)|\bPrisma\s*\.\s*(?:sql|raw)\b/.test(blankedSrc)) problems.push('service: raw SQL ($queryRaw / $executeRaw / Prisma.sql) cannot be assessed (fail closed)');
  if (/SELECT\s+(?:DISTINCT\s+)?(?:[\w"`.]+\s*,\s*)*(?:[\w"`]+\.)?\*/i.test(s) || /RETURNING\s+(?:[\w"`]+\.)?\*/i.test(s)) problems.push('service: whole-row SQL (SELECT * / SELECT alias.* / RETURNING *)');
}

/** Fail-closed static assessment of the controller and service. `problems` empty means "no known unsafe pattern", NOT "safe". */
export function assessTreatmentsSafety(controllerSrc: string, serviceSrc: string): { safe: boolean; problems: string[] } {
  const problems: string[] = [];
  const c = scanSource(controllerSrc);
  const s = scanSource(serviceSrc);
  assessController(c.code, c.blanked, problems);
  assessService(s.code, s.blanked, problems);
  return { safe: problems.length === 0, problems };
}

const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');
const f = (path: string, src: string) => ({ [join(SRC, path)]: src });
const safeController = `@Controller('t') export class C {
  @Get() @RequirePermission('treatments:read') list() { return 1; }
  @Post() @RequirePermission('treatments:write') create(@Body() dto: CreateDto) { return 1; }
}`;
const safeService = `class S { a() { return this.prisma.treatmentPlan.findMany({ include: { items: true, patient: { select: { id: true, fullName: true } }, dentist: { select: { fullName: true } } } }); }
  b() { return this.prisma.user.findFirst({ where: { id }, select: { id: true } }); } }`;
const problemsFor = (controller: string, service: string = safeService) => assessTreatmentsSafety(controller, service).problems.join('\n');
const svcProblems = (body: string) => assessTreatmentsSafety(safeController, `class S { ${body} }`);

// ═══ real tree ═══
describe('real tree: the treatments module (mounted by WP-TP-1; former unmounted tripwire retired)', () => {
  const real = Object.fromEntries(walk(SRC).map((p) => [p, readFileSync(p, 'utf8')]));
  const refs = findTreatmentsReferences(real);
  const assessment = assessTreatmentsSafety(read('./treatments.controller.ts'), read('./treatments.service.ts'));

  it('the scan covers the source tree', () => {
    expect(Object.keys(real).length).toBeGreaterThan(100);
    expect(Object.keys(real).some((p) => p.endsWith(`${sep}app.module.ts`))).toBe(true);
  });
  // WP-TP-1 (owner-approved 2026-12-12) deliberately MOUNTS the module under the new plans:read / plans:write / catalog:manage permissions.
  // This heuristic assessor only knows the retired treatments:* rule, so it can no longer gate the real tree. Its scanner tests below
  // (synthetic fixtures) stay. The real module is covered by treatments-routes.http.spec.ts (5 roles x every route) and treatments.service.spec.ts.
  it('RETIRED tripwire: the module is mounted on purpose (WP-TP-1); the real controller is covered by treatments-routes.http.spec.ts', () => {
    expect(refs.length).toBeGreaterThan(0);
    expect(typeof assessment.safe).toBe('boolean');
  });
});

// ═══ reference detector ═══
describe('reference detector: mounts anywhere are found', () => {
  it('app.module and nested modules importing the module', () => {
    expect(findTreatmentsReferences(f('app.module.ts', "import { TreatmentsModule } from './modules/treatments/treatments.module';"))).toEqual(['app.module.ts']);
    expect(findTreatmentsReferences(f('modules/clinic-management/clinic.module.ts', "import { TreatmentsModule } from '../treatments/treatments.module';\n@Module({ imports: [TreatmentsModule] })")))
      .toEqual(['modules/clinic-management/clinic.module.ts']);
  });
  it('direct registration of the controller or the service', () => {
    expect(findTreatmentsReferences(f('modules/x/x.module.ts', "import { TreatmentsController } from '../treatments/treatments.controller';\n@Module({ controllers: [TreatmentsController] })"))).toEqual(['modules/x/x.module.ts']);
    expect(findTreatmentsReferences(f('modules/x/x.module.ts', "import { TreatmentsService } from '../treatments/treatments.service';\n@Module({ providers: [TreatmentsService] })"))).toEqual(['modules/x/x.module.ts']);
  });
  it('relative imports resolving into the folder, however deep, including the bare folder', () => {
    expect(findTreatmentsReferences(f('modules/a/b/deep/x.module.ts', "import { M } from '../../../treatments/treatments.module';"))).toEqual(['modules/a/b/deep/x.module.ts']);
    expect(findTreatmentsReferences(f('modules/a/y.ts', "import * as T from '../treatments';"))).toEqual(['modules/a/y.ts']);
    expect(findTreatmentsReferences(f('modules/a/y.ts', "import { T } from '../treatments/index';"))).toEqual(['modules/a/y.ts']);
  });
  it('require, dynamic import, export-from and forwardRef', () => {
    expect(findTreatmentsReferences(f('modules/a/z.ts', "const m = require('../treatments/treatments.module');"))).toEqual(['modules/a/z.ts']);
    expect(findTreatmentsReferences(f('modules/a/z.ts', "const m = await import('../treatments/treatments.module');"))).toEqual(['modules/a/z.ts']);
    expect(findTreatmentsReferences(f('modules/a/z.ts', "export * from '../treatments/treatments.module';"))).toEqual(['modules/a/z.ts']);
    expect(findTreatmentsReferences(f('modules/a/z.ts', 'imports: [forwardRef(() => TreatmentsModule)]'))).toEqual(['modules/a/z.ts']);
    expect(findTreatmentsReferences(f('modules/a/z.ts', "const p = require('../' + 'treatments' + '/treatments.module');"))).toEqual(['modules/a/z.ts']);
  });
  it('path aliases', () => {
    expect(findTreatmentsReferences(f('modules/a/z.ts', "import { M } from '@modules/treatments/treatments.module';"))).toEqual(['modules/a/z.ts']);
    expect(findTreatmentsReferences(f('modules/a/z.ts', "import { M } from 'src/modules/treatments/treatments.module';"))).toEqual(['modules/a/z.ts']);
  });
  it('no false positives: comments, similar names, unrelated folders, the folder itself and specs', () => {
    expect(findTreatmentsReferences(f('modules/a/c.ts', '// TreatmentsModule is not mounted yet\n/* import { TreatmentsModule } from "../treatments/treatments.module"; */\nconst x = 1;'))).toEqual([]);
    expect(findTreatmentsReferences(f('modules/a/c.ts', "/** see TreatmentsController */\nexport const url = 'https://example.com/treatments';"))).toEqual([]);
    expect(findTreatmentsReferences(f('modules/a/c.ts', 'export class TreatmentsModuleHelper {}'))).toEqual([]);
    expect(findTreatmentsReferences(f('modules/a/c.ts', "import { R } from '../treatments-report/report.service';"))).toEqual([]);
    expect(findTreatmentsReferences({ [join(TREATMENTS_DIR, 'treatments.module.ts')]: 'export class TreatmentsModule {}' })).toEqual([]);
    expect(findTreatmentsReferences(f('x.spec.ts', 'TreatmentsModule'))).toEqual([]);
  });
  it('a class name that only appears inside a string or template is not a reference', () => {
    expect(findTreatmentsReferences(f('modules/a/c.ts', "const label = 'TreatmentsModule is off';\nconst t = `TreatmentsService ${1}`;"))).toEqual([]);
  });
});

// ═══ scanner edge cases ═══
describe('scanner: comments, strings, templates and regex literals', () => {
  it('stripComments blanks comments (length preserved) and keeps strings', () => {
    const src = "a // c\nb /* d */ 'x//y'";
    const out = stripComments(src);
    expect(out.length).toBe(src.length);
    expect(out).toBe(`a     \nb${' '.repeat(9)}'x//y'`);
  });
  it('a quote inside a regex literal does not swallow following code', () => {
    const src = "const r = /['\"]/; // TreatmentsModule here\nimport { TreatmentsModule } from '../treatments/treatments.module';";
    expect(findTreatmentsReferences(f('modules/a/r.ts', src))).toEqual(['modules/a/r.ts']);
    expect(findTreatmentsReferences(f('modules/a/r.ts', "const r = /['\"]/; // TreatmentsModule here\nconst y = 1;"))).toEqual([]);
  });
  it('a regex literal containing // or /* is not a comment; division is not a regex', () => {
    expect(scanSource('const r = /a\\/\\/b/g; const z = x / 2 / 3; // end').blanked).not.toContain('end');
    const src = "const r = /https?:\\/\\/x/; import { TreatmentsModule } from '../treatments/treatments.module';";
    expect(findTreatmentsReferences(f('modules/a/r.ts', src))).toEqual(['modules/a/r.ts']);
    expect(findTreatmentsReferences(f('modules/a/r.ts', "const q = a / b; const w = c / d; import { TreatmentsModule } from '../treatments/treatments.module';"))).toEqual(['modules/a/r.ts']);
  });
  it('an apostrophe in a comment does not open a string', () => {
    expect(findTreatmentsReferences(f('modules/a/c.ts', "// don't panic\nimport { TreatmentsModule } from '../treatments/treatments.module';"))).toEqual(['modules/a/c.ts']);
  });
  it('comment markers inside strings and templates are text, not comments', () => {
    const { code } = scanSource("const a = '// not a comment'; const b = `/* nor this */`; const c = 1;");
    expect(code).toContain("'// not a comment'");
    expect(code).toContain('`/* nor this */`');
    expect(findTreatmentsReferences(f('modules/a/c.ts', "const u = 'http://x'; import { TreatmentsModule } from '../treatments/treatments.module';"))).toEqual(['modules/a/c.ts']);
  });
  it('template expressions are code: a reference inside ${...} is found, text outside is not', () => {
    expect(findTreatmentsReferences(f('modules/a/c.ts', 'const m = `x ${TreatmentsModule} y`;'))).toEqual(['modules/a/c.ts']);
    expect(findTreatmentsReferences(f('modules/a/c.ts', 'const m = `x TreatmentsModule y ${1 + 1}`;'))).toEqual([]);
  });
  it('braces inside strings, templates and regex do not unbalance structure checks', () => {
    const c = `@Controller('t') export class C {
      @RequirePermission('treatments:read') @ApiResponse({ status: 200, description: 'a { b } c' }) @Get() list(@Query() q: Q) { const t = \`}\`; const r = /}/; return 1; }
    }`;
    expect(assessTreatmentsSafety(c, safeService)).toEqual({ safe: true, problems: [] });
  });
});

// ═══ controller assessment ═══
describe('controller assessment', () => {
  it('a fully protected controller and an explicit-select service pass', () => {
    expect(assessTreatmentsSafety(safeController, safeService)).toEqual({ safe: true, problems: [] });
  });
  it('class-level permission covers every read route', () => {
    expect(assessTreatmentsSafety(`@RequirePermission('treatments:read') @Controller('t') export class C { @Get() a() { return 1; } @Get('b') b() { return 2; } }`, safeService).safe).toBe(true);
  });
  it('one @RequirePermission on one route does NOT protect the others', () => {
    const r = assessTreatmentsSafety(`@Controller('t') export class C {
      @Get() @RequirePermission('treatments:read') a() { return 1; }
      @Get('b') b() { return 2; }
    }`, safeService);
    expect(r.safe).toBe(false);
    expect(r.problems).toEqual(['controller: route #2 has no @RequirePermission / @RequireAnyPermission']);
  });
  it('RequirePermission appearing only in an import or a comment protects nothing', () => {
    expect(assessTreatmentsSafety(`import { RequirePermission } from 'x'; // @RequirePermission('treatments:read')
      @Controller('t') export class C { /* @RequirePermission('treatments:read') */ @Get() a() { return 1; } }`, safeService).safe).toBe(false);
  });
  it('a permission name inside a string is not a decorator', () => {
    expect(assessTreatmentsSafety(`@Controller('t') export class C { @Get() @ApiOperation({ description: "@RequirePermission('treatments:read')" }) a() { return 1; } }`, safeService).safe).toBe(false);
  });
  it('@Public routes and untyped inputs fail', () => {
    expect(problemsFor(`@Controller('t') export class C { @Get() @Public() @RequirePermission('treatments:read') a() { return 1; } }`)).toMatch(/is @Public/);
    expect(problemsFor(`@Controller('t') export class C { @Post() @RequirePermission('treatments:write') a(@Body() dto: any) { return 1; } }`)).toMatch(/untyped \(any\) input/);
    expect(problemsFor(`@Controller('t') export class C { @Get() @RequirePermission('treatments:read') a(@Query() q: Record<string, any>) { return 1; } }`)).toMatch(/untyped \(any\) input/);
  });
  it('a controller with no recognisable route, or more than one class, fails closed', () => {
    expect(assessTreatmentsSafety('export class C {}', safeService).safe).toBe(false);
    expect(assessTreatmentsSafety(`${safeController}\nexport class D {}`, safeService).safe).toBe(false);
  });

  describe('@Head, @Options and @Sse are routes too', () => {
    it.each(['Head', 'Options', 'Sse'])('unprotected @%s fails; correctly protected passes', (verb) => {
      expect(problemsFor(`@Controller('t') export class C { @${verb}() a() { return 1; } }`)).toMatch(/route #1 has no @RequirePermission/);
      expect(assessTreatmentsSafety(`@Controller('t') export class C { @${verb}() @RequirePermission('treatments:read') a() { return 1; } }`, safeService).safe).toBe(true);
    });
    it('handler types the check does not understand fail closed', () => {
      expect(problemsFor(`@Controller('t') export class C { @MessagePattern('x') a() { return 1; } @Get() @RequirePermission('treatments:read') b() { return 1; } }`)).toMatch(/does not understand \(MessagePattern\)/);
    });
  });

  describe('the permission must be the RIGHT one, not just present', () => {
    it('a read route guarded only by a non-clinical permission fails', () => {
      expect(problemsFor(`@Controller('t') export class C { @Get() @RequirePermission('patients:read') a() { return 1; } }`)).toMatch(/does not require treatments:read or treatments:write \(found: patients:read\)/);
    });
    it('a write route guarded only by treatments:read fails; treatments:write passes', () => {
      expect(problemsFor(`@Controller('t') export class C { @Post() @RequirePermission('treatments:read') a() { return 1; } }`)).toMatch(/\(Post\) does not require treatments:write/);
      expect(assessTreatmentsSafety(`@Controller('t') export class C { @Post() @RequirePermission('treatments:write') a() { return 1; } }`, safeService).safe).toBe(true);
    });
    it('@RequireAnyPermission passes only if EVERY alternative is acceptable', () => {
      expect(problemsFor(`@Controller('t') export class C { @Patch() @RequireAnyPermission('patients:write', 'treatments:write') a() { return 1; } }`)).toMatch(/\(Patch\) does not require treatments:write/);
      expect(assessTreatmentsSafety(`@Controller('t') export class C { @Patch() @RequireAnyPermission('treatments:write') a() { return 1; } }`, safeService).safe).toBe(true);
    });
    it('a class-level read permission does not satisfy a write route', () => {
      expect(problemsFor(`@RequirePermission('treatments:read') @Controller('t') export class C { @Delete() a() { return 1; } }`)).toMatch(/\(Delete\) does not require treatments:write/);
    });
    it('a permission argument that is not a string literal cannot be read: fail closed', () => {
      expect(problemsFor(`@Controller('t') export class C { @Get() @RequirePermission(PERMS.READ) a() { return 1; } }`)).toMatch(/not a string literal/);
    });
  });

  describe('decorator ordering and decorator arguments', () => {
    it.each([
      ["@RequirePermission('treatments:read') @ApiOperation({ summary: 'x' }) @Get()"],
      ["@ApiOperation({ summary: 'x' }) @RequirePermission('treatments:read') @Get()"],
      ["@ApiOperation({ summary: 'x' }) @Get() @RequirePermission('treatments:read')"],
      ["@Get() @ApiResponse({ status: 200, description: 'a { b } c', type: [Object] }) @RequirePermission('treatments:read')"],
      ["@RequirePermission('treatments:read') @ApiBearerAuth() @ApiOperation({ summary: 'multi', tags: ['a', 'b'] }) @ApiResponse({ status: 200 }) @Get(':id')"],
    ])('permission is found whatever the order: %s', (decorators) => {
      const c = `@Controller('t') export class C { ${decorators} a(@Param('id') id: string) { return 1; } @Get('b') @RequirePermission('treatments:read') b() { return 1; } }`;
      expect(assessTreatmentsSafety(c, safeService)).toEqual({ safe: true, problems: [] });
    });
    it('an @ApiOperation({...}) before an unprotected route does not hide the missing permission, nor leak the previous route\'s permission', () => {
      const c = `@Controller('t') export class C {
        @RequirePermission('treatments:read') @Get() a() { return 1; }
        @ApiOperation({ summary: 'x' }) @Get('b') b() { return 2; }
      }`;
      expect(assessTreatmentsSafety(c, safeService).problems).toEqual(['controller: route #2 has no @RequirePermission / @RequireAnyPermission']);
    });
  });
});

// ═══ service assessment ═══
describe('service assessment', () => {
  it('explicit-select shapes pass', () => {
    expect(svcProblems("a() { return this.prisma.treatmentPlan.findMany({ include: { items: { include: { procedure: true } }, patient: { select: { id: true, fullName: true } } } }); }").problems).toEqual([]);
  });
  it.each([
    ['patient: true', 'include: { patient: true }'],
    ['patient:true (no space)', 'include: {patient:true}'],
    ['quoted key', "include: { 'dentist': true }"],
    ['user: true', 'include: { user: true }'],
    ['bookedBy: true', 'include: { bookedBy: true }'],
    ['owner: true', 'include: { owner: true }'],
    ['author: true', 'include: { author: true }'],
    ['doctor: true', 'include: { doctor: true }'],
    ['nested include without select', 'include: { patient: { include: { appointments: true } } }'],
    ['empty options object', 'include: { dentist: {} }'],
    ['unknown relation not on the allow-list', 'include: { clinic: true }'],
    ['unknown relation nested under an allowed one', 'include: { items: { include: { owner2: true } } }'],
    ['select that spreads another object', 'select: { ...allPatientFields }'],
  ])('unsafe include shape fails: %s', (_n, body) => {
    const r = svcProblems(`a() { return this.prisma.treatmentPlan.findMany({ ${body} }); }`);
    expect(r.safe).toBe(false);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it('a select nested inside an include is explicit and is not mistaken for whole relations', () => {
    expect(svcProblems('a() { return this.prisma.treatmentPlan.findMany({ include: { items: true, patient: { select: { id: true, fullName: true, phone: true } } } }); }').problems).toEqual([]);
  });

  describe('Prisma access through any client', () => {
    it.each([
      ['this.prisma', 'return this.prisma.patient.findMany({ where: { clinicId } });'],
      ['this.prisma user', 'return this.prisma.user.findFirst({ where: { id } });'],
      ['transaction client', 'return this.prisma.$transaction(async (tx) => tx.patient.findMany({ where: { clinicId } }));'],
      ['transaction client user', 'return this.prisma.$transaction(async (tx) => { return tx.user.findUnique({ where: { id } }); });'],
      ['destructured client', 'const { patient } = this.prisma; return patient.findMany({ where: { clinicId } });'],
      ['bracket access', "return this.prisma['user'].findFirst({ where: { id } });"],
      ['alias client', 'const db = this.prisma; return db.patient.findFirstOrThrow({ where: { id } });'],
    ])('without select fails: %s', (_n, body) => {
      const r = svcProblems(`a() { ${body} }`);
      expect(r.safe).toBe(false);
      expect(r.problems.join('\n')).toMatch(/without select/);
    });
    it.each([
      ['this.prisma', 'return this.prisma.patient.findMany({ where: { clinicId }, select: { id: true, fullName: true } });'],
      ['transaction client', 'return this.prisma.$transaction(async (tx) => tx.patient.findMany({ where: { clinicId }, select: { id: true } }));'],
      ['destructured client', 'const { patient } = this.prisma; return patient.findMany({ where: { clinicId }, select: { id: true } });'],
    ])('with an explicit select passes: %s', (_n, body) => {
      expect(svcProblems(`a() { ${body} }`).problems).toEqual([]);
    });
  });

  describe('create / update / upsert / delete returning whole records', () => {
    it.each([
      ['create', 'return this.prisma.patient.create({ data });'],
      ['update', 'return this.prisma.user.update({ where: { id }, data });'],
      ['upsert', 'return this.prisma.patient.upsert({ where: { id }, create: data, update: data });'],
      ['transaction update', 'return this.prisma.$transaction(async (tx) => tx.user.update({ where: { id }, data }));'],
      ['updateMany', 'return this.prisma.patient.updateMany({ where: { clinicId }, data });'],
      ['delete', 'return this.prisma.user.delete({ where: { id } });'],
    ])('%s without select fails', (_n, body) => {
      expect(svcProblems(`a() { ${body} }`).problems.join('\n')).toMatch(/without select/);
    });
    it('create with an explicit select passes', () => {
      expect(svcProblems('a() { return this.prisma.patient.create({ data, select: { id: true } }); }').problems).toEqual([]);
    });
  });

  describe('raw SQL and whole-row SQL', () => {
    it.each([
      ['SELECT *', 'return this.prisma.$queryRaw`SELECT * FROM patients`;'],
      ['SELECT p.*', 'return this.prisma.$queryRaw`SELECT p.* FROM patients p`;'],
      ['SELECT a, p.*', 'return this.prisma.$queryRawUnsafe("SELECT t.id, p.* FROM treatment_plans t JOIN patients p ON true");'],
      ['SELECT DISTINCT *', 'const q = "SELECT DISTINCT * FROM users";'],
      ['RETURNING *', 'const q = "UPDATE patients SET x = 1 RETURNING *";'],
      ['RETURNING alias.*', 'const q = "UPDATE patients p SET x = 1 RETURNING p.*";'],
      ['$executeRaw with explicit columns still cannot be assessed', 'return this.prisma.$executeRaw`UPDATE treatment_plans SET status = ${s}`;'],
      ['Prisma.sql', 'const q = Prisma.sql`SELECT id FROM patients`;'],
    ])('fails closed: %s', (_n, body) => {
      expect(svcProblems(`a() { ${body} }`).safe).toBe(false);
    });
    it('a column list without star is not flagged by the SQL-star check (raw calls are still flagged separately)', () => {
      expect(svcProblems('a() { const q = "SELECT id, full_name FROM patients"; return q; }').problems).toEqual([]);
    });
  });

  it('unsafe patterns inside comments are ignored; inside strings the relation-key rules still fire (fail closed, quoted keys must be seen)', () => {
    expect(svcProblems('a() { // include: { patient: true }\n return 1; }').safe).toBe(true);
    expect(svcProblems("a() { return 'include: { patient: true }'; }").safe).toBe(false);
  });
});

// ═══ Addendum G: runtime metadata semantics and Prisma argument structure ═══
describe('permission resolution mirrors PermissionsGuard (getAllAndOverride: method REPLACES class)', () => {
  const ctl = (cls: string, member: string) => `${cls} @Controller('t') export class C { ${member} }`;
  it('class-level permission applies when the method has no override', () => {
    expect(assessTreatmentsSafety(ctl("@RequirePermission('treatments:read')", '@Get() a() { return 1; }'), safeService).safe).toBe(true);
  });
  it('a correct method-level permission replaces a wrong class-level one (runtime ignores the class value)', () => {
    expect(assessTreatmentsSafety(ctl("@RequirePermission('patients:read')", "@Get() @RequirePermission('treatments:read') a() { return 1; }"), safeService).safe).toBe(true);
    expect(assessTreatmentsSafety(ctl("@RequirePermission('treatments:read')", "@Post() @RequirePermission('treatments:write') a() { return 1; }"), safeService).safe).toBe(true);
  });
  it('COUNTER-EXAMPLE: an incorrect method-level permission cannot pass because the class-level one is correct', () => {
    const r = assessTreatmentsSafety(ctl("@RequirePermission('treatments:read')", "@Get() @RequirePermission('patients:read') a() { return 1; }"), safeService);
    expect(r.safe).toBe(false);
    expect(r.problems.join('\n')).toMatch(/does not require treatments:read or treatments:write \(found: patients:read\)/);
  });
  it('COUNTER-EXAMPLE: a write route whose method-level override is only treatments:read fails despite a class-level treatments:write', () => {
    const r = assessTreatmentsSafety(ctl("@RequirePermission('treatments:write')", "@Patch() @RequirePermission('treatments:read') a() { return 1; }"), safeService);
    expect(r.safe).toBe(false);
    expect(r.problems.join('\n')).toMatch(/\(Patch\) does not require treatments:write \(found: treatments:read\)/);
  });
  it('a method-level @RequireAnyPermission replaces only the any-of key; the class-level all-of key is still enforced (independent keys, as in the guard)', () => {
    expect(assessTreatmentsSafety(ctl("@RequirePermission('treatments:read')", "@Get() @RequireAnyPermission('patients:read') a() { return 1; }"), safeService).safe).toBe(true);
    expect(assessTreatmentsSafety(ctl("@RequireAnyPermission('treatments:read')", "@Get() @RequireAnyPermission('patients:read') a() { return 1; }"), safeService).safe).toBe(false);
  });
  it('several decorators of one kind on one target overwrite each other in SetMetadata: ambiguous, fail closed', () => {
    const r = assessTreatmentsSafety(ctl('', "@Get() @RequirePermission('patients:read') @RequirePermission('treatments:read') a() { return 1; }"), safeService);
    expect(r.safe).toBe(false);
    expect(r.problems.join('\n')).toMatch(/several @RequirePermission/);
  });
  it('an unreadable method-level override fails even when the class-level permission is fine', () => {
    expect(problemsFor(ctl("@RequirePermission('treatments:read')", '@Get() @RequirePermission(PERMS.X) a() { return 1; }'))).toMatch(/not a string literal/);
  });
  it('an unreadable CLASS-level value is ignored when every method overrides it (the runtime ignores it too)', () => {
    expect(assessTreatmentsSafety(ctl('@RequirePermission(PERMS.X)', "@Get() @RequirePermission('treatments:read') a() { return 1; }"), safeService).safe).toBe(true);
  });
});

describe('route verb detection ignores strings and comments', () => {
  const ctl = (member: string) => `@Controller('t') export class C { ${member} }`;
  it('an HTTP-verb decorator written inside a string argument does not create a second verb', () => {
    expect(assessTreatmentsSafety(ctl(`@Get() @RequirePermission('treatments:read') @ApiOperation({ description: "later @Post( would be ..." }) a() { return 1; }`), safeService)).toEqual({ safe: true, problems: [] });
  });
  it('a member that only mentions a verb in a string or comment is not a route (and a controller with no route fails closed)', () => {
    expect(assessTreatmentsSafety(ctl(`/* @Get() */ a() { return "@Get("; }`), safeService).problems.join('\n')).toMatch(/no route handler recognised/);
  });
  it('two real HTTP verb decorators on one member are ambiguous: fail closed', () => {
    expect(problemsFor(ctl(`@Get() @Post() @RequirePermission('treatments:write') a() { return 1; }`))).toMatch(/several HTTP verb decorators/);
  });
  it('@Public inside a string is not a @Public decorator', () => {
    expect(assessTreatmentsSafety(ctl(`@Get() @RequirePermission('treatments:read') @ApiOperation({ summary: "@Public()" }) a() { return 1; }`), safeService).safe).toBe(true);
  });
});

describe('Prisma access: the select must belong to the call itself', () => {
  const s = (body: string) => svcProblems(`a() { ${body} }`);
  it('an unrelated neighbouring select does NOT satisfy a patient/user access (previously a 400-character text window)', () => {
    expect(s("this.prisma.patient.findMany({ where: { clinicId } }); return this.prisma.treatmentPlan.findMany({ select: { id: true } });").problems.join('\n')).toMatch(/patient\.findMany without select/);
    expect(s("this.prisma.user.findFirst({ where: { id } }); const x = { select: { id: true } }; return x;").problems.join('\n')).toMatch(/user\.findFirst without select/);
  });
  it('a select nested inside an include (not the call\'s own top level) does not satisfy it', () => {
    expect(s("return this.prisma.patient.findMany({ include: { appointments: { select: { id: true } } } });").safe).toBe(false);
  });
  it('a where clause longer than the old 400-character window does not hide a real top-level select', () => {
    const where = Array.from({ length: 60 }, (_v, i) => `f${i}: ${i}`).join(', ');
    expect(s(`return this.prisma.patient.findMany({ where: { ${where} }, select: { id: true } });`).problems).toEqual([]);
  });
  it('options passed as a variable, a call result or with a spread cannot be assessed: fail closed', () => {
    expect(s('return this.prisma.patient.findMany(args);').safe).toBe(false);
    expect(s('return this.prisma.patient.findMany(buildArgs());').safe).toBe(false);
    expect(s('return this.prisma.patient.findMany({ ...opts, select: { id: true } });').problems.join('\n')).toMatch(/spreads another object/);
    expect(s('return this.prisma.patient.findMany();').safe).toBe(false);
  });
  it('select as a variable or shorthand is not a literal select: fail closed', () => {
    expect(s('return this.prisma.patient.findMany({ select: fields });').safe).toBe(false);
    expect(s('return this.prisma.patient.findMany({ select });').safe).toBe(false);
  });
  it('a quoted select key at the top level is accepted', () => {
    expect(s(`return this.prisma.patient.findMany({ 'select': { id: true } });`).problems).toEqual([]);
  });
});

describe('include must be a literal object (dynamic forms fail closed)', () => {
  const s = (opts: string) => svcProblems(`a() { return this.prisma.treatmentPlan.findMany({ ${opts} }); }`);
  it.each([
    ['include: someVar', 'include: someVar'],
    ['shorthand include', 'include'],
    ['shorthand include followed by another option', 'include, where: {}'],
    ['include built with a call', 'include: buildInclude()'],
    ['include block with a spread', 'include: { ...baseInclude }'],
    ['include block with a shorthand relation', 'include: { patient }'],
    ['relation with a variable value', 'include: { items: true, clinic: relOpts }'],
    ['relation object without a select (filter only)', 'include: { clinic: { where: { active: true } } }'],
    ['nested include of a non-allow-listed relation with an object', 'include: { items: { include: { owner2: { where: {} } } } }'],
  ])('fails closed: %s', (_n, opts) => {
    expect(s(opts).safe).toBe(false);
  });
  it.each([
    ['allow-listed relations, whole', 'include: { items: true }'],
    ['allow-listed relation with its own include', 'include: { items: { include: { procedure: true } } }'],
    ['allow-listed with where/orderBy options', 'include: { items: { where: { done: true }, orderBy: { id: "asc" } } }'],
    ['relation with an explicit select', 'include: { clinic: { select: { id: true } } }'],
    ['relation switched off', 'include: { items: true, clinic: false }'],
  ])('passes: %s', (_n, opts) => {
    expect(s(opts).problems).toEqual([]);
  });
});

// ═══ documented limitation: things the check cannot see ═══
describe('documented limitations (these pass because the check cannot see them; they are why a pass is not a safety proof)', () => {
  it('mapping a whole record in code (no Prisma include/select involved) is not detected', () => {
    expect(svcProblems('a(p: any) { return { ...p }; }').safe).toBe(true);
  });
  it('a computed require path that never mentions the folder is not detected', () => {
    expect(findTreatmentsReferences(f('modules/a/z.ts', 'const m = require(path.join(dir, name));'))).toEqual([]);
  });
  it('Prisma wrapped in a helper is not seen (the helper is not a patient/user model access)', () => {
    expect(svcProblems('a() { return this.repo.loadEveryone(); }').safe).toBe(true);
  });
  it('(Addendum H) a route declared through an unrecognised decorator is SKIPPED while another route is protected: not detected', () => {
    const c = `@Controller('t') export class C { @Get() @RequirePermission('treatments:read') a() { return 1; } @CustomRoute('x') b() { return 2; } @RequestMapping({ path: 'y' }) c() { return 3; } }`;
    expect(assessTreatmentsSafety(c, safeService).safe).toBe(true);
  });
  it('(Addendum H) a literal top-level select is not an allow-list: sensitive scalar selections pass', () => {
    expect(svcProblems('a() { return this.prisma.user.findFirst({ where: { id }, select: { passwordHash: true } }); }').problems).toEqual([]);
  });
  it('(Addendum H) an aliased or computed Prisma model is not seen', () => {
    expect(svcProblems('a() { const p = this.prisma.patient; return p.findMany({ where: { clinicId } }); }').safe).toBe(true);
    expect(svcProblems('a(model: string) { return this.prisma[model].findMany({ where: { clinicId } }); }').safe).toBe(true);
  });
  it('(Addendum H) `_count: true` in an include block is flagged (possible false positive, fails closed)', () => {
    expect(svcProblems('a() { return this.prisma.treatmentPlan.findMany({ include: { _count: true } }); }').safe).toBe(false);
  });
  it('(Addendum H) an untyped @Body() parameter is not flagged (possible false negative)', () => {
    const c = `@Controller('t') export class C { @Post() @RequirePermission('treatments:write') a(@Body() dto) { return 1; } }`;
    expect(assessTreatmentsSafety(c, safeService).safe).toBe(true);
  });
  it('a guard applied outside the controller (@UseGuards, APP_GUARD) is not modelled; only @RequirePermission / @RequireAnyPermission count', () => {
    const c = `@UseGuards(MyGuard) @Controller('t') export class C { @Get() a() { return 1; } }`;
    expect(assessTreatmentsSafety(c, safeService).safe).toBe(false);   // fails closed rather than trusting the other guard
  });
});
