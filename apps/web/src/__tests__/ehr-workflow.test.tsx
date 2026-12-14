/**
 * H2 Phase 2: clinical workflow UI. EVIDENCE TYPE: pure-function tests of lib/ehr.ts (validation, payloads, submit helpers with fake APIs)
 * plus server-rendered markup with seeded query results (no browser, no network, no click simulation: this setup has no DOM).
 * Real clicks, focus and the actual requests are verified separately in a browser.
 */
import * as React from 'react';
import EhrPage from '@/app/(dashboard)/patients/[id]/ehr/page';
import PrescriptionsPage from '@/app/(dashboard)/patients/[id]/prescriptions/page';
import { VisitDialog } from '@/components/ehr/visit-dialog';
import { DiagnosisDialog } from '@/components/ehr/diagnosis-dialog';
import { VisitPicker } from '@/components/ehr/visit-picker';
import { ToothModal } from '@/components/dental-chart/ToothModal';
import { DentalChart } from '@/components/dental-chart/DentalChart';
import {
  ALL_FDI, buildDiagnosis, buildVisitCreate, buildVisitUpdate, canViewClinical, canWriteClinical, emptyDiagnosisForm, emptyVisitForm, linkedVisitId,
  submitDiagnosis, submitTooth, submitVisit, validateDiagnosis, validateTooth, validateVisit, visitOptions, LIMITS,
} from '@/lib/ehr';
import { failQueries, html, httpError, networkDown, newClient, succeedQueries, unavailable503 } from './helpers';

let mockRole = 'dentist';
let mockSearch = '';
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'dent-1', fullName: 'Dr T', role: mockRole }, tenant: { name: 'C' }, isLoading: false }) }));
jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'p1' }), usePathname: () => '/', useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(mockSearch),
}));
afterEach(() => { mockRole = 'dentist'; mockSearch = ''; });

const TODAY = '2026-12-06';
const keyIs = (...n: string[]) => (k: readonly unknown[]) => n.includes(String(k[0]));
const noop = () => undefined;
const render = (ui: React.ReactElement, mutate?: (qc: ReturnType<typeof newClient>) => void) => { const qc = newClient(); html(ui, qc); mutate?.(qc); return html(ui, qc); };
const chart = { id: 'c1', patientId: 'p1', teeth: ALL_FDI.map((n) => ({ id: `t${n}`, fdiNumber: n, condition: 'healthy', affectedSurfaces: [], notes: null, history: [] })) };
const visit = (o: object = {}) => ({
  id: 'v1', visitDate: '2026-12-05T00:00:00.000Z', chiefComplaint: 'Pain lower right', clinicalNotes: 'Deep caries on 46', dentist: { fullName: 'Asha Rao' },
  diagnoses: [{ id: 'd1', description: 'Dental caries', toothFdi: 46, severity: 'moderate', icdCode: 'K02.1' }], prescriptions: [{ id: 'rx-abcdef12', items: [{}, {}] }], vitalSigns: {}, ...o,
});
const timeline = (items: any[] = [visit()]) => ({ items, total: items.length, page: 1, limit: 10, pages: 1 });

describe('role gate (SEC-02): clinical UI is dentist-only', () => {
  it.each(['receptionist', 'assistant', 'clinic_admin', 'super_admin', 'unknown'])('%s: neither the EHR nor the prescriptions page registers a request or shows clinical content', (role) => {
    mockRole = role;
    for (const Page of [EhrPage, PrescriptionsPage]) {
      const qc = newClient(); const m = html(<Page />, qc);
      expect(qc.getQueryCache().getAll()).toHaveLength(0);                                   // no patient, chart, timeline or prescription query is even created
      expect(m).toContain('Clinical records are available to dentists only.'); expect(m).toContain('role="alert"');
      expect(m).not.toMatch(/New visit|Dental Chart|New Prescription|Visit Timeline/);
    }
  });
  it('permission helpers: only the dentist reads and writes clinical records', () => {
    expect(['dentist', 'receptionist', 'assistant', 'clinic_admin', 'super_admin'].map((r) => [canViewClinical(r), canWriteClinical(r)])).toEqual([[true, true], [false, false], [false, false], [false, false], [false, false]]);
    expect(canViewClinical(undefined)).toBe(false);
  });
});

