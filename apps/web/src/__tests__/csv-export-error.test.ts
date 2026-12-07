/** Report CSV export: an error response arrives as a Blob (responseType 'blob') and must still produce the real API error. */
jest.unmock('@/lib/api');
import { readBlobError } from '@/lib/api';
import { parseApiError } from '@/lib/api-error';

const err = (status: number, body: unknown, asBlob = true) => ({
  isAxiosError: true, message: `Request failed with status code ${status}`,
  response: { status, data: asBlob ? new Blob([typeof body === 'string' ? body : JSON.stringify(body)], { type: 'application/json' }) : body, headers: {} },
}) as any;

describe('readBlobError', () => {
  it('without the fix the blob hides the server message', () => {
    const e = err(403, { message: 'You do not have access to revenue analytics', error: { code: 'FORBIDDEN', message: 'You do not have access to revenue analytics' } });
    expect(parseApiError(e).message).not.toContain('revenue analytics');
  });
  it('a JSON error Blob is decoded and re-parsed: real status and message are available', async () => {
    const e = err(403, { statusCode: 403, message: 'You do not have access to revenue analytics', error: { code: 'FORBIDDEN', message: 'You do not have access to revenue analytics', requestId: 'req-1' } });
    await readBlobError(e);
    expect(e.response.data).toMatchObject({ statusCode: 403 });
    expect(e.apiError.status).toBe(403);
    expect(e.apiError.message).toContain('revenue analytics');
  });
  it('a non-JSON Blob leaves the error as it was (generic description)', async () => {
    const e = err(500, 'plain text failure');
    await readBlobError(e);
    expect(e.response.data).toBeInstanceOf(Blob);
    expect(e.apiError).toBeUndefined();
  });
  it('a non-Blob response and a missing response are untouched', async () => {
    const e = err(400, { message: 'x' }, false); await readBlobError(e); expect(e.response.data).toEqual({ message: 'x' });
    await expect(readBlobError(new Error('network'))).resolves.toBeUndefined();
  });
});
