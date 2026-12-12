/** Test-only: content hash of every row a clinic owns, to prove foreign records stay byte-identical (shared by the isolation specs). */
type Raw = { $queryRawUnsafe: <T = any>(q: string, ...a: any[]) => Promise<T> };

export async function fingerprint(prisma: Raw, clinicId: string, extra?: (out: Record<string, string>) => Promise<void>): Promise<Record<string, string>> {
  const q = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const tables: any[] = await q(`select table_name from information_schema.columns where table_schema='public' and column_name='clinic_id' order by 1`);
  const out: Record<string, string> = {};
  for (const t of tables) {
    const r = await q(`select count(*)::int n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') h from "${t.table_name}" x where clinic_id = $1::uuid`, clinicId);
    out[t.table_name] = `${r[0].n}:${r[0].h}`;
  }
  out['clinics'] = (await q(`select md5(x::text) h from clinics x where id=$1::uuid`, clinicId))[0].h;
  if (extra) await extra(out);
  return out;
}
export const changed = (a: Record<string, string>, b: Record<string, string>) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]);