describe('EHR page: loading, error, empty, ready', () => {
  it('loading: skeletons are shown (aria-busy), no empty or error text', () => {
    const m = render(<EhrPage />);
    expect(m).toContain('aria-busy="true"'); expect(m).not.toContain('No visits recorded'); expect(m).not.toContain('role="alert"');
  });
  it('chart load failure is a visible error with retry and a reference, not an empty chart', () => {
    const m = render(<EhrPage />, (qc) => failQueries(qc, unavailable503(), keyIs('ehr-chart')));
    expect(m).toContain('Could not load the dental chart'); expect(m).toContain('role="alert"'); expect(m).toContain('Try again'); expect(m).toContain('req-ref');
    expect(m).not.toMatch(/Upper Jaw/);
  });
  it('chart: a successful but empty chart says so (distinct from an error)', () => {
    const m = render(<EhrPage />, (qc) => succeedQueries(qc, { id: 'c1', teeth: [] }, keyIs('ehr-chart')));
    expect(m).toContain('No dental chart data is available'); expect(m).not.toContain('Could not load the dental chart');
  });
  it('chart ready: the 32-tooth chart renders', () => {
    const m = render(<EhrPage />, (qc) => succeedQueries(qc, chart, keyIs('ehr-chart')));
    expect(m).toContain('Upper Jaw'); expect(m).toContain('Lower Jaw');
  });
  it('patient load failure shows its own error and offers no visit action, tabs or clinical sections', () => {
    const m = render(<EhrPage />, (qc) => failQueries(qc, networkDown(), keyIs('patient')));
    expect(m).toContain('Could not load the patient'); expect(m).toContain('Cannot reach the server'); for (const hidden of ['New visit', 'role="tablist"', 'Dental Chart', 'Visit Timeline', 'Prescriptions']) expect(m).not.toContain(hidden);
  });
  it('a 403 from the API (role changed server-side) is shown as an error, never as empty data', () => {
    const m = render(<EhrPage />, (qc) => failQueries(qc, httpError(403, { message: 'Forbidden resource' }), keyIs('ehr-chart')));
    expect(m).toContain('Could not load the dental chart'); expect(m).toContain('role="alert"');
  });
});

describe('dentist actions', () => {
  it('the dentist is offered New visit and a link to prescriptions', () => {
    const m = render(<EhrPage />, (qc) => succeedQueries(qc, chart, keyIs('ehr-chart')));
    expect(m).toContain('New visit'); expect(m).toContain('/patients/p1/prescriptions');
  });
});

