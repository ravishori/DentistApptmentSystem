'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { BOOK_NEW_PARAM, BOOK_PATIENT_PARAM, pathWithoutBookingParams, readBookingPatientId, shouldOpenBooking } from '@/lib/booking-entry';
import { appointmentDay, truncationNotice, dayListParams, defaultDentistFilter, filterBySearch, weekParams } from '@/lib/appointment-filters';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  format, addDays, subDays, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameDay, addWeeks, subWeeks,
} from 'date-fns';
import { ErrorState } from '@/components/ui/error-state';
import { describeApiError, createSubmitGuard } from '@/lib/api-error';
import { applyStatusChange } from '@/lib/appointment-status-flow';
import { appointmentsApi, usersApi } from '@/lib/api';
import { Header } from '@/components/layout/header';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Calendar, ChevronLeft, ChevronRight, Plus, Search,
  LayoutList, LayoutGrid, Clock, User, Stethoscope, MoreHorizontal, CalendarClock, Ban,
} from 'lucide-react';
import { toast } from 'sonner';
import { BookAppointmentModal } from '@/components/appointments/book-modal';
import { CancelAppointmentDialog } from '@/components/appointments/cancel-dialog';
import { RescheduleAppointmentDialog } from '@/components/appointments/reschedule-dialog';
import { StatusActions, NoShowDialog } from '@/components/appointments/status-actions';
import { SlotManagerDialog } from '@/components/appointments/slot-manager';
import { useAuth } from '@/lib/auth';
import { canCancelAppointment, canManageSlots, canRescheduleAppointment } from '@/lib/appointment-rules';
import { hasPermission } from '@/lib/permissions';
import { cn, formatDentist } from '@/lib/utils';

// ── Status color helpers ──────────────────────────────────────────────────────
const STATUS_BG: Record<string, string> = {
  scheduled:   'bg-blue-100 border-blue-300 text-blue-800',
  confirmed:   'bg-emerald-100 border-emerald-300 text-emerald-800',
  in_progress: 'bg-amber-100 border-amber-300 text-amber-800',
  completed:   'bg-slate-100 border-slate-300 text-slate-600',
  cancelled:   'bg-red-100 border-red-200 text-red-700',
  no_show:     'bg-orange-100 border-orange-200 text-orange-700',
};

// ── Week Calendar ─────────────────────────────────────────────────────────────
const HOURS = Array.from({ length: 11 }, (_, i) => i + 8); // 8 – 18

