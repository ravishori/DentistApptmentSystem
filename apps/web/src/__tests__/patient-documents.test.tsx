/**
 * Patient documents (PFSR C5, web): upload pre-checks mirror the API, a failed load is an error (not "No documents yet"),
 * and Upload/Edit/Delete are offered only to holders of patients:write. Server-rendered; no browser, no network.
 */
import * as React from 'react';
import DocumentsPage from '@/app/(dashboard)/patients/[id]/documents/page';
import { DocumentCard } from '@/components/documents/DocumentCard';
import { GalleryNotice } from '@/components/documents/gallery-notice';
import { validateUpload } from '@/lib/document-upload';
import { html, newClient, unavailable503, networkDown } from './helpers';

let mockRole = 'clinic_admin';
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', fullName: 'T', role: mockRole }, tenant: { name: 'C' }, isLoading: false }) }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'p1' }), usePathname: () => '/', useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useSearchParams: () => new URLSearchParams() }));
afterEach(() => { mockRole = 'clinic_admin'; });

const MB = 1_048_576;
const f = (name: string, size: number, type: string) => ({ name, size, type });

describe('validateUpload (mirrors documents.service.ts)', () => {
  it.each([
    ['jpeg', f('a.jpg', 1000, 'image/jpeg')], ['png', f('a.png', 1000, 'image/png')], ['webp', f('a.webp', 1, 'image/webp')],
    ['tiff', f('a.tiff', 1, 'image/tiff')], ['pdf', f('a.pdf', 1000, 'application/pdf')], ['dicom', f('a.dcm', 1000, 'application/dicom')],
    ['doc', f('a.doc', 1, 'application/msword')],
    ['docx', f('a.docx', 1, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')],
  ])('accepts %s', (_n, file) => expect(validateUpload(file).ok).toBe(true));

  it('accepts exactly 50 MB and refuses anything over, saying the size', () => {
    expect(validateUpload(f('a.pdf', 50 * MB, 'application/pdf')).ok).toBe(true);
    const r = validateUpload(f('a.pdf', 50 * MB + 1, 'application/pdf'));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/under 50 MB/);
  });
  it('refuses an empty file', () => expect(validateUpload(f('a.pdf', 0, 'application/pdf')).message).toMatch(/empty/));
  it.each([['script', f('x.exe', 10, 'application/x-msdownload')], ['html', f('x.html', 10, 'text/html')], ['svg', f('x.svg', 10, 'image/svg+xml')], ['no type', f('x.bin', 10, '')]])(
    'refuses %s as unsupported', (_n, file) => expect(validateUpload(file).message).toMatch(/not supported/));
  it('explains a .dcm that the browser reports without a usable type, instead of failing after the upload', () => {
    const r = validateUpload(f('scan.DCM', 10, ''));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/DICOM/);
  });
});

describe('GalleryNotice: failure is never an empty result', () => {
  const base = { loading: false, count: 0, isSearching: false, canUpload: true, onRetry: () => undefined, onClearFilters: () => undefined };
  const render = (p: Partial<React.ComponentProps<typeof GalleryNotice>>) => html(<GalleryNotice {...base} {...p} />, newClient());

  it('a 503 shows the error with its support reference and a retry — and NOT "No documents yet"', () => {
    const m = render({ error: unavailable503() });
    expect(m).toContain('role="alert"');
    expect(m).toContain('Could not load documents');
    expect(m).toContain('req-ref-12345');
    expect(m).toContain('Try again');
    expect(m).not.toContain('No documents yet');
  });
  it('a network failure also shows the error, not the empty state', () => {
    const m = render({ error: networkDown() });
    expect(m).toContain('Could not load documents');
    expect(m).not.toContain('No documents yet');
  });
  it('an error while documents are already shown still surfaces (compact)', () => {
    expect(render({ error: networkDown(), count: 3 })).toContain('Could not load documents');
  });
  it('a genuinely empty, successful result says so and points an uploader to Upload', () => {
    const m = render({});
    expect(m).toContain('No documents yet');
    expect(m).toContain('Use Upload');
  });
  it('a read-only role gets the empty state without an Upload instruction', () => {
    const m = render({ canUpload: false });
    expect(m).toContain('No documents yet');
    expect(m).not.toContain('Use Upload');
  });
  it('an empty search offers to clear the filters', () => {
    const m = render({ isSearching: true });
    expect(m).toContain('No documents match your search');
    expect(m).toContain('Clear filters');
  });
  it('shows nothing while loading, and nothing when documents are listed', () => {
    expect(render({ loading: true })).toBe('');
    expect(render({ count: 2 })).toBe('');
  });
});

describe('write controls follow documents:write', () => {
  const doc = { id: 'd1', patientId: 'p1', type: 'xray', fileName: 'opg.pdf', s3Key: 'k', url: 'https://x/y', mimeType: 'application/pdf', tags: [], aiTags: { auto: [], suggested: [], confidence: 0 }, createdAt: '2026-12-01T00:00:00.000Z' } as never;
  const noop = () => undefined;

  it('card: Edit and Delete are labelled per file for writers', () => {
    const m = html(<DocumentCard doc={doc} onDeleted={noop} onUpdated={noop} canWrite />, newClient());
    expect(m).toContain('aria-label="Edit opg.pdf"');
    expect(m).toContain('aria-label="Delete opg.pdf"');
  });
  it('card: read-only keeps Download but offers neither Edit nor Delete', () => {
    const m = html(<DocumentCard doc={doc} onDeleted={noop} onUpdated={noop} canWrite={false} />, newClient());
    expect(m).toContain('Download');
    expect(m).not.toContain('Edit opg.pdf');
    expect(m).not.toContain('Delete opg.pdf');
  });

  const page = (role: string) => { mockRole = role; return html(<DocumentsPage />, newClient()); };
  it.each(['clinic_admin', 'super_admin', 'receptionist', 'dentist'])('%s (documents:write) sees Upload and no view-only note', (role) => {
    const m = page(role);
    expect(m).toContain('aria-expanded="false"');
    expect(m).toContain('Upload');
    expect(m).not.toContain('View only');
  });
  it.each(['assistant'])('%s (no documents:write) gets no Upload button and a view-only note', (role) => {
    const m = page(role);
    expect(m).not.toContain('aria-expanded');
    expect(m).toContain('View only');
  });

  it('header: below sm the actions wrap with Upload full-width and first; from sm up they stay one row (class contract)', () => {
    const m = page('receptionist');
    expect(m).toContain('flex flex-col gap-3 sm:flex-row');
    expect(m).toContain('flex flex-wrap items-center gap-2 sm:flex-nowrap');
    expect(m).toMatch(/aria-expanded="false"[^>]*class="order-first sm:order-none w-full sm:w-auto/);
    // 44px minimum height below sm for Upload, released from sm up (class contract; real sizes are measured in the browser)
    expect(m).toMatch(/aria-expanded="false"[^>]*class="[^"]*min-h-\[44px\] sm:min-h-0/);
  });
  it('header: the two navigation links remain for read-only roles', () => {
    const m = page('dentist');
    expect(m).toContain('EHR Chart');
    expect(m).toContain('Prescriptions');
  });
});
