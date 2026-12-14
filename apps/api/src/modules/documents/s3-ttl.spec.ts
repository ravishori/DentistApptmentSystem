/** O-8 D4: DOCUMENT_URL_TTL_SECONDS is clamped to 60..3600; anything else falls back to the 3600 s default. */
jest.mock('@aws-sdk/client-s3', () => ({ S3Client: class {}, PutObjectCommand: class {}, GetObjectCommand: class {}, DeleteObjectCommand: class {}, HeadObjectCommand: class {} }), { virtual: true });
jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: async () => 'x' }), { virtual: true });
import { defaultUrlTtl } from './s3.service';

describe('defaultUrlTtl', () => {
  const OLD = process.env.DOCUMENT_URL_TTL_SECONDS;
  afterEach(() => { if (OLD === undefined) delete process.env.DOCUMENT_URL_TTL_SECONDS; else process.env.DOCUMENT_URL_TTL_SECONDS = OLD; });
  it.each([
    [undefined, 3600], ['', 3600], ['abc', 3600], ['300', 300], ['60', 60], ['3600', 3600],
    ['59', 3600], ['3601', 3600], ['0', 3600], ['-5', 3600], ['300.5', 3600], ['1e3', 1000],
  ])('env=%p → %p', (v, want) => {
    if (v === undefined) delete process.env.DOCUMENT_URL_TTL_SECONDS; else process.env.DOCUMENT_URL_TTL_SECONDS = v as string;
    expect(defaultUrlTtl()).toBe(want);
  });
});