function WeekCalendar({
  appointments,
  weekStart,
  onSelectAppt,
}: {
  appointments: any[];
  weekStart: Date;
  onSelectAppt: (a: any) => void;
}) {
  const days = eachDayOfInterval({
    start: weekStart,
    end: endOfWeek(weekStart, { weekStartsOn: 1 }),
  });

  const apptFor = (day: Date, hour: number) =>
    appointments.filter((a) => {
      const d = appointmentDay(a);
      const h = parseInt(a.startTime?.slice(0, 2) ?? '0', 10);
      return !!d && isSameDay(d, day) && h === hour;
    });

  return (
    <div className="overflow-auto">
      <div className="min-w-[700px]">
        {/* Day headers */}
        <div className="grid grid-cols-[56px_repeat(7,1fr)] border-b border-slate-200">
          <div />
          {days.map((day) => {
            const isToday = isSameDay(day, new Date());
            return (
              <div key={day.toISOString()} className="py-2 text-center">
                <p className="text-[10px] font-medium text-slate-400 uppercase">
                  {format(day, 'EEE')}
                </p>
                <div className={cn(
                  'mx-auto mt-0.5 w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold',
                  isToday ? 'bg-blue-600 text-white' : 'text-slate-700',
                )}>
                  {format(day, 'd')}
                </div>
              </div>
            );
          })}
        </div>

        {/* Hour rows */}
        {HOURS.map((hour) => (
          <div key={hour} className="grid grid-cols-[56px_repeat(7,1fr)] border-b border-slate-100 min-h-[64px]">
            <div className="py-2 pr-2 text-right">
              <span className="text-[10px] text-slate-400">{hour}:00</span>
            </div>
            {days.map((day) => {
              const slots = apptFor(day, hour);
              return (
                <div key={day.toISOString()} className="border-l border-slate-100 p-0.5 space-y-0.5">
                  {slots.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => onSelectAppt(a)}
                      className={cn(
                        'w-full text-left px-1.5 py-1 rounded text-[10px] font-medium border truncate leading-tight',
                        STATUS_BG[a.status] ?? 'bg-slate-100 border-slate-200 text-slate-600',
                      )}
                    >
                      <span className="block font-semibold truncate">{a.patient?.fullName}</span>
                      <span className="opacity-70">{a.startTime?.slice(0, 5)}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Appointment detail mini-panel ─────────────────────────────────────────────
function ApptDetailPanel({
  appt,
  onClose,
  onStatusChange,
  onNoShow,
  statusBusy,
  onCancel,
  onReschedule,
  canWrite,
}: {
  appt: any;
  canWrite: boolean;
  onClose: () => void;
  onStatusChange: (id: string, status: string) => void;
  onNoShow: (appt: any) => void;
  statusBusy: boolean;
  onCancel: (appt: any) => void;
  onReschedule: (appt: any) => void;
}) {
  if (!appt) return null;
  return (
    <Card className="absolute right-4 top-16 w-72 z-20 shadow-xl border-slate-200">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start justify-between">
          <p className="font-semibold text-slate-900">{appt.patient?.fullName}</p>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-xs">✕</button>
        </div>
        <div className="space-y-1.5 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            {appt.startTime?.slice(0, 5)} – {appt.endTime?.slice(0, 5)}
          </div>
          <div className="flex items-center gap-2">
            <Stethoscope className="w-3.5 h-3.5 text-slate-400" />
            {formatDentist(appt.dentist?.fullName)}
          </div>
          <div className="flex items-center gap-2">
            <User className="w-3.5 h-3.5 text-slate-400" />
            {appt.type?.replace(/_/g, ' ')}
          </div>
        </div>
        <StatusBadge status={appt.status} />
        <div className="pt-1 flex flex-wrap gap-2">
          {!canWrite && <p className="text-xs text-muted-foreground">You can view this appointment but your role cannot change it.</p>}
          <StatusActions appt={appt} canWrite={canWrite} busy={statusBusy} onStep={onStatusChange} onAskNoShow={onNoShow} />
          {canWrite && canRescheduleAppointment(appt.status) && (
            <Button size="sm" variant="outline" className="h-8 flex-1 text-xs" onClick={() => onReschedule(appt)}>
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" /> Reschedule
            </Button>
          )}
          {canWrite && canCancelAppointment(appt.status) && (
            <Button size="sm" variant="destructive" className="h-8 flex-1 text-xs" onClick={() => onCancel(appt)}>
              Cancel
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
/** Row actions for an appointment (always visible: no hover-only controls). Cancel and reschedule open confirmation dialogs. */
function ApptActions({ appt, canWrite, busy, onStatus, onNoShow, onCancel, onReschedule }: {
  appt: any;
  canWrite: boolean;
  busy: boolean;
  onStatus: (id: string, status: string) => void;
  onNoShow: (appt: any) => void;
  onCancel: (appt: any) => void;
  onReschedule: (appt: any) => void;
}) {
  if (!canWrite) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusActions appt={appt} canWrite={canWrite} busy={busy} compact onStep={onStatus} onAskNoShow={onNoShow} />
      {canRescheduleAppointment(appt.status) && (
        <Button size="sm" variant="outline" className="h-8 px-2.5 text-xs" onClick={() => onReschedule(appt)} aria-label={`Reschedule ${appt.patient?.fullName ?? 'appointment'}`}>Reschedule</Button>
      )}
      {canCancelAppointment(appt.status) && (
        <Button size="sm" variant="outline" className="h-8 border-destructive/40 px-2.5 text-xs text-destructive" onClick={() => onCancel(appt)} aria-label={`Cancel ${appt.patient?.fullName ?? 'appointment'}`}>Cancel</Button>
      )}
    </div>
  );
}

export default function AppointmentsPage() {
  const qc = useQueryClient();
  const [view, setView] = useState<'list' | 'week'>('list');
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [weekStart, setWeekStart] = useState(
    startOfWeek(new Date(), { weekStartsOn: 1 }),
  );
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showBook, setShowBook] = useState(false);
  const [bookPatientId, setBookPatientId] = useState<string | null>(null);
  const [bookPatientInvalid, setBookPatientInvalid] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const [selectedAppt, setSelectedAppt] = useState<any>(null);
  const [cancelTarget, setCancelTarget] = useState<any>(null);
  const [noShowTarget, setNoShowTarget] = useState<any>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<any>(null);
  const [showSlots, setShowSlots] = useState(false);
  const { user } = useAuth();
  // null = not chosen yet: follow the default for the signed-in user (it is not known on the first render, the auth store
  // hydrates after it); an explicit choice always wins.
  const [chosenDentist, setDentistFilter] = useState<string | null>(null);
  const dentistFilter = chosenDentist ?? defaultDentistFilter(user);
  const { data: dentistList } = useQuery({ queryKey: ['dentists'], queryFn: usersApi.dentists });
  const slotManager = canManageSlots(user?.role);
  // The API requires appointments:write to book, change status, reschedule and cancel; do not offer what it will refuse.
  const canWrite = hasPermission(user?.role, 'appointments:write');
  // `/appointments?new=1` (dashboard button, command palette) opens the booking modal; the flag is removed from the URL
  // so a refresh or Back does not reopen it. Roles without appointments:write just see the page.
  const wantsBooking = shouldOpenBooking(searchParams?.get(BOOK_NEW_PARAM), canWrite);
  useEffect(() => {
    if (searchParams?.get(BOOK_NEW_PARAM) === null) return;
    if (wantsBooking) {
      const rawPatient = searchParams?.get(BOOK_PATIENT_PARAM) ?? null;
      const patientId = readBookingPatientId(rawPatient);
      setBookPatientId(patientId);
      setBookPatientInvalid(rawPatient !== null && patientId === null);   // present but unusable: say so, request nothing
      setShowBook(true);
    }
    // remove only the booking parameters; anything else in the URL stays
    router.replace(pathWithoutBookingParams('/appointments', searchParams?.toString() ?? ''));
  }, [searchParams, wantsBooking, router]);
  const openCancel = (a: any) => { setSelectedAppt(null); setCancelTarget(a); };
  const openNoShow = (a: any) => { setSelectedAppt(null); setNoShowTarget(a); };
  const openReschedule = (a: any) => { setSelectedAppt(null); setRescheduleTarget(a); };

  const dateStr = format(selectedDate, 'yyyy-MM-dd');

  // List view: single day
  const { data: dayData, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['appointments', dateStr, statusFilter, dentistFilter],
    queryFn: () => appointmentsApi.list(dayListParams({ date: dateStr, status: statusFilter, dentistId: dentistFilter })),
    enabled: view === 'list',
  });

  // The API has no free-text search: match patient name/phone on the day's rows here.
  const dayItems = filterBySearch(dayData?.items, search);

  // Week view: full week range
  const weekEnd = endOfWeek(weekStart, { weekStartsOn: 1 });
  const { data: weekData } = useQuery({
    queryKey: ['appointments-week', format(weekStart, 'yyyy-MM-dd'), dentistFilter],
    queryFn: () => appointmentsApi.list(weekParams({ startDate: format(weekStart, 'yyyy-MM-dd'), endDate: format(weekEnd, 'yyyy-MM-dd'), dentistId: dentistFilter })),
    enabled: view === 'week',
  });

  // One status change at a time (createSubmitGuard is synchronous, so same-tick double clicks are ignored); `statusBusy` disables the buttons.
  const statusGuard = useRef<ReturnType<typeof createSubmitGuard>>();
  if (!statusGuard.current) statusGuard.current = createSubmitGuard();
  const [statusBusy, setStatusBusy] = useState(false);
  const changeStatus = (id: string, status: string) => {
    void statusGuard.current!.run(async () => {
      setStatusBusy(true);
      try {
        const r = await applyStatusChange({ update: appointmentsApi.updateStatus, invalidate: (key) => qc.invalidateQueries({ queryKey: [key] }) }, id, status);
        if (r.ok) { setSelectedAppt(null); toast.success('Status updated'); } else toast.error(r.message);
      } finally { setStatusBusy(false); }
    });
  };

  const isToday = format(selectedDate, 'yyyy-MM-dd') === format(new Date(), 'yyyy-MM-dd');

  return (
    <div className="relative">
      <Header
        title="Appointments"
        subtitle="Manage your clinic schedule"
        actions={
          <>
            {slotManager && (
              <Button size="sm" variant="outline" onClick={() => setShowSlots(true)}>
                <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                Manage slots
              </Button>
            )}
            {canWrite && (
              <Button size="sm" onClick={() => setShowBook(true)} aria-label="New appointment">
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                New Appointment
              </Button>
            )}
          </>
        }
      />

      <div className="page-content">
        {/* ── Toolbar ───────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center gap-3">
          {/* View toggle */}
          <Tabs value={view} onValueChange={(v) => setView(v as 'list' | 'week')}>
            <TabsList className="h-9">
              <TabsTrigger value="list" className="gap-1.5 text-xs px-3">
                <LayoutList className="w-3.5 h-3.5" /> List
              </TabsTrigger>
              <TabsTrigger value="week" className="gap-1.5 text-xs px-3">
                <LayoutGrid className="w-3.5 h-3.5" /> Week
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {view === 'list' && (
            <>
              {/* Date navigator */}
              <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg px-2 h-9">
                <button
                  onClick={() => setSelectedDate((d) => subDays(d, 1))}
                  className="p-1 hover:bg-slate-100 rounded transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5 text-slate-500" />
                </button>
                <div className="flex items-center gap-1.5 px-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span className="text-sm font-medium text-slate-700 min-w-[140px] text-center">
                    {format(selectedDate, 'EEE, d MMM yyyy')}
                  </span>
                  {isToday && (
                    <Badge variant="default" className="text-[10px] py-0 px-1.5 h-4">Today</Badge>
                  )}
                </div>
                <button
                  onClick={() => setSelectedDate((d) => addDays(d, 1))}
                  className="p-1 hover:bg-slate-100 rounded transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                </button>
              </div>

              {!isToday && (
                <Button variant="outline" size="sm"
                  onClick={() => setSelectedDate(new Date())}>
                  Today
                </Button>
              )}

              {/* Search */}
              <div className="flex-1 min-w-[180px] max-w-xs">
                <Input
                  placeholder="Search patient…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  icon={<Search className="w-3.5 h-3.5" />}
                  className="h-9 text-sm"
                />
              </div>

              {/* Status filter */}
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 w-36 text-sm">
                  <SelectValue placeholder="All statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="scheduled">Scheduled</SelectItem>
                  <SelectItem value="confirmed">Confirmed</SelectItem>
                  <SelectItem value="in_progress">In Progress</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                  <SelectItem value="no_show">No Show</SelectItem>
                </SelectContent>
              </Select>
            </>
          )}

          {/* Dentist filter (list and week): staff see one dentist's column; a signed-in dentist starts on their own */}
          {/* A dentist is confined to their own appointments by the API (R2-01b), so the filter is only for front desk and admins */}
          {(dentistList?.length ?? 0) > 1 && user?.role !== 'dentist' && (
            <select
              aria-label="Filter by dentist"
              value={dentistFilter}
              onChange={(e) => setDentistFilter(e.target.value)}
              className="input-base h-9 w-44 text-sm"
            >
              <option value="all">All dentists</option>
              {dentistList.map((d: any) => <option key={d.id} value={d.id}>{formatDentist(d.fullName)}</option>)}
            </select>
          )}

          {view === 'week' && (
            <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg px-2 h-9">
              <button
                onClick={() => setWeekStart((w) => subWeeks(w, 1))}
                className="p-1 hover:bg-slate-100 rounded transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5 text-slate-500" />
              </button>
              <span className="text-sm font-medium text-slate-700 px-2">
                {format(weekStart, 'd MMM')} – {format(weekEnd, 'd MMM yyyy')}
              </span>
              <button
                onClick={() => setWeekStart((w) => addWeeks(w, 1))}
                className="p-1 hover:bg-slate-100 rounded transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
              </button>
              <Button variant="outline" size="sm" className="ml-1 h-7 text-xs"
                onClick={() => setWeekStart(startOfWeek(new Date(), { weekStartsOn: 1 }))}>
                This Week
              </Button>
            </div>
          )}
        </div>

        {/* ── List view ─────────────────────────────────────────────────── */}
        {view === 'list' && (
          <Card className="overflow-hidden">
            {/* Mobile agenda: stacked cards instead of a wide table */}
            <div className="md:hidden" aria-label="Appointment agenda">
              {isLoading && Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="space-y-2 border-b border-border p-4"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-4 w-2/3" /></div>
              ))}
              {isError && <div className="p-4"><ErrorState title="Could not load appointments" error={error} onRetry={() => refetch()} retrying={isFetching} compact /></div>}
              {!isLoading && !isError && dayItems.length === 0 && (
                <div className="flex flex-col items-center gap-2 px-4 py-12 text-center text-muted-foreground">
                  <Calendar className="h-10 w-10" aria-hidden="true" />
                  <p className="text-sm font-medium">No appointments{search ? ' matching your search' : ' for this day'}</p>
                  {canWrite && <Button size="sm" variant="outline" onClick={() => setShowBook(true)} className="mt-1"><Plus className="w-3.5 h-3.5" /> Book one</Button>}
                </div>
              )}
              <ol className="divide-y divide-border">
                {dayItems.map((a: any) => (
                  <li key={a.id} className="flex gap-3 p-4">
                    <div className="w-14 shrink-0 text-right" data-numeric>
                      <p className="text-sm font-semibold text-foreground">{a.startTime?.slice(0, 5)}</p>
                      <p className="text-xs text-muted-foreground">{a.endTime?.slice(0, 5)}</p>
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5 border-l-2 border-primary/40 pl-3">
                      <p className="truncate text-sm font-medium text-foreground">{a.patient?.fullName}</p>
                      <p className="truncate text-xs capitalize text-muted-foreground">{a.type?.replace(/_/g, ' ')}{a.dentist?.fullName ? ` · ${formatDentist(a.dentist.fullName)}` : ''}</p>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <StatusBadge status={a.status} />
                        <ApptActions appt={a} canWrite={canWrite} onStatus={changeStatus} onNoShow={openNoShow} busy={statusBusy} onCancel={openCancel} onReschedule={openReschedule} />
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">Time</TableHead>
                  <TableHead>Patient</TableHead>
                  <TableHead className="hidden md:table-cell">Type</TableHead>
                  <TableHead className="hidden lg:table-cell">Dentist</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-28">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 6 }).map((_, j) => (
                      <TableCell key={j}><Skeleton className="h-4 w-full" /></TableCell>
                    ))}
                  </TableRow>
                ))}

                {isError && (
                  <TableRow>
                    <TableCell colSpan={6}>
                      <ErrorState title="Could not load appointments" error={error} onRetry={() => refetch()} retrying={isFetching} compact />
                    </TableCell>
                  </TableRow>
                )}

                {!isLoading && !isError && dayItems.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-16 text-center">
                      <div className="flex flex-col items-center gap-2 text-slate-400">
                        <Calendar className="w-10 h-10 text-slate-200" />
                        <p className="text-sm font-medium">No appointments{search ? ' matching your search' : ' for this day'}</p>
                        {canWrite && (
                          <Button size="sm" variant="outline" onClick={() => setShowBook(true)} className="mt-1">
                            <Plus className="w-3.5 h-3.5" /> Book one
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )}

                {dayItems.map((a: any) => (
                  <TableRow key={a.id} className="group">
                    <TableCell>
                      <div>
                        <p className="text-sm font-semibold text-slate-800">{a.startTime?.slice(0, 5)}</p>
                        <p className="text-[11px] text-slate-400">{a.endTime?.slice(0, 5)}</p>
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className="text-sm font-medium text-slate-900">{a.patient?.fullName}</p>
                      <p className="text-[11px] text-slate-400">{a.patient?.phone}</p>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-sm text-slate-600 capitalize">
                      {a.type?.replace(/_/g, ' ')}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-sm text-slate-600">
                      {formatDentist(a.dentist?.fullName)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={a.status} />
                    </TableCell>
                    <TableCell>
                      <ApptActions appt={a} canWrite={canWrite} onStatus={changeStatus} onNoShow={openNoShow} busy={statusBusy} onCancel={openCancel} onReschedule={openReschedule} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </div>

            {(dayData?.total ?? 0) > 0 && (
              <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/50">
                <p className="text-xs text-slate-400">
                  {search.trim() ? `${dayItems.length} of ${dayData?.total} appointment${dayData?.total !== 1 ? 's' : ''}` : `${dayData?.total} appointment${dayData?.total !== 1 ? 's' : ''}`} on {format(selectedDate, 'd MMM yyyy')}
                </p>
                {truncationNotice(dayData?.items?.length ?? 0, dayData?.total ?? 0) && (
                  <p role="status" className="text-xs text-amber-700 mt-1">{truncationNotice(dayData?.items?.length ?? 0, dayData?.total ?? 0)} Search and filters apply only to these.</p>
                )}
              </div>
            )}
          </Card>
        )}

        {/* ── Week view ─────────────────────────────────────────────────── */}
        {view === 'week' && (
          <Card className="overflow-hidden">
            <CardContent className="p-0">
              {truncationNotice(weekData?.items?.length ?? 0, weekData?.total ?? 0) && (
                <p role="status" className="px-4 py-2 text-xs text-amber-700 bg-amber-50 border-b border-amber-100">{truncationNotice(weekData?.items?.length ?? 0, weekData?.total ?? 0)} Narrow by dentist to see the rest.</p>
              )}
              <WeekCalendar
                appointments={weekData?.items ?? []}
                weekStart={weekStart}
                onSelectAppt={setSelectedAppt}
              />
            </CardContent>
          </Card>
        )}
      </div>

      {/* Appointment detail panel (week view) */}
      {selectedAppt && (
        <ApptDetailPanel
          appt={selectedAppt}
          canWrite={canWrite}
          onClose={() => setSelectedAppt(null)}
          onStatusChange={changeStatus}
          onNoShow={openNoShow}
          statusBusy={statusBusy}
          onCancel={openCancel}
          onReschedule={openReschedule}
        />
      )}

      {noShowTarget && <NoShowDialog appt={noShowTarget} onClose={() => setNoShowTarget(null)} />}
      {cancelTarget && <CancelAppointmentDialog appt={cancelTarget} onClose={() => setCancelTarget(null)} />}
      {rescheduleTarget && <RescheduleAppointmentDialog appt={rescheduleTarget} onClose={() => setRescheduleTarget(null)} />}
      {showSlots && <SlotManagerDialog onClose={() => setShowSlots(false)} initialDate={dateStr} />}

      {showBook && (
        <BookAppointmentModal
          onClose={() => {
            setShowBook(false);
            qc.invalidateQueries({ queryKey: ['appointments'] });
          }}
          defaultDate={dateStr}
          initialPatientId={bookPatientId ?? undefined}
          initialPatientInvalid={bookPatientInvalid}
        />
      )}
    </div>
  );
}
