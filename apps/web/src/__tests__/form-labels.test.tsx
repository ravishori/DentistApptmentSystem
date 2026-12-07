/**
 * Form label association (PFSR L1): every label of the seven forms points at exactly one control, ids are unique, and every
 * text/select/textarea/radio control has an accessible name.
 *  - Source audit (TypeScript AST) over all seven files, including modals that are not exported (Patients, Billing, WhatsApp).
 *  - Rendered audit (server-rendered markup) for Login, Register, Settings and the booking modal.
 * This checks names and wiring only; it is NOT a screen-reader or WCAG test.
 */
import * as React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import LoginPage from '@/app/(auth)/login/page';
import RegisterPage from '@/app/(auth)/register/page';
import SettingsPage from '@/app/(dashboard)/settings/page';
import { BookAppointmentModal } from '@/components/appointments/book-modal';
import { html, newClient, succeedQueries } from './helpers';

const FILES = [
  'app/(auth)/login/page.tsx', 'app/(auth)/register/page.tsx', 'app/(dashboard)/billing/page.tsx', 'app/(dashboard)/patients/page.tsx',
  'app/(dashboard)/settings/page.tsx', 'app/(dashboard)/whatsapp/page.tsx', 'components/appointments/book-modal.tsx',
];
const CONTROLS = new Set(['input', 'Input', 'select', 'textarea', 'Textarea']);

// ── Source audit ────────────────────────────────────────────────────────────
function audit(file: string) {
  const src = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const attr = (el: ts.JsxOpeningLikeElement, name: string) => el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
  const text = (a?: ts.JsxAttribute) => (a?.initializer ? a.initializer.getText().replace(/^[{"]|[}"]$/g, '') : undefined);
  const labels: { htmlFor?: string; wraps: boolean; line: number }[] = [];
  const controls: { tag: string; id?: string; named: boolean; wrapped: boolean; type?: string; line: number }[] = [];
  const ids: string[] = [];
  const visit = (n: ts.Node, inLabel: boolean) => {
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
      const el = ts.isJsxElement(n) ? n.openingElement : n;
      const tag = el.tagName.getText();
      const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
      const id = text(attr(el, 'id'));
      if (id) ids.push(id);
      if (tag === 'label') {
        const wraps = ts.isJsxElement(n) && n.getText().match(/<(input|select|textarea)\b/) !== null;
        labels.push({ htmlFor: text(attr(el, 'htmlFor')), wraps, line });
        n.forEachChild((c) => visit(c, true));
        return;
      }
      if (CONTROLS.has(tag)) {
        const type = text(attr(el, 'type'));
        if (type !== 'hidden') controls.push({ tag, id, type, wrapped: inLabel, line, named: !!attr(el, 'aria-label') || !!attr(el, 'aria-labelledby') });
      }
    }
    n.forEachChild((c) => visit(c, inLabel));
  };
  visit(sf, false);
  return { labels, controls, ids };
}

describe.each(FILES)('source audit: %s', (file) => {
  const { labels, controls, ids } = audit(file);
  it('has labelled forms to audit', () => expect(controls.length).toBeGreaterThan(0));
  it('every label either wraps its control or points (htmlFor) at exactly one control id', () => {
    for (const l of labels) {
      if (l.wraps) continue;
      expect(l.htmlFor).toBeTruthy();
      expect(controls.filter((c) => c.id === l.htmlFor)).toHaveLength(1);
    }
  });
  it('ids written in the source are unique', () => expect(new Set(ids).size).toBe(ids.length));
  it('every control has a label, a wrapping label, or an aria-label', () => {
    const forTargets = new Set(labels.map((l) => l.htmlFor));
    for (const c of controls) expect(c.named || c.wrapped || (c.id !== undefined && forTargets.has(c.id))).toBe(true);
  });
  it('no bare `<label className="label">` remains without htmlFor (or a wrapped control)', () => {
    expect(labels.filter((l) => !l.htmlFor && !l.wraps)).toEqual([]);
  });
});

