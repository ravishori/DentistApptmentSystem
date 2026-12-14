/**
 * Client-side pre-check for patient document uploads. Mirrors the API's rules (documents.service.ts: 50 MB cap and the
 * MIME allow-list) so a bad file is explained before a slow upload, not after. The API remains the authority.
 */
export const MAX_UPLOAD_MB = 50;

export const ALLOWED_UPLOAD_MIME = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/tiff',
  'application/pdf',
  'application/dicom', 'image/dicom',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

export const ACCEPTED_EXTENSIONS = '.jpg,.jpeg,.png,.webp,.tiff,.pdf,.dcm,.doc,.docx';

export interface UploadCheck { ok: boolean; message?: string }

export function validateUpload(file: { name: string; size: number; type: string }): UploadCheck {
  if (file.size <= 0) return { ok: false, message: 'This file is empty. Choose a file that has content.' };
  if (file.size > MAX_UPLOAD_MB * 1_048_576) {
    return { ok: false, message: `File must be under ${MAX_UPLOAD_MB} MB (this one is ${(file.size / 1_048_576).toFixed(1)} MB).` };
  }
  if (!ALLOWED_UPLOAD_MIME.has(file.type)) {
    // Browsers usually report no type for .dcm; the server would refuse it, so say so instead of failing after upload.
    if (/\.dcm$/i.test(file.name)) {
      return { ok: false, message: 'DICOM (.dcm) files cannot be uploaded from the browser yet because the browser does not report a type the server accepts. Export the image as JPG, PNG or PDF.' };
    }
    return { ok: false, message: 'This file type is not supported. Use JPG, PNG, WebP, TIFF, PDF, DICOM, DOC or DOCX.' };
  }
  return { ok: true };
}
