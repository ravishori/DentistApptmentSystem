/** O-8 D2: documents:write / clinicaldocs:write role matrix and route metadata. Pure unit test (no database). */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('./s3.service', () => ({ S3Service: class {} }), { virtual: true });
jest.mock('./ai-tagging.service', () => ({ AiTaggingService: class {} }), { virtual: true });

import 'reflect-metadata';
import { roleHasPermission } from '../../common/guards/permissions.guard';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { DocumentsController } from './documents.controller';

describe('role matrix', () => {
  it.each([
    ['dentist', true, true], ['receptionist', true, true],
    ['clinic_admin', true, false], ['super_admin', true, false],   // administrators: ordinary documents yes, clinical upload no (clinical permissions are not an admin bypass)
    ['assistant', false, false], ['mystery', false, false], [undefined, false, false],
  ])('%s: documents:write=%s clinicaldocs:write=%s', (role, doc, clin) => {
    expect(roleHasPermission(role as any, 'documents:write')).toBe(doc);
    expect(roleHasPermission(role as any, 'clinicaldocs:write')).toBe(clin);
  });
  it('upload capability never implies reading clinical documents', () => {
    expect(roleHasPermission('receptionist', 'treatments:read')).toBe(false);
    expect(roleHasPermission('clinic_admin', 'treatments:read')).toBe(false);
    expect(roleHasPermission('dentist', 'treatments:read')).toBe(true);
  });
});

describe('route metadata', () => {
  const perms = (k: string) => Reflect.getMetadata(PERMISSIONS_KEY, (DocumentsController.prototype as any)[k]);
  it('upload, update and delete need documents:write (not patients:write)', () => {
    for (const k of ['upload', 'update', 'remove']) {
      const p = perms(k); expect(p).toBeDefined();
      expect(p).toContain('documents:write'); expect(p).not.toContain('patients:write');
    }
    expect(Object.getOwnPropertyNames(DocumentsController.prototype).filter((k) => (perms(k) ?? []).includes('patients:write'))).toEqual([]);
  });
});
