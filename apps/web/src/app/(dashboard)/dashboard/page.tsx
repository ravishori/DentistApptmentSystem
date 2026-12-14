'use client';
import { useQuery } from '@tanstack/react-query';
import { ErrorState } from '@/components/ui/error-state';
import { StaleNotice } from '@/components/ui/query-boundary';
import { isStale } from '@/lib/query-state';
import { analyticsApi } from '@/lib/api';
import { RevenueTrendCard, useRevenueAccess } from '@/components/analytics/RevenueTrendCard';
import { Header } from '@/components/layout/header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import {
  Tooltip, ResponsiveContainer,
  AreaChart, Area, CartesianGrid, PieChart, Pie, Cell, Legend,
} from 'recharts';
import { chartColor, CHART_TOOLTIP_STYLE, legendLabel } from '@/lib/chart-theme';
import {
  Calendar, Users, DollarSign, AlertCircle, TrendingUp,
  TrendingDown, ArrowRight, Clock, CheckCircle2, Plus,
} from 'lucide-react';
import { format } from 'date-fns';
import { formatCurrency, formatDate, formatDentist } from '@/lib/utils';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { useSessionScope } from '@/lib/session-scope';
import { hasPermission } from '@/lib/permissions';
import { BOOK_NEW_HREF } from '@/lib/booking-entry';
import { AppointmentsChart } from '@/components/dashboard/appointments-chart';
import { TodaySchedule } from '@/components/dashboard/today-schedule';

