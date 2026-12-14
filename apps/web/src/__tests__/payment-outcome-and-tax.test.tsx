/** Razorpay pending-response handling and the explicit GST selection (no silent 18 %). Pure helpers + static markup (web jest runs in node). */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { paymentOutcome, PENDING_PAYMENT_MESSAGE } from '@/lib/payment-outcome';
import { TAX_OPTIONS, taxPercentForSubmit, taxSelectionFromPackage } from '@/lib/invoice-tax';
import { InvoiceBuilder } from '@/components/billing/InvoiceBuilder';

describe('paymentOutcome: only a server-confirmed booking is "paid"', () => {
  it('unwrapped payload: success true -> paid', () => { expect(paymentOutcome({ success: true })).toBe('paid'); });
  it('API envelope: { success, data:{ success:true } } -> paid', () => { expect(paymentOutcome({ success: true, data: { success: true } })).toBe('paid'); });
  it('already-paid invoice still reports success -> paid', () => { expect(paymentOutcome({ success: true, alreadyPaid: true })).toBe('paid'); });
  it('authorised-but-not-captured -> pending, in both shapes (an HTTP 200 envelope with success:true around it must NOT read as paid)', () => {
    expect(paymentOutcome({ success: false, pending: true, status: 'authorized' })).toBe('pending');
    expect(paymentOutcome({ success: true, data: { success: false, pending: true, status: 'authorized' } })).toBe('pending');
  });
  it.each([null, undefined, 'ok', 1, [], {}, { success: false }, { success: 'true' }, { success: true, data: null }, { success: true, data: 'x' }, { pending: false }])('anything else -> failed (%p)', (b) => {
    expect(paymentOutcome(b)).toBe('failed');
  });
  it('the pending message tells the payer not to pay twice', () => { expect(PENDING_PAYMENT_MESSAGE).toMatch(/not been captured/i); expect(PENDING_PAYMENT_MESSAGE).toMatch(/not pay again/i); });
});

describe('explicit GST selection', () => {
  it('there is no default rate: an empty selection cannot be submitted', () => {
    expect(taxPercentForSubmit('')).toBeNull();
  });
  it('an explicit 0 % is valid and distinct from "nothing selected"', () => {
    expect(taxPercentForSubmit(0)).toBe(0);
    for (const t of TAX_OPTIONS) expect(taxPercentForSubmit(t)).toBe(t);
  });
  it.each([-1, 28.5, 100, NaN])('out-of-range or invalid selections cannot be submitted (%p)', (v) => { expect(taxPercentForSubmit(v as any)).toBeNull(); });
  it('a package pre-selects its own rate only when it has one (0 counts); otherwise the user must choose', () => {
    expect(taxSelectionFromPackage(12)).toBe(12);
    expect(taxSelectionFromPackage('5')).toBe(5);
    expect(taxSelectionFromPackage(0)).toBe(0);
    for (const v of [null, undefined, '', 'abc', -3, 99]) expect(taxSelectionFromPackage(v)).toBe('');
  });
  it('the invoice form opens with "Select GST rate" chosen and no 18 % pre-selected', () => {
    const html = renderToStaticMarkup(<InvoiceBuilder />);
    expect(html).toContain('Select GST rate');
    expect(html).not.toMatch(/<option[^>]*selected[^>]*>\s*18%/);
    const sel = html.slice(html.indexOf('<select'), html.indexOf('</select>', html.indexOf('<select')));
    expect(sel).toMatch(/<option value=""[^>]*>Select GST rate/);
    expect(sel).toContain('0% GST');
    expect(sel).toContain('18% GST');
  });
});
