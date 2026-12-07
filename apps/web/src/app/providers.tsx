'use client';
import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { startSessionSync } from '@/lib/session-sync';
import { A11yEnhancer } from '@/components/providers/a11y-enhancer';
import { createAppQueryClient, registerQueryClient } from '@/lib/query-client';

export function Providers({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [client] = useState(createAppQueryClient);
  // Register the client React actually KEPT (a useState initializer can run twice in Strict Mode and one result is discarded),
  // so sign-out / sign-in clear the cache that the app is really using. Idempotent assignment.
  registerQueryClient(client);

  // Another tab signed out or switched account: end THIS tab's session (memory only) and require an explicit sign-in here.
  useEffect(() => startSessionSync({
    identity: () => { const s = useAuth.getState(); return s.user ? { userId: s.user.id, tenantId: s.tenant?.id } : null; },
    onForcedSignOut: () => { useAuth.getState().remoteSignOut(); router.replace('/login'); },
  }), [router]);

  return (
    <QueryClientProvider client={client}>
      <A11yEnhancer />
      {children}
    </QueryClientProvider>
  );
}