// ── KPI Card ──────────────────────────────────────────────────────────────────
function KpiCard({
  title, value, subtitle, icon: Icon, color, trend, trendLabel,
}: {
  title: string; value: string; subtitle?: string;
  icon: React.ElementType; color: string;
  trend?: number; trendLabel?: string;
}) {
  const positive = (trend ?? 0) >= 0;
  return (
    <Card className="overflow-hidden">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">{title}</p>
            <p className="text-stat tabular-nums text-slate-900 mt-1.5 leading-none">{value}</p>
            {subtitle && <p className="text-xs text-slate-400 mt-1.5">{subtitle}</p>}
            {trend !== undefined && (
              <div className={`flex items-center gap-1 mt-2 text-xs font-medium ${positive ? 'text-emerald-600' : 'text-red-500'}`}>
                {positive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                {positive ? '+' : ''}{trend}% {trendLabel ?? 'vs last month'}
              </div>
            )}
          </div>
          <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${color}`}>
            <Icon className="w-5 h-5 text-white" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

const PROCEDURE_COLORS = [chartColor(1), chartColor(2), chartColor(3), chartColor(4), chartColor(5)];

export default function DashboardPage() {
  const { user } = useAuth();
  const scope = useSessionScope();
  const canBook = hasPermission(user?.role, 'appointments:write');
  const today = format(new Date(), 'EEEE, d MMMM yyyy');

  const { data: stats, isLoading: statsLoading, isError: statsError, error: statsErr, refetch: refetchStats, isFetching: statsFetching } = useQuery({
    queryKey: ['dashboard-stats', scope],
    queryFn:  analyticsApi.dashboard,
  });
  // Revenue Trend is optional + private: hidden unless the user is authorised AND opted in (see Reports & Analytics)
  const { data: revenueAccess } = useRevenueAccess();
  // The API removes revenue/outstanding for unauthorised staff and flags it; hide those cards instead of showing ₹0
  const moneyHidden = !!stats?.financialsRestricted;
  // A failed request is an ERROR, never zero: with no data the KPI values are "—" and sub-figures are omitted; if a refresh fails
  // while earlier data is on screen, keep those figures and show the stale notice instead.
  const statsFailed = statsError && stats === undefined;
  const statsStale = isStale({ isError: statsError, data: stats });
  const DASH = '—';
  const showRevenueTrend = !!revenueAccess?.canViewClinicWide && !!revenueAccess?.showOnDashboard;
  const { data: procedures } = useQuery({
    queryKey: ['top-procedures', scope],
    queryFn:  analyticsApi.topProcedures,
  });

  return (
    <div>
      <Header
        title="Dashboard"
        subtitle={today}
        actions={canBook ? (
          <Button size="sm" asChild>
            <Link href={BOOK_NEW_HREF}>
              <Plus className="w-3.5 h-3.5" />
              New Appointment
            </Link>
          </Button>
        ) : undefined}
      />

      <div className="page-content">
        {statsFailed && (
          <ErrorState title="Could not load the dashboard figures" error={statsErr} onRetry={() => refetchStats()} retrying={statsFetching} compact />
        )}
        {statsStale && <StaleNotice onRetry={() => { void refetchStats(); }} retrying={statsFetching} />}
        {/* ── KPI row ──────────────────────────────────────────────────── */}
        <div className={`grid grid-cols-2 gap-3 md:gap-4 ${moneyHidden ? 'xl:grid-cols-2' : 'xl:grid-cols-4'}`}>
          {statsLoading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <Card key={i}><CardContent className="p-5"><Skeleton className="h-20" /></CardContent></Card>
            ))
          ) : (
            <>
              <KpiCard
                title="Today's Appointments"
                value={statsFailed ? DASH : String(stats?.today?.appointments ?? 0)}
                subtitle={statsFailed ? undefined : `${stats?.today?.completed ?? 0} completed · ${stats?.today?.pending ?? 0} pending`}
                icon={Calendar} color="bg-blue-500"
                trend={statsFailed ? undefined : stats?.thisMonth?.appointmentGrowth}
              />
              {!moneyHidden && (
              <KpiCard
                title="This Month Revenue"
                value={statsFailed ? DASH : formatCurrency(stats?.thisMonth?.revenue ?? 0)}
                subtitle={statsFailed ? undefined : 'Net collections'}
                icon={DollarSign} color="bg-emerald-500"
                trend={statsFailed ? undefined : stats?.thisMonth?.revenueMoMPercent}
              />
              )}
              <KpiCard
                title="Total Patients"
                value={statsFailed ? DASH : (stats?.totals?.patients ?? 0).toLocaleString('en-IN')}
                subtitle={statsFailed ? undefined : `+${stats?.thisMonth?.newPatients ?? 0} new this month`}
                icon={Users} color="bg-purple-500"
                trend={statsFailed ? undefined : stats?.thisMonth?.patientGrowth}
              />
              {!moneyHidden && (
                <KpiCard
                  title="Outstanding"
                  value={statsFailed ? DASH : formatCurrency(stats?.totals?.outstandingAmount ?? 0)}
                  subtitle={statsFailed ? undefined : `${stats?.totals?.pendingInvoices ?? 0} pending invoices`}
                  icon={AlertCircle} color="bg-orange-500"
                />
              )}
            </>
          )}
        </div>

        {/* ── Charts row ───────────────────────────────────────────────── */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          {/* Revenue trend — optional, private (renders nothing unless authorised and enabled) */}
          <RevenueTrendCard mode="dashboard" className="xl:col-span-2" />

          {/* Top procedures pie */}
          <Card className={showRevenueTrend ? '' : 'xl:col-span-3'}>
            <CardHeader className="pb-2">
              <CardTitle>Top Procedures</CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie
                    data={procedures ?? []}
                    dataKey="count" nameKey="name"
                    cx="50%" cy="45%" innerRadius={50} outerRadius={80}
                    paddingAngle={3}
                  >
                    {(procedures ?? []).map((_: any, i: number) => (
                      <Cell key={i} fill={PROCEDURE_COLORS[i % PROCEDURE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Legend formatter={legendLabel} iconSize={8} iconType="circle" wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>

        {/* ── Appointments bar chart + today schedule ───────────────────── */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          {/* 14-day appointments: personal for a dentist, clinic-wide otherwise */}
          <AppointmentsChart />

          {/* Today's schedule: "My Schedule" for a dentist, clinic-wide for everyone else */}
          <TodaySchedule />
        </div>
      </div>
    </div>
  );
}
