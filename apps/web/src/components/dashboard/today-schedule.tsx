'use client';
import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { appointmentsApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { schedulePlan, scheduleNotice } from '@/lib/dashboard-schedule';
import { formatDentist } from '@/lib/utils';
import { Card, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/error-state';

function ApptRow({ appt }: { appt: any }) {
  return (
    <div className="flex items-center gap-3 py-2.5 px-5 hover:bg-slate-50/80 transition-colors border-b border-slate-100 last:border-0">
      <div className="w-14 shrink-0 text-center">
        <p className="text-sm font-semibold text-slate-800">{appt.startTime?.slice(0, 5)}</p>
        <p className="text-[10px] text-slate-400 mt-0.5">{appt.endTime?.slice(0, 5)}</p>
      </div>
      <div className="w-1 h-8 rounded-full bg-blue-200 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-slate-900 truncate">{appt.patient?.fullName}</p>
        <p className="text-xs text-slate-500 mt-0.5">
          {appt.type?.replace(/_/g, ' ')} · {formatDentist(appt.dentist?.fullName)}
        </p>
      </div>
      <StatusBadge status={appt.status} className="shrink-0" />
    </div>
  );
}

/** Dashboard schedule card: "My Schedule" for a dentist, the clinic-wide "Today's Schedule" for everyone else. */
export function TodaySchedule() {
  const { user, tenant } = useAuth();
  const date = format(new Date(), 'yyyy-MM-dd');
  const plan = schedulePlan(user, date, tenant?.id);
  const run = plan.kind === 'run' ? plan : null;

  const q = useQuery({
    queryKey: ['today-schedule', date, run?.scope ?? 'none'],
    queryFn: () => appointmentsApi.list(run!.params),
    enabled: run !== null,   // no request until the signed-in user is known (and valid)
  });

  const title = plan.kind === 'pending' ? "Today's Schedule" : plan.title;
  const items: any[] = q.data?.items ?? [];
  const notice = scheduleNotice(items.length, q.data?.total);

  let body: React.ReactNode;
  if (plan.kind === 'missing-dentist') {
    body = <ErrorState compact title="Could not identify your dentist account" message="Sign out and sign in again to see your own schedule." />;
  } else if (plan.kind === 'pending' || q.isLoading) {
    body = <div className="px-5 pb-5 space-y-2" aria-busy="true" aria-label="Loading schedule">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>;
  } else if (q.isError) {
    body = <ErrorState compact title="Could not load the schedule" error={q.error} onRetry={() => { void q.refetch(); }} retrying={q.isFetching} />;
  } else if (items.length === 0) {
    body = (
      <div className="flex flex-col items-center justify-center py-10 text-slate-400">
        <CheckCircle2 className="w-10 h-10 mb-2 text-slate-200" />
        <p className="text-sm">No appointments today</p>
      </div>
    );
  } else {
    body = <>{items.map((a) => <ApptRow key={a.id} appt={a} />)}{notice && <p className="px-5 py-2 text-xs text-slate-500" role="status">{notice}</p>}</>;
  }

  return (
    <Card className="xl:col-span-2">
      <div className="flex items-center justify-between gap-2 p-5 pb-0">
        <CardTitle>{title}</CardTitle>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/appointments" className="text-blue-600 text-xs font-medium">
            View all <ArrowRight className="w-3 h-3" />
          </Link>
        </Button>
      </div>
      <div className="mt-3">{body}</div>
    </Card>
  );
}