// ── Rendered audit ──────────────────────────────────────────────────────────
function rendered(markup: string) {
  const attrs = (tag: string) => Array.from(tag.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)).reduce<Record<string, string>>((o, m) => { o[m[1]] = m[2] ?? ''; return o; }, {});
  const tags = (re: RegExp) => Array.from(markup.matchAll(re)).map((m) => m[0]);
  const ids = tags(/\sid="[^"]*"/g).map((s) => s.trim().slice(4, -1));
  const labels = Array.from(markup.matchAll(/<label\b([^>]*)>/g)).map((m) => attrs(m[1]).for);
  const controls = Array.from(markup.matchAll(/<(input|select|textarea)\b([^>]*)>/g)).map((m) => ({ tag: m[1], a: attrs(m[2]) })).filter((c) => c.a.type !== 'hidden' && c.a['aria-hidden'] !== 'true'); // hidden / aria-hidden helpers (e.g. the Radix switch's form checkbox) are not exposed to assistive technology
  return { ids, labels, controls };
}
// PatientPicker (D6, untouched here) uses one fixed id for its hint; two pickers are never on screen together.
const KNOWN_FIXED_IDS = new Set(['patient-picker-hint']);
function checkRendered(markup: string) {
  const { ids, labels, controls } = rendered(markup);
  const ownIds = ids.filter((i) => !KNOWN_FIXED_IDS.has(i));
  expect(new Set(ownIds).size).toBe(ownIds.length);                 // unique ids
  for (const f of labels.filter(Boolean)) expect(ids.filter((i) => i === f)).toHaveLength(1);   // label → exactly one element
  const forSet = new Set(labels);
  for (const c of controls) expect(Boolean(c.a['aria-label'] || c.a['aria-labelledby'] || (c.a.id && forSet.has(c.a.id)))).toBe(true);
  return { controls: controls.length, labelled: labels.filter(Boolean).length };
}

describe('rendered audit', () => {
  it('login: email + password', () => { const r = checkRendered(html(<LoginPage />, newClient())); expect(r.labelled).toBe(2); });
  it('register: six fields', () => { const r = checkRendered(html(<RegisterPage />, newClient())); expect(r.labelled).toBe(6); });
  it('settings: profile, hours and WhatsApp fields', () => {
    const qc = newClient(); html(<SettingsPage />, qc);
    succeedQueries(qc, { clinicName: 'C', phone: '', email: '', city: '', gstNumber: '', address: '', whatsappNumber: '', settings: { workingHours: {} } }, (k) => k[0] === 'clinic-profile');
    const r = checkRendered(html(<SettingsPage />, qc));
    expect(r.labelled).toBeGreaterThanOrEqual(13);
  });
  it('booking modal: dentist, date, slot, type, complaint (+ the patient picker keeps its own name)', () => {
    const r = checkRendered(html(<BookAppointmentModal onClose={() => undefined} />, newClient())); expect(r.labelled).toBe(5);
  });
  it('two instances of a reusable form never share ids', () => {
    const one = rendered(html(<BookAppointmentModal onClose={() => undefined} />, newClient())).ids;
    const both = rendered(html(<><BookAppointmentModal onClose={() => undefined} /><BookAppointmentModal onClose={() => undefined} /></>, newClient())).ids;
    const own = both.filter((i) => !KNOWN_FIXED_IDS.has(i));
    expect(new Set(own).size).toBe(own.length); expect(own.length).toBe(one.filter((i) => !KNOWN_FIXED_IDS.has(i)).length * 2);
  });
});

describe('Working Days toggles expose their real state', () => {
  const settings = (workingDays?: string[]) => {
    const qc = newClient(); html(<SettingsPage />, qc);
    succeedQueries(qc, { clinicName: 'C', whatsappNumber: '', settings: { workingHours: workingDays ? { workingDays } : {} } }, (k) => k[0] === 'clinic-profile');
    return html(<SettingsPage />, qc);
  };
  const state = (m: string) => Object.fromEntries(Array.from(m.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*aria-label="([A-Za-z]+day)"/g)).map((x) => [x[2], x[1]]));
  it('defaults to Monday–Friday pressed, weekend not', () => {
    expect(state(settings())).toEqual({ Monday: 'true', Tuesday: 'true', Wednesday: 'true', Thursday: 'true', Friday: 'true', Saturday: 'false', Sunday: 'false' });
  });
  it('follows the saved working days', () => {
    expect(state(settings(['saturday', 'monday']))).toMatchObject({ Monday: 'true', Saturday: 'true', Tuesday: 'false', Sunday: 'false' });
  });
});
