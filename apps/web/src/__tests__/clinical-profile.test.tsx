/**
 * SEC-02: clinical profile UI, payload helper, save flow and Patients navigation. Server-rendered markup plus pure
 * functions and mocked API calls: NO DOM interaction, NO browser, NO real API. Permissions come from the real
 * lib/permissions.ts (the read-only case uses its real ADMIN_CLINICAL_GRANTS mechanism, restored afterwards).
 */
import * as React from 'react';
import { ClinicalProfile } from '@/components/patients/clinical-profile';
import { ADMIN_CLINICAL_GRANTS, hasPermission } from '@/lib/permissions';
import { navFor } from '@/components/layout/nav-items';
import {
  NO_CHANGES_MESSAGE, REFRESH_FAILED_MESSAGE, SAVE_FAILED_MESSAGE, bloodGroupClearable, bloodGroupLabel, buildClinicalPayload, clinicalFormFrom,
  clinicalLocks, initialProfileState, profileReducer, refreshPatient, saveClinicalProfile, submitClinicalForm, type ProfileAction, type ProfileState,
} from '@/lib/clinical-profile';
import { createSubmitGuard } from '@/lib/api-error';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { html, httpError, networkDown, newClient } from './helpers';

const patient = { id: 'p1', fullName: 'Asha', bloodGroup: 'A_POS', allergies: ['penicillin', 'latex'], medicalConditions: ['diabetes'] };
const render = (role: string | undefined, p: Record<string, any> | undefined = patient) => html(<ClinicalProfile patient={p} role={role} />, newClient());

describe('clinical profile visibility follows the real permission mirror', () => {
  it.each(['assistant', 'receptionist', 'clinic_admin', 'super_admin', 'intern', undefined])('%s: no clinical profile, no clinical value, no controls', (role) => {
    const m = render(role as string | undefined);
    expect(m).toBe('');
    for (const s of ['Clinical Profile', 'penicillin', 'diabetes', 'A+', 'Edit']) expect(m).not.toContain(s);
  });
  it('dentist (treatments:read + write): sees values and the Edit control', () => {
    const m = render('dentist');
    expect(m).toContain('Clinical Profile');
    expect(m).toContain('A+');
    expect(m).toContain('penicillin, latex');
    expect(m).toContain('diabetes');
    expect(m).toContain('>Edit<');
  });
  it('shows "Not recorded" / "None recorded" for empty or unknown values', () => {
    const m = render('dentist', { id: 'p2', bloodGroup: 'unknown', allergies: [], medicalConditions: [] });
    expect(m).toContain('Not recorded');
    expect(m.match(/None recorded/g)?.length).toBe(2);
  });
  it('read-only when only treatments:read is granted (explicit grant); Edit appears only with treatments:write', () => {
    try {
      ADMIN_CLINICAL_GRANTS.clinic_admin.push('treatments:read');
      expect(hasPermission('clinic_admin', 'treatments:write')).toBe(false);
      const ro = render('clinic_admin');
      expect(ro).toContain('Clinical Profile');
      expect(ro).toContain('penicillin');
      expect(ro).not.toContain('>Edit<');
      ADMIN_CLINICAL_GRANTS.clinic_admin.push('treatments:write');
      expect(render('clinic_admin')).toContain('>Edit<');
    } finally { ADMIN_CLINICAL_GRANTS.clinic_admin.length = 0; }
    expect(render('clinic_admin')).toBe('');
  });
});

const blank = { id: 'p0', bloodGroup: 'unknown', allergies: [], medicalConditions: [] };

