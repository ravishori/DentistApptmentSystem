/**
 * Interaction-level tests for the appointment status workflow. EVIDENCE TYPE: handler-level, NOT DOM. The project has no jsdom
 * or testing-library (web jest runs in node), so (a) the page's shared async flow (`applyStatusChange` + `createSubmitGuard`)
 * is driven with fakes, and (b) the buttons returned by `StatusActions` are located in the React element tree and their
 * real `onClick` / `disabled` props are exercised. Nothing here clicks a rendered page; that needs a browser (Phase B).
 */
import React from 'react';
import { applyStatusChange, STATUS_QUERY_KEYS } from '@/lib/appointment-status-flow';
import { createSubmitGuard } from '@/lib/api-error';
import { StatusActions } from '@/components/appointments/status-actions';

const appt = (status: string, id = 'a1') => ({ id, status, patient: { fullName: 'Riya Sharma' } });
const deferred = () => { let resolve!: (v?: unknown) => void; let reject!: (e: unknown) => void; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };
const apiError = (status: number, message: string) => Object.assign(new Error(message), { response: { status, data: { message } } });

describe('applyStatusChange', () => {
  it('success: one request with the id and status, every status list is refreshed', async () => {
    const update = jest.fn().mockResolvedValue({}); const invalidate = jest.fn();
    await expect(applyStatusChange({ update, invalidate }, 'a1', 'confirmed')).resolves.toEqual({ ok: true });
    expect(update).toHaveBeenCalledTimes(1); expect(update).toHaveBeenCalledWith('a1', { status: 'confirmed' });
    expect(invalidate.mock.calls.map((c) => c[0]).sort()).toEqual([...STATUS_QUERY_KEYS].sort());
  });
  it('API refusal: ok=false with a readable message, and the appointment lists are re-read (not the dashboard stats)', async () => {
    const update = jest.fn().mockRejectedValue(apiError(400, "Cannot transition from 'completed' to 'confirmed'")); const invalidate = jest.fn();
    const r = await applyStatusChange({ update, invalidate }, 'a1', 'confirmed');
    expect(r.ok).toBe(false);
    expect((r as any).message).toMatch(/Cannot transition from 'completed' to 'confirmed'/);
    expect(invalidate.mock.calls.map((c) => c[0]).sort()).toEqual(['appointments', 'appointments-week']);
  });
  it('409 conflict (another user changed it first): readable message, lists re-read', async () => {
    const update = jest.fn().mockRejectedValue(apiError(409, 'The appointment status changed while this request was being processed; reload and try again')); const invalidate = jest.fn();
    const r: any = await applyStatusChange({ update, invalidate }, 'a1', 'completed');
    expect(r.ok).toBe(false); expect(r.message).toMatch(/status changed/); expect(invalidate).toHaveBeenCalledWith('appointments');
  });
  it('an error without a server message falls back to the supplied text', async () => {
    const update = jest.fn().mockRejectedValue(new Error('Network Error')); const r: any = await applyStatusChange({ update, invalidate: jest.fn() }, 'a1', 'no_show', 'Could not mark the appointment as a no-show');
    expect(r.ok).toBe(false); expect(typeof r.message).toBe('string'); expect(r.message.length).toBeGreaterThan(0);
  });
});