describe('visit timeline (?tab=timeline)', () => {
  beforeEach(() => { mockSearch = 'tab=timeline'; });
  it('loading: skeleton only', () => { const m = render(<EhrPage />); expect(m).toContain('aria-busy="true"'); expect(m).not.toContain('No visits recorded yet'); });
  it('failure is an error with retry, never "No visits recorded yet"', () => {
    const m = render(<EhrPage />, (qc) => failQueries(qc, unavailable503(), keyIs('ehr-timeline')));
    expect(m).toContain('Could not load the visit timeline'); expect(m).toContain('role="alert"'); expect(m).not.toContain('No visits recorded yet');
  });
  it('empty (successful, zero visits): says so and points the dentist to New visit', () => {
    const m = render(<EhrPage />, (qc) => succeedQueries(qc, timeline([]), keyIs('ehr-timeline')));
    expect(m).toContain('No visits recorded yet'); expect(m).toContain('Use “New visit”'); expect(m).not.toContain('Could not load');
  });
  it('ready: date, dentist, complaint, notes, diagnoses (tooth, severity, ICD) and the Dx and Rx counts', () => {
    const m = render(<EhrPage />, (qc) => succeedQueries(qc, timeline(), keyIs('ehr-timeline')));
    for (const t of ['05 Dec 2026', 'Pain lower right', 'Deep caries on 46', 'Dental caries', '(Tooth 46)', 'moderate', 'K02.1', '1 Dx', '1 Rx', 'Rx# ABCDEF12', '1 visit']) expect(m).toContain(t);
  });
  it('the dentist gets Edit visit, Add diagnosis and a prescription link carrying the visit id', () => {
    const m = render(<EhrPage />, (qc) => succeedQueries(qc, timeline(), keyIs('ehr-timeline')));
    expect(m).toContain('Edit visit'); expect(m).toContain('Add diagnosis'); expect(m).toContain('/patients/p1/prescriptions?visit=v1&amp;new=1');
  });
  it('a failed REFRESH keeps the loaded visits on screen with a stale notice', () => {
    const m = render(<EhrPage />, (qc) => { succeedQueries(qc, timeline(), keyIs('ehr-timeline')); for (const q of qc.getQueryCache().getAll()) if (q.queryKey[0] === 'ehr-timeline') q.setState({ ...q.state, status: 'error', error: networkDown(), fetchStatus: 'idle' } as never); });
    expect(m).toContain('Deep caries on 46'); expect(m).toContain('Could not refresh');
  });
  it('multi-page timeline shows pagination', () => {
    const m = render(<EhrPage />, (qc) => succeedQueries(qc, { ...timeline(), pages: 3, total: 25 }, keyIs('ehr-timeline')));
    expect(m).toContain('1 / 3'); expect(m).toContain('Next →');
  });
});

describe('visit dialog (create / edit)', () => {
  const create = (initial?: object) => html(<VisitDialog patientId="p1" dentistId="dent-1" onClose={noop} onSaved={noop} initial={initial as never} />, newClient());
  it('create: accessible dialog with date (required, not in the future), complaint and notes; nothing invalid is shown before submit', () => {
    const m = create();
    expect(m).toContain('role="dialog"'); expect(m).toContain('New visit'); expect(m).toContain('Visit date'); expect(m).toContain('Chief complaint'); expect(m).toContain('Clinical notes'); expect(m).toContain('type="date"'); expect(m).toContain(`max="${new Date().getFullYear()}`);
    expect(m).not.toContain('role="alert"'); expect(m).toContain('Save visit');
  });
  it('validation errors appear after a submit attempt, each tied to its field', () => {
    const m = create({ submitted: true, form: { visitDate: '', chiefComplaint: 'x'.repeat(1001), clinicalNotes: '' } });
    expect(m).toContain('Choose the visit date.'); expect(m).toContain('Keep the complaint under 1000'); expect(m).toContain('aria-invalid="true"');
  });
  it('a server failure is shown inside the dialog and the entered values stay', () => {
    const m = create({ serverError: 'Dentist not found in this clinic', form: { visitDate: '2026-12-05', chiefComplaint: 'Pain', clinicalNotes: 'n' } });
    expect(m).toContain('Not saved'); expect(m).toContain('Dentist not found in this clinic'); expect(m).toContain('value="Pain"');
  });
  it('edit: the date is fixed (disabled, with the reason) and the fields are prefilled', () => {
    const m = html(<VisitDialog patientId="p1" dentistId="d" visit={visit()} onClose={noop} onSaved={noop} />, newClient());
    expect(m).toContain('Edit visit'); expect(m).toContain('disabled'); expect(m).toContain('cannot be changed'); expect(m).toContain('value="2026-12-05"'); expect(m).toContain('value="Pain lower right"'); expect(m).toContain('Save changes');
  });
});

