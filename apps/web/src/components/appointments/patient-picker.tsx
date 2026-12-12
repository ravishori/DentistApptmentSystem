'use client';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import { Search, UserRound, X } from 'lucide-react';
import { patientsApi } from '@/lib/api';
import { ErrorState } from '@/components/ui/error-state';
import { Spinner } from '@/components/ui/spinner';
import { MIN_PATIENT_SEARCH_CHARS, patientOptionLabel, patientSearchTerm, type PickablePatient } from '@/lib/patient-picker';

interface ResultsProps {
  term: string;
  loading: boolean;
  error?: unknown;
  items: PickablePatient[];
  onPick: (p: PickablePatient) => void;
  onRetry: () => void;
}

/** What sits under the search box. A failed search is an error with retry — never "No patients found". */
export function PatientSearchResults({ term, loading, error, items, onPick, onRetry }: ResultsProps) {
  if (term.length < MIN_PATIENT_SEARCH_CHARS) {
    return <p className="text-xs text-muted-foreground" id="patient-picker-hint">Type at least {MIN_PATIENT_SEARCH_CHARS} characters of a name, phone number or patient code.</p>;
  }
  if (error !== undefined) return <ErrorState error={error} title="Could not search patients" compact onRetry={onRetry} retrying={loading} />;
  if (loading) return <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground" role="status"><Spinner className="h-4 w-4" label="Searching" /> Searching…</div>;
  if (items.length === 0) return <p className="py-2 text-xs text-muted-foreground" role="status">No patient matches “{term}”. Check the spelling, or add the patient first on the Patients page.</p>;
  return (
    <ul className="max-h-48 divide-y divide-border overflow-auto rounded-lg border border-border" aria-label="Matching patients">
      {items.map((p) => (
        <li key={p.id}>
          <button type="button" onClick={() => onPick(p)} className="flex min-h-[44px] w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none">
            <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 truncate">{patientOptionLabel(p)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

interface Props {
  value: PickablePatient | null;
  onChange: (p: PickablePatient | null) => void;
  invalid?: boolean;
}

/** Choose a patient by name / phone / code instead of pasting an id. Reads `GET /patients?search=` (patients:read). */
export function PatientPicker({ value, onChange, invalid }: Props) {
  const [text, setText] = useState('');
  const changeRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // The control that was just used is replaced by the other view; move focus to its successor so keyboard and
  // screen-reader users do not land on <body> (and the modal's focus trap) after choosing or changing a patient.
  const [focusNext, setFocusNext] = useState<'change' | 'search' | null>(null);
  useEffect(() => {
    if (focusNext === 'change' && value) changeRef.current?.focus();
    else if (focusNext === 'search' && !value) inputRef.current?.focus();
    else return;
    setFocusNext(null);
  }, [focusNext, value]);
  const [debounced] = useDebounce(text, 300);
  const term = patientSearchTerm(debounced);

  const q = useQuery({
    queryKey: ['patient-picker', term],
    queryFn: () => patientsApi.list({ search: term, limit: 8 }),
    enabled: !value && term.length >= MIN_PATIENT_SEARCH_CHARS,
  });

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2" data-testid="selected-patient">
        <span className="min-w-0 truncate text-sm font-medium">{patientOptionLabel(value)}</span>
        <button type="button" ref={changeRef} onClick={() => { setFocusNext('search'); onChange(null); setText(''); }} aria-label="Change patient" className="rounded p-2 text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search name, phone or patient code"
          aria-label="Search patient"
          aria-describedby="patient-picker-hint"
          aria-invalid={invalid || undefined}
          autoComplete="off"
          className={`input-base w-full pl-9 ${invalid ? 'border-destructive' : ''}`}
        />
      </div>
      <PatientSearchResults
        term={term}
        loading={q.isFetching}
        error={q.isError ? q.error ?? new Error('Request failed') : undefined}
        items={(q.data?.items ?? []) as PickablePatient[]}
        onPick={(p) => { setFocusNext('change'); onChange(p); }}
        onRetry={() => q.refetch()}
      />
      {invalid && <p role="alert" className="text-xs text-destructive">Choose a patient from the results.</p>}
    </div>
  );
}