describe('buildClinicalPayload (original is mandatory)', () => {
  it('contains only bloodGroup, allergies and medicalHistory, whatever the form state holds', () => {
    const p = buildClinicalPayload({ bloodGroup: 'O+', allergies: ' latex ', medicalHistory: 'asthma', fullName: 'Hack', phone: '+911', dateOfBirth: '1990-01-01', clinicId: 'x', outstandingBalance: 0, waOptIn: true } as any, blank);
    expect(p).toEqual({ bloodGroup: 'O+', allergies: 'latex', medicalHistory: 'asthma' });
    expect(Object.keys(p).sort()).toEqual(['allergies', 'bloodGroup', 'medicalHistory']);
  });
  it('omits a blank or invalid blood group; blank lists are sent only when they differ from the original (they clear)', () => {
    expect(buildClinicalPayload({ bloodGroup: '', allergies: '', medicalHistory: '' }, patient)).toEqual({ allergies: '', medicalHistory: '' });
    expect(buildClinicalPayload({ bloodGroup: '', allergies: '', medicalHistory: '' }, blank)).toEqual({});
    expect(buildClinicalPayload({ bloodGroup: 'Z+', allergies: 'x' }, blank)).toEqual({ allergies: 'x' });
    expect(buildClinicalPayload({ bloodGroup: 'unknown' }, blank)).toEqual({});
    expect(buildClinicalPayload({ allergies: 5 as any, medicalHistory: null as any }, blank)).toEqual({});
  });
  it('accepts the enum key form as input and sends the display value', () => {
    expect(buildClinicalPayload({ bloodGroup: 'AB_NEG' }, blank)).toEqual({ bloodGroup: 'AB-' });
  });
  it('a missing or unusable original sends NOTHING (fail closed; no send-everything fallback)', () => {
    const full = { bloodGroup: 'O+', allergies: 'a', medicalHistory: 'b' };
    for (const bad of [undefined, null, 'x', 5]) expect(buildClinicalPayload(full, bad as any)).toEqual({});
  });
  it('maps patient rows to form values', () => {
    expect(clinicalFormFrom(patient)).toEqual({ bloodGroup: 'A+', allergies: 'penicillin, latex', medicalHistory: 'diabetes' });
    expect(clinicalFormFrom(undefined)).toEqual({ bloodGroup: '', allergies: '', medicalHistory: '' });
    expect(bloodGroupLabel('O_NEG')).toBe('O-');
    expect(bloodGroupLabel('unknown')).toBe('');
  });
});