describe('diagnosis dialog', () => {
  const dlg = (initial?: object) => html(<DiagnosisDialog patientId="p1" visitId="v1" onClose={noop} onSaved={noop} initial={initial as never} />, newClient());
  it('offers the 32 valid teeth, the three severities, ICD code, and requires a description', () => {
    const m = dlg(); expect(m).toContain('Add diagnosis'); expect(m).toContain('role="dialog"');
    for (const n of [11, 18, 21, 28, 31, 38, 41, 48]) expect(m).toContain(`<option value="${n}">`);
    expect(m).not.toContain('<option value="19">'); expect(m).not.toContain('<option value="29">');
    for (const s of ['Mild', 'Moderate', 'Severe']) expect(m).toContain(s); expect(m).toContain('ICD code'); expect(m).not.toContain('role="alert"');
  });
  it('shows field errors after a submit attempt and server errors inside the dialog', () => {
    expect(dlg({ submitted: true, form: { description: '', fdiNumber: '19', severity: 'critical', icdCode: 'K 1' } })).toMatch(/Describe the diagnosis[\s\S]*valid tooth number[\s\S]*mild, moderate or severe[\s\S]*letters, digits/);
    const m = dlg({ serverError: 'Visit not found' }); expect(m).toContain('Not saved'); expect(m).toContain('Visit not found');
  });
});

describe('tooth modal: validation and a visible save error', () => {
  const tooth = { id: 't16', fdiNumber: 16, condition: 'decayed', affectedSurfaces: ['mesial'], notes: 'n', history: [] } as any;
  it('is an accessible dialog with a notes limit', () => {
    const m = html(<ToothModal tooth={tooth} onClose={noop} onSave={async () => undefined} />, newClient());
    expect(m).toContain('role="dialog"'); expect(m).toContain('Tooth 16'); expect(m).toContain(`maxLength="${LIMITS.toothNotes}"`); expect(m).not.toContain('role="alert"');
  });
});

describe('CH-1A: tooth amendments need a reason; primary teeth are chartable', () => {
  const tooth = { id: 't16', fdiNumber: 16, condition: 'decayed', affectedSurfaces: [], notes: null, history: [] } as any;
  it('the modal has a required reason field', () => {
    const m = html(<ToothModal tooth={tooth} onClose={noop} onSave={async () => undefined} />, newClient());
    expect(m).toContain('Reason for change'); expect(m).toContain('id="tooth-reason-16"'); expect(m).toContain('required=""');
    expect(m).toContain(`maxLength="${LIMITS.amendmentReasonMax}"`);
  });
  it.each([[undefined], [''], ['   '], ['ab']])('validateTooth rejects reason %p', (reason) => { expect(validateTooth({ reason }).reason).toMatch(/reason/i); });
  it('validateTooth accepts 3 to 500 characters and rejects 501', () => {
    expect(validateTooth({ reason: 'abc' }).reason).toBeUndefined(); expect(validateTooth({ reason: 'x'.repeat(500) }).reason).toBeUndefined();
    expect(validateTooth({ reason: 'x'.repeat(501) }).reason).toMatch(/under 500/);
  });
  it('submitTooth sends nothing without a reason, and trims the reason it does send', async () => {
    const updateTooth = jest.fn(async () => ({ ok: 1 }));
    const bad = await submitTooth('p1', 16, { condition: 'filled', affectedSurfaces: [], reason: '  ' }, { updateTooth });
    expect(bad.ok).toBe(false); expect(updateTooth).not.toHaveBeenCalled();
    const good = await submitTooth('p1', 16, { condition: 'filled', affectedSurfaces: [], reason: '  Restored  ' }, { updateTooth });
    expect(good.ok).toBe(true); expect(updateTooth).toHaveBeenCalledWith('p1', 16, expect.objectContaining({ reason: 'Restored' }));
  });
  const permanent = [18,17,16,15,14,13,12,11,21,22,23,24,25,26,27,28,31,32,33,34,35,36,37,38,48,47,46,45,44,43,42,41]
    .map((n) => ({ id: `t${n}`, fdiNumber: n, condition: 'healthy', affectedSurfaces: [], notes: null, history: [] }));
  const chartOf = (extra: any[] = []) => ({ id: 'c1', patientId: 'p1', teeth: [...permanent, ...extra] }) as any;
  it('a permanent-only chart offers primary teeth on request and shows no primary rows by default', () => {
    const m = html(<DentalChart patientId="p1" chart={chartOf()} onChartUpdated={noop} />, newClient());
    expect(m).toContain('Show primary teeth'); expect(m).not.toContain('aria-label="Primary teeth"');
  });
  it('read-only charts do not offer the primary toggle', () => {
    expect(html(<DentalChart patientId="p1" chart={chartOf()} onChartUpdated={noop} readOnly />, newClient())).not.toContain('Show primary teeth');
  });
  it('a chart with a charted primary tooth shows the primary rows, with empty slots for the uncharted ones', () => {
    const m = html(<DentalChart patientId="p1" chart={chartOf([{ id: 't55', fdiNumber: 55, condition: 'decayed', affectedSurfaces: [], notes: null, history: [] }])} onChartUpdated={noop} />, newClient());
    expect(m).toContain('aria-label="Primary teeth"'); expect(m).toContain('aria-label="Chart primary tooth 51"'); expect(m).not.toContain('Show primary teeth');
  });
});

