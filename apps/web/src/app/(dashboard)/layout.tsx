'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sidebar } from '@/components/layout/sidebar';
import { SidebarContext } from '@/components/layout/sidebar-context';
import { CommandPalette } from '@/components/layout/command-palette';
import { useAuth } from '@/lib/auth';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const authed = useAuth((s) => !!s.accessToken);
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // The server render and the first client render are both "unresolved" (no hydration mismatch); the stored session is only
  // trusted after mount. Protected children mount only once a session exists, so no analytics/revenue query can run signed out.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => { if (mounted && !authed) router.replace('/login'); }, [mounted, authed, router]);

  const ctx = useMemo(() => ({ open: sidebarOpen, setOpen: setSidebarOpen }), [sidebarOpen]);

  if (!mounted || !authed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background" role="status" aria-busy="true" aria-label="Loading">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-slate-600" aria-hidden="true" />
      </div>
    );
  }

  return (
    <SidebarContext.Provider value={ctx}>
      <CommandPalette />
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <div className="flex min-h-screen bg-background">
        <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        <main id="main-content" tabIndex={-1} className="flex min-h-screen min-w-0 flex-1 flex-col focus:outline-none md:ml-[260px]">
          <div className="flex-1">{children}</div>
        </main>
      </div>
    </SidebarContext.Provider>
  );
}
