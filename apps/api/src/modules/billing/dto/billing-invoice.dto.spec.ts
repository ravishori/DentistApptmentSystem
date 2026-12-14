/** DTO contract for invoice creation (WP-BILL-1): line-item money fields and the non-empty items rule. No database. */
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateInvoiceDto } from './billing.dto';

const PATIENT = '11111111-1111-4111-8111-111111111111';
const item = (over: Record<string, unknown> = {}) => ({ description: 'Scaling', quantity: 1, unitPrice: 500, ...over });
async function errors(payload: Record<string, unknown>): Promise<string[]> {
  const dto = plainToInstance(CreateInvoiceDto, { patientId: PATIENT, items: [item()], taxPercent: 18, ...payload });
  const errs = await validate(dto as object, { whitelist: true });
  const flat = (e: any, prefix = ''): string[] => [`${prefix}${e.property}`, ...(e.children ?? []).flatMap((c: any) => flat(c, `${prefix}${e.property}.`))];
  return errs.flatMap((e) => flat(e)).filter((k) => !errs.some((e) => e.property === k && (e.children?.length ?? 0) > 0));
}

describe('CreateInvoiceDto (invoice line items)', () => {
  it('accepts an ordinary invoice', async () => { expect(await errors({})).toEqual([]); });

  it('accepts prices with one or two decimals, zero, and the maximum', async () => {
    for (const unitPrice of [0, 0.5, 99.99, 1500.5, 99_999_999.99]) expect(await errors({ items: [item({ unitPrice })] })).toEqual([]);
  });

  it.each([10.005, 0.001, 1.234])('rejects a unit price with more than two decimals (%p)', async (unitPrice) => {
    expect(await errors({ items: [item({ unitPrice })] })).toContain('items.0.unitPrice');
  });
  it.each([-0.01, -1, 100_000_000, NaN, Infinity, '12.50', null])('rejects an invalid unit price (%p)', async (unitPrice) => {
    expect(await errors({ items: [item({ unitPrice })] })).toContain('items.0.unitPrice');
  });
  it.each([0, -1, 1.5, 2_147_483_648, '2'])('rejects an invalid quantity (%p)', async (quantity) => {
    expect(await errors({ items: [item({ quantity })] })).toContain('items.0.quantity');
  });
  it.each([-1, 100.01, 12.345])('rejects an invalid line discount (%p)', async (discountPercent) => {
    expect(await errors({ items: [item({ discountPercent })] })).toContain('items.0.discountPercent');
  });
  it.each([-1, 100.5, 5.123])('rejects an invalid invoice discount (%p)', async (discountPercent) => {
    expect(await errors({ discountPercent })).toContain('discountPercent');
  });
  it.each([undefined, null])('rejects an omitted tax rate (%p): the rate is required', async (taxPercent) => {
    expect(await errors({ taxPercent })).toContain('taxPercent');
  });
  it.each([-1, 28.01, 18.005])('rejects an invalid tax rate (%p)', async (taxPercent) => {
    expect(await errors({ taxPercent })).toContain('taxPercent');
  });

  it('requires at least one line item', async () => {
    expect(await errors({ items: [] })).toContain('items');
  });
  it('requires an items array', async () => {
    expect(await errors({ items: undefined })).toContain('items');
    expect(await errors({ items: 'x' })).toContain('items');
  });
  it('still validates each line when several are given', async () => {
    const e = await errors({ items: [item(), item({ unitPrice: 1.001 }), item({ quantity: 0 })] });
    expect(e).toEqual(expect.arrayContaining(['items.1.unitPrice', 'items.2.quantity']));
    expect(e).not.toContain('items.0.unitPrice');
  });
});