describe('prescription visit picker', () => {
  const picker = (value: string, mutate?: (qc: ReturnType<typeof newClient>) => void) => render(<VisitPicker patientId="p1" value={value} onChange={noop} />, mutate);
  it('loading: skeleton', () => expect(picker('')).toContain('aria-busy="true"'));
  it('failure: an error with retry, never an empty list', () => {
    const m = picker('', (qc) => failQueries(qc, unavailable503(), keyIs('ehr-visits'))); expect(m).toContain('Could not load visits'); expect(m).toContain('role="alert"'); expect(m).not.toContain('No visits recorded yet');
  });
  it('empty: only the standalone option, with guidance', () => {
    const m = picker('', (qc) => succeedQueries(qc, timeline([]), keyIs('ehr-visits'))); expect(m).toContain('No visit (standalone prescription)'); expect(m).toContain('No visits recorded yet');
  });
  it('ready: lists this patient\'s visits by date and complaint; the preselected one is selected', () => {
    const items = [visit(), visit({ id: 'v2', visitDate: '2026-11-01T00:00:00.000Z', chiefComplaint: 'Check-up' })];
    const m = picker('v2', (qc) => succeedQueries(qc, timeline(items), keyIs('ehr-visits')));
    expect(m).toContain('05/12/2026 · Pain lower right'); expect(m).toContain('01/11/2026 · Check-up'); expect(m).toMatch(/<option value="v2" selected/);
  });
  it('a visit id that is not one of the patient\'s visits is not selected (stale or foreign id)', () => {
    const m = picker('foreign', (qc) => succeedQueries(qc, timeline(), keyIs('ehr-visits'))); expect(m).not.toMatch(/value="foreign"/); expect(m).not.toMatch(/<option value="v1" selected/);
  });
});

describe('prescriptions page: visit-linked prescription', () => {
  const seed = (qc: ReturnType<typeof newClient>) => { succeedQueries(qc, { items: [], total: 0 }, keyIs('prescriptions')); succeedQueries(qc, timeline(), keyIs('ehr-visits')); succeedQueries(qc, { fullName: 'Riya' }, keyIs('patient')); };
  it('arriving from a visit card (?visit=v1&new=1) opens the builder linked to that visit, with the picker', () => {
    mockSearch = 'visit=v1&new=1';
    const m = render(<PrescriptionsPage />, seed);
    expect(m).toContain('data-visit-id="v1"'); expect(m).toContain('Link to a visit'); expect(m).toMatch(/<option value="v1" selected/); expect(m).toContain('New Prescription');
  });
  it('without a visit the builder is standalone (no visit id)', () => {
    mockSearch = 'new=1'; const m = render(<PrescriptionsPage />, seed);
    expect(m).toContain('data-visit-id=""'); expect(m).toContain('No visit (standalone prescription)');
  });
  it('the builder stays closed until requested; a failed list load is an error, not "No prescriptions yet"', () => {
    const closed = render(<PrescriptionsPage />, seed); expect(closed).not.toContain('Link to a visit'); expect(closed).toContain('No prescriptions yet');
    const failed = render(<PrescriptionsPage />, (qc) => failQueries(qc, unavailable503(), keyIs('prescriptions')));
    expect(failed).toContain('Could not load prescriptions'); expect(failed).not.toContain('No prescriptions yet');
  });
  it('lists the patient\'s prescriptions', () => {
    const m = render(<PrescriptionsPage />, (qc) => { seed(qc); succeedQueries(qc, { items: [{ id: 'rx1', items: [{ medicineName: 'Amoxicillin' }], createdAt: '2026-12-05T00:00:00Z', dentist: { fullName: 'Asha' } }], total: 1 }, keyIs('prescriptions')); });
    expect(m).toContain('1 prescription'); expect(m).not.toContain('No prescriptions yet');
  });
});