describe('in-flight and duplicate submission (the page composes guard + flow exactly like this)', () => {
  const makeUi = (update: jest.Mock) => {
    const guard = createSubmitGuard(); const invalidate = jest.fn(); let busy = false;
    const change = (id: string, status: string) => guard.run(async () => { busy = true; try { return await applyStatusChange({ update, invalidate }, id, status); } finally { busy = false; } });
    return { change, invalidate, get busy() { return busy; } };
  };
  it('three same-tick clicks send ONE request; busy while pending; a later click is accepted', async () => {
    const d = deferred(); const update = jest.fn().mockReturnValue(d.promise); const ui = makeUi(update);
    const p = [ui.change('a1', 'confirmed'), ui.change('a1', 'confirmed'), ui.change('a2', 'confirmed')];
    expect(update).toHaveBeenCalledTimes(1); expect(ui.busy).toBe(true);
    d.resolve({}); const out = await Promise.all(p);
    expect(out.filter((o) => o !== undefined)).toHaveLength(1); expect(ui.busy).toBe(false);
    update.mockResolvedValue({}); await ui.change('a2', 'confirmed'); expect(update).toHaveBeenCalledTimes(2);
  });
  it('after a refusal the guard is released (the user can retry) and busy is cleared', async () => {
    const update = jest.fn().mockRejectedValueOnce(apiError(400, 'refused')).mockResolvedValueOnce({}); const ui = makeUi(update);
    expect(((await ui.change('a1', 'completed')) as any).ok).toBe(false); expect(ui.busy).toBe(false);
    expect(((await ui.change('a1', 'completed')) as any).ok).toBe(true); expect(update).toHaveBeenCalledTimes(2);
  });
});

// Locate the rendered <Button>s in the element tree returned by the component (no DOM needed: StatusActions has no hooks).
const buttons = (el: any): any[] => {
  const out: any[] = []; const walk = (n: any) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk); if (n.props?.['data-step']) out.push(n); walk(n.props?.children); };
  walk(el); return out;
};
const stepOf = (b: any) => b.props['data-step'];
const render = (status: string, o: Record<string, unknown> = {}) => {
  const onStep = jest.fn(); const onAskNoShow = jest.fn();
  const tree = StatusActions({ appt: appt(status), canWrite: true, onStep, onAskNoShow, ...o } as any);
  return { onStep, onAskNoShow, btns: buttons(tree) };
};

describe('status buttons: real onClick / disabled props', () => {
  it.each([['confirmed', 'confirmed'], ['in_progress', 'in_progress']])('clicking %s sends that status for the appointment, once, and never opens the no-show dialog', (step, status) => {
    const { btns, onStep, onAskNoShow } = render('scheduled'); btns.find((b) => stepOf(b) === step).props.onClick();
    expect(onStep).toHaveBeenCalledTimes(1); expect(onStep).toHaveBeenCalledWith('a1', status); expect(onAskNoShow).not.toHaveBeenCalled();
  });
  it('No-show only ASKS for confirmation: nothing is sent until the dialog is submitted', () => {
    const { btns, onStep, onAskNoShow } = render('confirmed'); btns.find((b) => stepOf(b) === 'no_show').props.onClick();
    expect(onAskNoShow).toHaveBeenCalledTimes(1); expect(onAskNoShow).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' })); expect(onStep).not.toHaveBeenCalled();
  });
  it('Complete is offered only for in_progress; terminal statuses offer nothing', () => {
    expect(render('in_progress').btns.map(stepOf)).toEqual(['completed']);
    for (const t of ['completed', 'cancelled', 'no_show', 'rescheduled']) expect(render(t).btns).toHaveLength(0);
  });
  it('every button is disabled while a request is in flight, enabled otherwise', () => {
    expect(render('scheduled', { busy: true }).btns.every((b) => b.props.disabled === true)).toBe(true);
    expect(render('scheduled', { busy: false }).btns.every((b) => b.props.disabled === false)).toBe(true);
  });
  it('without appointments:write no buttons exist at all', () => { expect(render('scheduled', { canWrite: false }).btns).toHaveLength(0); });
  it('row (compact) and detail-panel (full) actions are the same steps with the same handlers', () => {
    const row = render('scheduled', { compact: true }); const panel = render('scheduled', { compact: false });
    expect(row.btns.map(stepOf)).toEqual(panel.btns.map(stepOf));
    row.btns[0].props.onClick(); panel.btns[0].props.onClick();
    expect(row.onStep.mock.calls).toEqual(panel.onStep.mock.calls);
  });
});