describe('saveClinicalProfile', () => {
  it('success: PATCHes only the changed clinical keys for that patient, then refreshes once', async () => {
    const update = jest.fn().mockResolvedValue({});
    const onSaved = jest.fn();
    const r = await saveClinicalProfile('p0', { bloodGroup: 'B+', allergies: 'nuts', medicalHistory: '', fullName: 'Hack' } as any, { update, onSaved, original: blank });
    expect(r).toEqual({ ok: true, changed: true });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('p0', { bloodGroup: 'B+', allergies: 'nuts' });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
  it('API 403: returns a safe message, does not refresh, does not throw', async () => {
    const update = jest.fn().mockRejectedValue(httpError(403, { message: 'Changing allergies, medical history or blood group requires the clinical permission (treatments:write)' }));
    const onSaved = jest.fn();
    const r = await saveClinicalProfile('p0', { allergies: 'x' }, { update, onSaved, original: blank });
    expect(r.ok).toBe(false);
    expect((r as any).message).toMatch(/permission|not allowed|forbidden|clinical/i);
    expect(onSaved).not.toHaveBeenCalled();
  });
  it('network failure: returns a message and does not refresh', async () => {
    const onSaved = jest.fn();
    const r = await saveClinicalProfile('p0', { allergies: 'x' }, { update: jest.fn().mockRejectedValue(networkDown()), onSaved, original: blank });
    expect(r.ok).toBe(false);
    expect((r as any).message.length).toBeGreaterThan(0);
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe('Patients navigation matches patients:read', () => {
  it.each(['assistant', 'receptionist', 'dentist', 'clinic_admin', 'super_admin', 'intern', undefined])('%s', (role) => {
    const shown = navFor(role as string | undefined).some((n) => n.href === '/patients');
    expect(shown).toBe(hasPermission(role as string | undefined, 'patients:read'));
  });
  it('assistant does not see Patients; receptionist, dentist and administrators do', () => {
    expect(navFor('assistant').some((n) => n.href === '/patients')).toBe(false);
    for (const r of ['receptionist', 'dentist', 'clinic_admin', 'super_admin']) expect(navFor(r).some((n) => n.href === '/patients')).toBe(true);
  });
});

const commaPatient = { id: "p9", bloodGroup: "A_POS", allergies: ["Sulfa (rash, hives)", "latex"], medicalConditions: ["diabetes"] };
const renderEdit = (role: string, p: Record<string, any>) => html(<ClinicalProfile patient={p} role={role} initialEditing />, newClient());

describe("not recorded must not look like clearing a blood group", () => {
  it("a recorded blood group: the Not recorded option is disabled and the form explains clearing is unsupported", () => {
    expect(bloodGroupClearable(patient)).toBe(false);
    const m = renderEdit("dentist", patient);
    expect(m).toMatch(/<option value="" disabled="">Not recorded<\/option>/);
    expect(m).toContain("cannot be cleared here");
  });
  it("no recorded blood group: Not recorded is selectable and no explanation is shown", () => {
    const p = { id: "p3", bloodGroup: "unknown", allergies: [], medicalConditions: [] };
    expect(bloodGroupClearable(p)).toBe(true);
    const m = renderEdit("dentist", p);
    expect(m).toMatch(/<option value=""( selected="")?>Not recorded<\/option>/);
    expect(m).not.toMatch(/<option value=""[^>]*disabled/);
    expect(m).not.toContain("cannot be cleared here");
  });
  it("submitting Not recorded over an existing value sends nothing and makes no request", async () => {
    const update = jest.fn(); const onSaved = jest.fn();
    const r = await saveClinicalProfile("p1", { ...clinicalFormFrom(patient), bloodGroup: "" }, { update, onSaved, original: patient });
    expect(r).toEqual({ ok: true, changed: false });
    expect(update).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("only changed list fields are sent; comma-containing entries are never rewritten", () => {
  const same = clinicalFormFrom(patient);
  it("nothing changed -> empty payload", () => { expect(buildClinicalPayload(same, patient)).toEqual({}); });
  it("only blood group changed -> lists are NOT resent", () => {
    expect(buildClinicalPayload({ ...same, bloodGroup: "O+" }, patient)).toEqual({ bloodGroup: "O+" });
  });
  it("only allergies changed -> blood group and medical history are NOT resent", () => {
    expect(buildClinicalPayload({ ...same, allergies: "penicillin, latex, nuts" }, patient)).toEqual({ allergies: "penicillin, latex, nuts" });
  });
  it("multiple fields changed -> exactly those fields", () => {
    expect(buildClinicalPayload({ bloodGroup: "B-", allergies: "latex", medicalHistory: "asthma" }, patient)).toEqual({ bloodGroup: "B-", allergies: "latex", medicalHistory: "asthma" });
  });
  it("whitespace-only differences are not changes", () => {
    expect(buildClinicalPayload({ ...same, allergies: "  penicillin, latex  " }, patient)).toEqual({});
  });
  it("a list with a comma-containing entry is locked: never sent, even if the form state is manipulated, while other fields still save", () => {
    expect(clinicalLocks(commaPatient)).toEqual({ allergies: true, medicalHistory: false });
    const f = clinicalFormFrom(commaPatient);
    expect(buildClinicalPayload({ ...f, allergies: "TAMPERED" }, commaPatient)).toEqual({});
    expect(buildClinicalPayload({ ...f, allergies: "TAMPERED", medicalHistory: "diabetes, asthma" }, commaPatient)).toEqual({ medicalHistory: "diabetes, asthma" });
  });
  it("unchanged comma entries survive an edit of another field (not in the request at all)", async () => {
    const update = jest.fn().mockResolvedValue({}); const f = clinicalFormFrom(commaPatient);
    await saveClinicalProfile("p9", { ...f, bloodGroup: "O+" }, { update, onSaved: jest.fn(), original: commaPatient });
    expect(update).toHaveBeenCalledWith("p9", { bloodGroup: "O+" });
    expect(JSON.stringify(update.mock.calls)).not.toContain("Sulfa");
  });
  it("edit form: a locked list is disabled with an explanation; unlocked lists are editable", () => {
    const m = renderEdit("dentist", commaPatient);
    expect(m).toMatch(/id="cp-allergies"[^>]*disabled/);
    expect(m).not.toMatch(/id="cp-history"[^>]*disabled/);
    expect(m).toContain("contains a comma");
  });
});

// ── Behaviour of the form state machine and submit flow (the code the component runs; no DOM, no browser) ──

function makeStore(patientRow: Record<string, any>, init: Partial<ProfileState> = {}) {
  let s: ProfileState = { ...initialProfileState(patientRow), ...init };
  return { get s() { return s; }, dispatch: (a: ProfileAction) => { s = profileReducer(s, a); } };
}
const flow = (st: ReturnType<typeof makeStore>, row: Record<string, any>, deps: { update: any; refresh: any; guard?: ReturnType<typeof createSubmitGuard> }) =>
  submitClinicalForm({ guard: deps.guard ?? createSubmitGuard(), patient: row as any, getForm: () => st.s.form, update: deps.update, refresh: deps.refresh, dispatch: st.dispatch });

describe('open / close Edit', () => {
  it('Edit starts a session from the current patient; Cancel closes it', () => {
    const st = makeStore(patient);
    expect(st.s.editing).toBe(false);
    st.dispatch({ type: 'edit', patient });
    expect(st.s).toMatchObject({ editing: true, saving: false, error: null, notice: null, form: { bloodGroup: 'A+', allergies: 'penicillin, latex', medicalHistory: 'diabetes' } });
    st.dispatch({ type: 'cancel' });
    expect(st.s.editing).toBe(false);
  });
  it('typing updates only the named field', () => {
    const st = makeStore(patient);
    st.dispatch({ type: 'edit', patient });
    st.dispatch({ type: 'change', field: 'allergies', value: 'penicillin, latex, nuts' });
    expect(st.s.form).toEqual({ bloodGroup: 'A+', allergies: 'penicillin, latex, nuts', medicalHistory: 'diabetes' });
  });
});

describe('submit: typing and saving changed values', () => {
  it('sends only the changed field, refreshes once, closes the form with no notice or error', async () => {
    const st = makeStore(patient); const update = jest.fn().mockResolvedValue({}); const refresh = jest.fn().mockResolvedValue(undefined);
    st.dispatch({ type: 'edit', patient });
    st.dispatch({ type: 'change', field: 'allergies', value: 'penicillin, latex, nuts' });
    await flow(st, patient, { update, refresh });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('p1', { allergies: 'penicillin, latex, nuts' });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(st.s).toMatchObject({ editing: false, saving: false, error: null, notice: null });
  });
  it('saving is true while the request is in flight', async () => {
    const st = makeStore(patient); let release!: () => void;
    const update = jest.fn().mockReturnValue(new Promise<void>((res) => { release = res; }));
    st.dispatch({ type: 'edit', patient }); st.dispatch({ type: 'change', field: 'bloodGroup', value: 'O+' });
    const p = flow(st, patient, { update, refresh: jest.fn() });
    await Promise.resolve();
    expect(st.s.saving).toBe(true);
    release(); await p;
    expect(st.s.saving).toBe(false);
  });
});

describe('double submission', () => {
  it('a second submit while the first is in flight is ignored; a later one works', async () => {
    const st = makeStore(patient); const guard = createSubmitGuard(); let release!: () => void;
    const update = jest.fn().mockReturnValue(new Promise<void>((res) => { release = res; })); const refresh = jest.fn();
    st.dispatch({ type: 'edit', patient }); st.dispatch({ type: 'change', field: 'bloodGroup', value: 'O+' });
    const first = flow(st, patient, { update, refresh, guard });
    const second = flow(st, patient, { update, refresh, guard });
    await Promise.resolve();
    release(); await Promise.all([first, second]);
    expect(update).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    update.mockResolvedValue({});
    st.dispatch({ type: 'edit', patient: { ...patient, bloodGroup: 'O_POS' } }); st.dispatch({ type: 'change', field: 'bloodGroup', value: 'B+' });
    await flow(st, { ...patient, bloodGroup: 'O_POS' }, { update, refresh, guard });
    expect(update).toHaveBeenCalledTimes(2);
  });
});

describe('failed PATCH', () => {
  it('stays in edit mode, shows the error, never refreshes, saving resets', async () => {
    const st = makeStore(patient); const update = jest.fn().mockRejectedValue(httpError(403)); const refresh = jest.fn();
    st.dispatch({ type: 'edit', patient }); st.dispatch({ type: 'change', field: 'allergies', value: 'x' });
    await flow(st, patient, { update, refresh });
    expect(refresh).not.toHaveBeenCalled();
    expect(st.s).toMatchObject({ editing: true, saving: false, notice: null });
    expect(st.s.error).toMatch(/permission/i);
  });
  it('the error is rendered as an alert by the component, and no success notice appears', () => {
    const m = html(<ClinicalProfile patient={patient} role="dentist" initialState={{ editing: true, error: 'You do not have permission to do this.' }} />, newClient());
    expect(m).toContain('role="alert"');
    expect(m).toContain('You do not have permission to do this.');
    expect(m).not.toContain('role="status"');
  });
  it('an unexpected exception in the flow still releases saving and the guard', async () => {
    const st = makeStore(patient); const guard = createSubmitGuard();
    st.dispatch({ type: 'edit', patient });
    await submitClinicalForm({ guard, patient: patient as any, getForm: () => { throw new Error('boom'); }, update: jest.fn(), refresh: jest.fn(), dispatch: st.dispatch });
    expect(st.s).toMatchObject({ saving: false, error: SAVE_FAILED_MESSAGE });
    expect(guard.pending).toBe(false);
  });
});

describe('real TanStack Query v5 refetch (QueryClient + active observer; no injected callback)', () => {
  const key = ['patient', 'p1'];
  async function setup(initial: any) {
    let data = initial; let fail = false;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const observer = new QueryObserver(client, { queryKey: key, queryFn: async () => { if (fail) throw new Error('refetch failed'); return data; }, retry: false });
    const unsub = observer.subscribe(() => undefined);
    await observer.refetch();
    return { client, observer, set: (d: any) => { data = d; }, failNext: () => { fail = true; }, done: () => { unsub(); client.clear(); } };
  }

  it('successful PATCH then refetch: the cached patient is replaced with the refetched one', async () => {
    const env = await setup(patient);
    const updated = { ...patient, allergies: ['penicillin', 'latex', 'nuts'] };
    const st = makeStore(patient); st.dispatch({ type: 'edit', patient }); st.dispatch({ type: 'change', field: 'allergies', value: 'penicillin, latex, nuts' });
    const update = jest.fn().mockImplementation(async () => { env.set(updated); });
    await flow(st, patient, { update, refresh: () => refreshPatient(env.client, 'p1') });
    expect(env.client.getQueryData(key)).toEqual(updated);
    expect(st.s).toMatchObject({ editing: false, saving: false, error: null, notice: null });
    env.done();
  });
  it('failed refetch after a successful PATCH: reported as saved-but-not-refreshed, saving resets, no error', async () => {
    const env = await setup(patient);
    const st = makeStore(patient); st.dispatch({ type: 'edit', patient }); st.dispatch({ type: 'change', field: 'bloodGroup', value: 'O+' });
    const update = jest.fn().mockImplementation(async () => { env.failNext(); });
    await flow(st, patient, { update, refresh: () => refreshPatient(env.client, 'p1') });
    expect(update).toHaveBeenCalledTimes(1);
    expect(st.s).toMatchObject({ editing: false, saving: false, error: null, notice: REFRESH_FAILED_MESSAGE });
    expect(env.client.getQueryData(key)).toEqual(patient);          // stale value still cached
    env.done();
  });
  it('why throwOnError matters: plain invalidateQueries swallows the failed refetch, refreshPatient does not', async () => {
    const env = await setup(patient);
    env.failNext();
    await expect(env.client.invalidateQueries({ queryKey: key })).resolves.toBeUndefined();
    await expect(refreshPatient(env.client, 'p1')).rejects.toThrow('refetch failed');
    env.done();
  });
});

describe('unchanged submission', () => {
  it('sends nothing, does not refresh, closes the form and says so explicitly', async () => {
    const st = makeStore(patient); const update = jest.fn(); const refresh = jest.fn();
    st.dispatch({ type: 'edit', patient });
    await flow(st, patient, { update, refresh });
    expect(update).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(st.s).toMatchObject({ editing: false, saving: false, error: null, notice: NO_CHANGES_MESSAGE });
  });
  it('the notice is rendered as a status message', () => {
    const m = html(<ClinicalProfile patient={patient} role="dentist" initialState={{ notice: NO_CHANGES_MESSAGE }} />, newClient());
    expect(m).toContain('role="status"');
    expect(m).toContain(NO_CHANGES_MESSAGE);
  });
});

describe('reopening Edit starts clean', () => {
  it('a previous error and a previous refresh-failed notice do not persist into the next session', async () => {
    const st = makeStore(patient);
    st.dispatch({ type: 'edit', patient }); st.dispatch({ type: 'change', field: 'allergies', value: 'x' });
    await flow(st, patient, { update: jest.fn().mockRejectedValue(httpError(500)), refresh: jest.fn() });
    expect(st.s.error).toBeTruthy();
    st.dispatch({ type: 'cancel' });
    st.dispatch({ type: 'edit', patient });
    expect(st.s).toMatchObject({ editing: true, error: null, notice: null, form: clinicalFormFrom(patient) });

    st.dispatch({ type: 'change', field: 'bloodGroup', value: 'O+' });
    await flow(st, patient, { update: jest.fn().mockResolvedValue({}), refresh: jest.fn().mockRejectedValue(new Error('x')) });
    expect(st.s.notice).toBe(REFRESH_FAILED_MESSAGE);
    st.dispatch({ type: 'edit', patient });
    expect(st.s.notice).toBeNull();
  });
  it('Cancel clears a shown error', () => {
    const st = makeStore(patient, { editing: true, error: 'old' });
    st.dispatch({ type: 'cancel' });
    expect(st.s.error).toBeNull();
  });
});