describe('lib/ehr: visit validation and payloads', () => {
  it('create requires a real, non-future date; bounded text', () => {
    expect(validateVisit({ ...emptyVisitForm(TODAY) }, { today: TODAY })).toEqual({});
    expect(validateVisit({ ...emptyVisitForm(TODAY), visitDate: '' }, { today: TODAY }).visitDate).toMatch(/Choose/);
    expect(validateVisit({ ...emptyVisitForm(TODAY), visitDate: '2026-02-30' }, { today: TODAY }).visitDate).toMatch(/valid/);
    expect(validateVisit({ ...emptyVisitForm(TODAY), visitDate: '2026-12-07' }, { today: TODAY }).visitDate).toMatch(/future/);
    expect(validateVisit({ ...emptyVisitForm(TODAY), visitDate: TODAY }, { today: TODAY })).toEqual({});
    expect(validateVisit({ ...emptyVisitForm(TODAY), clinicalNotes: 'x'.repeat(10_001) }, { today: TODAY }).clinicalNotes).toBeDefined();
    expect(validateVisit({ ...emptyVisitForm(TODAY), chiefComplaint: 'x'.repeat(1001) }, { today: TODAY }).chiefComplaint).toBeDefined();
  });
  it('edit ignores the (fixed) date', () => expect(validateVisit({ visitDate: '', chiefComplaint: '', clinicalNotes: '' }, { editing: true })).toEqual({}));
  it('create payload: only approved keys, trimmed, empty optionals omitted; no clinic or patient id', () => {
    expect(buildVisitCreate({ visitDate: TODAY, chiefComplaint: ' pain ', clinicalNotes: '' }, 'dent-1')).toEqual({ dentistId: 'dent-1', visitDate: TODAY, chiefComplaint: 'pain' });
    expect(Object.keys(buildVisitCreate({ visitDate: TODAY, chiefComplaint: 'a', clinicalNotes: 'b' }, 'd', 'appt-1')).sort()).toEqual(['appointmentId', 'chiefComplaint', 'clinicalNotes', 'dentistId', 'visitDate']);
  });
  it('update payload carries only what changed', () => {
    const orig = visit();
    expect(buildVisitUpdate({ visitDate: TODAY, chiefComplaint: 'Pain lower right', clinicalNotes: 'Deep caries on 46' }, orig)).toEqual({});
    expect(buildVisitUpdate({ visitDate: TODAY, chiefComplaint: 'Pain lower right', clinicalNotes: 'Updated' }, orig)).toEqual({ clinicalNotes: 'Updated' });
  });
});

