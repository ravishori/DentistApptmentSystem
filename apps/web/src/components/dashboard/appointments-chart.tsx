'use client';
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { analyticsApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { chartPlan, chartWindow, bucketCounts, chartNotice, localISODate, parseLocalDate, CHART_SUBTITLE } from '@/lib/appointment-chart';
import { chartColor, CHART_AXIS, CHART_TOOLTIP_STYLE } from '@/lib/chart-theme';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/error-state';

/** 14-day appointment chart: personal for a dentist, explicitly clinic-wide for everyone else. Counts every status. */
export function AppointmentsChart() {
  const { user, tenant } = useAuth();
  const now = new Date();
  const today = localISODate(now);
  const plan = chartPlan(user, now, tenant?.id);
  const run = plan.kind === 'run' ? plan : null;

  const q = useQuery({
    queryKey: ['appt-chart', today, run?.scope ?? 'none'],
    queryFn: () => analyticsApi.appointmentChart(run!.params),
    enabled: run !== null,   // no request until the signed-in user is known (and valid)
  });

  const title = plan.kind === 'pending' ? 'Appointments' : plan.title;
  const returned = q.data?.items?.length ?? 0;
  const notice = chartNotice(returned, q.data?.total);
  const data = bucketCounts(chartWindow(now), q.data?.items);

  let body: React.ReactNode;
  if (plan.kind === 'missing-dentist') {
    body = <ErrorState compact title="Could not identify your dentist account" message="Sign out and sign in again to see your own appointments." />;
  } else if (plan.kind === 'pending' || q.isLoading) {
    body = <Skeleton className="h-[180px]" aria-busy="true" aria-label="Loading chart" />;
  } else if (q.isError) {
    body = <ErrorState compact title="Could not load the chart" error={q.error} onRetry={() => { void q.refetch(); }} retrying={q.isFetching} />;
  } else {
    body = (
      <>
        <ResponsiveContainer width="100%" height={180}>
          <BarChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
            <XAxis dataKey="date" tick={{ fontSize: 11, fill: CHART_AXIS }} axisLine={false} tickLine={false} tickFormatter={(v) => format(parseLocalDate(v), 'dd/MM')} />
            <YAxis tick={{ fontSize: 11, fill: CHART_AXIS }} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} labelFormatter={(v) => format(parseLocalDate(v), 'd MMM')} />
            <Bar dataKey="count" fill={chartColor(1)} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
        {notice && <p className="mt-2 text-xs text-amber-700" role="status">{notice}</p>}
      </>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <CardTitle>{title}</CardTitle>
          <span className="text-xs text-slate-400">{CHART_SUBTITLE}</span>
        </div>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
