import { useAuth } from '@/lib/auth';

/** Identity part for query keys of per-user/per-clinic data: `<tenantId>:<userId>`. Defence in depth on top of the cache clears. */
export function sessionScope(user?: { id?: string | null } | null, tenant?: { id?: string | null } | null): string {
  return `${tenant?.id ?? '-'}:${user?.id ?? '-'}`;
}
export function useSessionScope(): string {
  const { user, tenant } = useAuth();
  return sessionScope(user, tenant);
}