describe('lib/ehr: diagnosis validation and payloads', () => {
  const ok = { description: 'Dental caries', fdiNumber: '46', severity: 'moderate', icdCode: 'K02.1' };
  it('accepts a complete and a minimal diagnosis', () => { expect(validateDiagnosis(ok)).toEqual({}); expect(validateDiagnosis({ ...emptyDiagnosisForm(), description: 'x' })).toEqual({}); });
  it.each([
    ['empty description', { description: ' ' }, 'description'], ['description over 500', { description: 'x'.repeat(501) }, 'description'],
    ['FDI 19', { fdiNumber: '19' }, 'fdiNumber'], ['FDI 49', { fdiNumber: '49' }, 'fdiNumber'], ['FDI text', { fdiNumber: 'ab' }, 'fdiNumber'],
    ['severity critical', { severity: 'critical' }, 'severity'], ['ICD with space', { icdCode: 'K 1' }, 'icdCode'], ['ICD over 20', { icdCode: 'K'.repeat(21) }, 'icdCode'], ['ICD markup', { icdCode: '<b>' }, 'icdCode'],
  ])('%s is rejected', (_n, over, field) => { expect(validateDiagnosis({ ...ok, ...over })).toHaveProperty(field); });
  it('every real FDI number validates', () => { for (const n of ALL_FDI) expect(validateDiagnosis({ ...ok, fdiNumber: String(n) })).toEqual({}); });
  it('payload: exactly the DTO fields, FDI as a number, blanks omitted, nothing else', () => {
    expect(buildDiagnosis(ok)).toEqual({ description: 'Dental caries', fdiNumber: 46, severity: 'moderate', icdCode: 'K02.1' });
    expect(buildDiagnosis({ ...emptyDiagnosisForm(), description: ' x ' })).toEqual({ description: 'x' });
  });
});

