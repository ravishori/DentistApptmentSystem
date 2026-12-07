/** Billing reports service against a stubbed Prisma (NOT a database): clinic scoping, totals, aging buckets, CSV shape. */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
import { ReportsService, csvCell } from './reports.service';
import { ReportFormat } from './dto/report.dto';

const prisma = { payment: { findMany: jest.fn() }, invoice: { findMany: jest.fn() } };
const svc = new ReportsService(prisma as never);
beforeEach(() => jest.clearAllMocks());

it('daily revenue is scoped to the token clinic, groups by day and totals', async () => {
  prisma.payment.findMany.mockResolvedValueOnce([{ id: 'flagged-1' }]);   // 1st call: ids of the clinic's reconciliation-flagged payments
  prisma.payment.findMany.mockResolvedValueOnce([
    { amount: '1000.50', invoiceId: 'i1', paidAt: new Date('2026-12-01T10:00:00Z') },
    { amount: '499.50', invoiceId: 'i1', paidAt: new Date('2026-12-01T12:00:00Z') },
    { amount: '200', invoiceId: 'i2', paidAt: new Date('2026-12-02T09:00:00Z') },
  ]);
  const r: any = await svc.getDailyRevenue('clinic-A', '2026-12-01', '2026-12-05');
  expect(prisma.payment.findMany.mock.calls[0][0].where).toMatchObject({ clinicId: 'clinic-A' });
  expect(prisma.payment.findMany.mock.calls[1][0].where).toMatchObject({ clinicId: 'clinic-A', status: 'success', id: { notIn: ['flagged-1'] } });
  expect(r.rows).toEqual([{ date: '2026-12-01', revenue: 1500, invoices: 1 }, { date: '2026-12-02', revenue: 200, invoices: 1 }]);
  expect(r.total).toBe(1700);
});

it('outstanding is clinic-scoped and buckets by days overdue; summary buckets add up to the total', async () => {
  const day = 86_400_000; const ago = (n: number) => new Date(Date.now() - n * day);
  const inv = (id: string, n: number, bal: number) => ({ id, invoiceNumber: id, dueDate: ago(n), totalAmount: bal, paidAmount: 0, balanceAmount: bal, patient: { id: 'p', fullName: 'P', phone: null } });
  prisma.invoice.findMany.mockResolvedValue([inv('a', 5, 100), inv('b', 40, 200), inv('c', 70, 300), inv('d', 120, 400)]);
  const r: any = await svc.getOutstandingDues('clinic-A');
  expect(prisma.invoice.findMany.mock.calls[0][0].where.clinicId).toBe('clinic-A');
  expect(r.rows.map((x: any) => x.agingBucket)).toEqual(['0-30', '31-60', '61-90', '90+']);
  const s = r.summary; expect(s.bucket_0_30 + s.bucket_31_60 + s.bucket_61_90 + s.bucket_90p).toBe(s.total);
});

it('GST is clinic-scoped and sums per month', async () => {
  prisma.invoice.findMany.mockResolvedValue([
    { invoiceDate: new Date('2026-12-01'), totalAmount: 118, taxAmount: 18, cgst: 9, sgst: 9, igst: 0 },
    { invoiceDate: new Date('2026-12-02'), totalAmount: 236, taxAmount: 36, cgst: 18, sgst: 18, igst: 0 },
  ]);
  const r: any = await svc.getGstReport('clinic-A', '2026-12-01', '2026-12-31');
  expect(prisma.invoice.findMany.mock.calls[0][0].where.clinicId).toBe('clinic-A');
  expect(r.rows).toEqual([{ month: '2026-12', taxableBase: 300, cgst: 27, sgst: 27, igst: 0, totalTax: 54, totalRevenue: 354 }]);
});

describe('CSV', () => {
  const csv = async (name: string) => {
    prisma.invoice.findMany.mockResolvedValue([{ id: 'i', invoiceNumber: 'INV-1', dueDate: null, totalAmount: 1, paidAmount: 0, balanceAmount: 1, patient: { id: 'p', fullName: name, phone: null } }]);
    return (await svc.getOutstandingDues('clinic-A', ReportFormat.CSV)) as string;
  };
  it('quotes commas and quotes', async () => expect(await csv('Rao, "Asha"')).toContain('"Rao, ""Asha"""'));
  it.each([['=1+1'], ['+1'], ['-1+2'], ['@SUM(A1)'], [' =1+1'], ['\t=1+1'], [' =1+1'], ['​@x'], ['\n=1+1']])('neutralises formula prefix %j', (name) => {
    expect(csvCell(name).replace(/^"/, '').startsWith("'")).toBe(true);
  });
  it('a formula-looking patient name is written as text in the exported row', async () => {
    expect((await csv('=1+1')).split('\n')[1]).toMatch(/^INV-1,'=1\+1,/);
  });
  it('quotes embedded newline, CR and comma; doubles quotes', async () => {
    expect(csvCell('a\nb')).toBe('"a\nb"'); expect(csvCell('a\r\nb')).toBe('"a\r\nb"');
    expect(csvCell('a,b')).toBe('"a,b"'); expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect((await csv('Line1\nLine2')).split('\n')).toHaveLength(3); // header + two physical lines of ONE quoted record
  });
  it('a formula with a quote and newline is both neutralised and quoted', () => expect(csvCell('=A"\nB')).toBe('"\'=A""\nB"'));
  it('leaves ordinary text, Unicode, dates and numbers (including negatives) unchanged', () => {
    for (const ok of ['Asha Rao', 'आशा राव', 'José Núñez 😀', '2026-12-01', 'INV-1', 'a-b', 'x=y', '90+']) expect(csvCell(ok)).toBe(ok);
    expect(csvCell(-250.5)).toBe('-250.5'); expect(csvCell(0)).toBe('0'); expect(csvCell(null)).toBe(''); expect(csvCell(undefined)).toBe('');
  });
});
