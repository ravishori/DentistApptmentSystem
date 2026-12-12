/**
 * Password policy for invitation acceptance (E1): at least 12 characters, at most 72 UTF-8 bytes (bcrypt ignores everything after
 * byte 72, so a longer password would be silently truncated), not the user's e-mail address (or its local part), not a common
 * password, not a single repeated character. Returns the first violated rule, or null.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_BYTES = 72;

const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234', 'passw0rd1234', '123456789012', '1234567890123',
  'qwertyuiop12', 'qwertyuiopas', 'qwerty123456', 'qwertyuiop123', 'iloveyou1234', 'letmein12345', 'welcome12345', 'welcome1234',
  'administrator', 'admin1234567', 'admin12345678', 'changeme1234', 'changemenow', 'abcdefghijkl', 'abcd12345678', 'abc123456789',
  'monkey123456', 'dragon123456', 'football1234', 'baseball1234', 'sunshine1234', 'princess1234', 'trustno1trustno1', 'dentalease123',
  'dentalease1234', 'dentalease@123', 'dentist12345', 'clinic123456', 'doctor123456', 'receptionist', 'p@ssw0rd1234', 'password@123',
  'welcome@12345', 'india@123456', 'iloveyou12345', '111111111111', '000000000000', 'aaaaaaaaaaaa', 'qazwsxedcrfv', '1q2w3e4r5t6y',
]);

export function validatePassword(password: unknown, email?: string): string | null {
  if (typeof password !== 'string') return 'Password is required';
  if ([...password].length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) return `Password must be at most ${PASSWORD_MAX_BYTES} bytes`;
  const lower = password.toLowerCase();
  const mail = (email ?? '').toLowerCase();
  if (mail && (lower === mail || lower === mail.split('@')[0])) return 'Password must not be your email address';
  if (new Set(password).size === 1) return 'Password is too easy to guess';
  if (COMMON.has(lower)) return 'Password is too common';
  return null;
}