describe('lib/ehr: submit helpers (successful saves, validation failures, API failures)', () => {
  const api = () => ({ createVisit: jest.fn(async (_p: string, d: any) => ({ id: 'new', ...d })), updateVisit: jest.fn(async (_p: string, _v: string, d: any) => ({ id: 'v1', ...d })), addDiagnosis: jest.fn(async (_p: string, _v: string, d: any) => ({ id: 'd1', ...d })), updateTooth: jest.fn(async (_p: string, f: number, d: any) => ({ fdiNumber: f, ...d })) });
  it('create visit: success sends one request with the approved body', async () => {
    const a = api(); const r = await submitVisit({ kind: 'create', patientId: 'p1', dentistId: 'dent-1' }, { visitDate: TODAY, chiefComplaint: 'Pain', clinicalNotes: '' }, a, TODAY);
    expect(r.ok).toBe(true); expect(a.createVisit).toHaveBeenCalledTimes(1); expect(a.createVisit).toHaveBeenCalledWith('p1', { dentistId: 'dent-1', visitDate: TODAY, chiefComplaint: 'Pain' });
  });
  it('create visit: a validation failure sends NOTHING and returns field errors', async () => {
    const a = api(); const r = await submitVisit({ kind: 'create', patientId: 'p1', dentistId: 'd' }, { visitDate: '2027-01-01', chiefComplaint: '', clinicalNotes: '' }, a, TODAY);
    expect(r).toMatchObject({ ok: false, errors: { visitDate: expect.stringMatching(/future/) } }); expect(a.createVisit).not.toHaveBeenCalled();
  });
  it('create visit: API failures become safe messages (409 conflict, 404 dentist, 503, network); never a success', async () => {
    for (const [err, text] of [[httpError(409, { message: 'A visit already exists for this appointment' }), /already exists|conflicts/i], [httpError(404, { message: 'Dentist not found in this clinic' }), /Dentist not found|could not find/i], [unavailable503(), /temporarily unavailable/], [networkDown(), /Cannot reach the server/]] as const) {
      const a = api(); a.createVisit.mockRejectedValueOnce(err);
      const r = await submitVisit({ kind: 'create', patientId: 'p1', dentistId: 'd' }, { visitDate: TODAY, chiefComplaint: '', clinicalNotes: '' }, a, TODAY);
      expect(r.ok).toBe(false); expect((r as any).message).toMatch(text);
    }
  });
  it('edit visit: sends only the changed fields; nothing changed sends no request', async () => {
    const a = api(); const orig = visit();
    const same = await submitVisit({ kind: 'edit', patientId: 'p1', visit: orig }, { visitDate: TODAY, chiefComplaint: 'Pain lower right', clinicalNotes: 'Deep caries on 46' }, a);
    expect(same.ok).toBe(true); expect(a.updateVisit).not.toHaveBeenCalled();
    await submitVisit({ kind: 'edit', patientId: 'p1', visit: orig }, { visitDate: TODAY, chiefComplaint: 'Pain lower right', clinicalNotes: 'Updated' }, a);
    expect(a.updateVisit).toHaveBeenCalledWith('p1', 'v1', { clinicalNotes: 'Updated' });
  });
  it('edit visit: a 404 (visit of another patient or clinic) is a failure message', async () => {
    const a = api(); a.updateVisit.mockRejectedValueOnce(httpError(404, { message: 'Visit not found' }));
    const r = await submitVisit({ kind: 'edit', patientId: 'p1', visit: visit() }, { visitDate: TODAY, chiefComplaint: 'x', clinicalNotes: '' }, a); expect(r.ok).toBe(false);
  });
  it('diagnosis: success sends exactly the DTO body; invalid sends nothing; API failure is a message', async () => {
    const a = api(); const f = { description: 'Caries', fdiNumber: '16', severity: 'mild', icdCode: '' };
    expect((await submitDiagnosis('p1', 'v1', f, a)).ok).toBe(true); expect(a.addDiagnosis).toHaveBeenCalledWith('p1', 'v1', { description: 'Caries', fdiNumber: 16, severity: 'mild' });
    const bad = api(); expect(await submitDiagnosis('p1', 'v1', { ...f, fdiNumber: '19' }, bad)).toMatchObject({ ok: false, errors: { fdiNumber: expect.any(String) } }); expect(bad.addDiagnosis).not.toHaveBeenCalled();
    const down = api(); down.addDiagnosis.mockRejectedValueOnce(unavailable503()); expect(await submitDiagnosis('p1', 'v1', f, down)).toMatchObject({ ok: false });
  });
  it('tooth: success, notes over the limit sends nothing, API failure is a message', async () => {
    const a = api(); expect((await submitTooth('p1', 16, { reason: 'Charting update', condition: 'filled', affectedSurfaces: ['mesial'], notes: 'ok' }, a)).ok).toBe(true); expect(a.updateTooth).toHaveBeenCalledTimes(1);
    const b = api(); expect(await submitTooth('p1', 16, { reason: 'Charting update', condition: 'filled', affectedSurfaces: [], notes: 'x'.repeat(1001) }, b)).toMatchObject({ ok: false, errors: { notes: expect.any(String) } }); expect(b.updateTooth).not.toHaveBeenCalled();
    const c = api(); c.updateTooth.mockRejectedValueOnce(httpError(403, { message: 'Forbidden resource' })); expect(await submitTooth('p1', 16, { reason: 'Charting update', condition: 'filled', affectedSurfaces: [] }, c)).toMatchObject({ ok: false });
  });
  it('validateTooth boundary: exactly 1000 characters is allowed', () => { expect(validateTooth({ notes: 'x'.repeat(1000), reason: 'Charting update' })).toEqual({}); expect(validateTooth({ notes: 'x'.repeat(1001), reason: 'Charting update' }).notes).toBeDefined(); });
});

describe('lib/ehr: visit options for the prescription builder', () => {
  const items = [visit(), visit({ id: 'v2', visitDate: '2026-11-01T00:00:00.000Z', chiefComplaint: undefined }), { visitDate: '2026-10-01' }];
  it('lists only entries with an id, as dd/mm/yyyy with the complaint when present', () => {
    expect(visitOptions(items)).toEqual([{ id: 'v1', label: '05/12/2026 · Pain lower right' }, { id: 'v2', label: '01/11/2026' }]); expect(visitOptions(undefined)).toEqual([]);
  });
  it('only an id from the patient\'s own list can be linked to a prescription', () => {
    const o = visitOptions(items);
    expect(linkedVisitId('v1', o)).toBe('v1'); expect(linkedVisitId('foreign-visit', o)).toBeUndefined(); expect(linkedVisitId('', o)).toBeUndefined(); expect(linkedVisitId(undefined, o)).toBeUndefined(); expect(linkedVisitId('v1', [])).toBeUndefined();
  });
});
