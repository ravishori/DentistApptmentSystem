/**
 * Patient phone entry. WhatsApp reminders and messages require E.164 (`+` and 8-15 digits, the API's E164_PATTERN), but the
 * patient API accepts any string, so a number typed as "98765 43210" would be stored and later fail to send. The form
 * normalises what staff type; it never invents digits. Default country: India (+91).
 */
export const E164 = /^\+[1-9]\d{7,14}$/;

export type PhoneCheck = { ok: true; value: string } | { ok: false; message: string };

export function normalizePhone(input: string, defaultCountry = '91'): PhoneCheck {
  const raw = (input ?? '').trim();
  if (!raw) return { ok: false, message: 'Enter a phone number.' };
  if (/[^\d\s().+-]/.test(raw)) return { ok: false, message: 'Use digits only (spaces, dashes and brackets are fine).' };
  // A plus is valid only once, as the leading sign (optionally after a space or bracket): "98+765", "++91…", "…43210+" are typos.
  const pluses = (raw.match(/\+/g) ?? []).length;
  const hasPlus = pluses === 1 && /^[\s(]*\+/.test(raw);
  if (pluses > 0 && !hasPlus) return { ok: false, message: 'Use a single + at the very start, followed by the country code.' };
  const digits = raw.replace(/\D/g, '');
  let e164: string;
  if (hasPlus) e164 = `+${digits}`;
  else if (raw.startsWith('00')) e164 = `+${digits.slice(2)}`;
  else if (/^0?[6-9]\d{9}$/.test(digits)) e164 = `+${defaultCountry}${digits.slice(-10)}`;
  else if (digits.startsWith(defaultCountry) && /^[6-9]\d{9}$/.test(digits.slice(defaultCountry.length))) e164 = `+${digits}`;
  else return { ok: false, message: 'Enter a 10-digit mobile number, or a full number starting with + and the country code.' };
  if (!E164.test(e164)) return { ok: false, message: 'That does not look like a valid phone number.' };
  if (e164.startsWith('+91') && !/^\+91[6-9]\d{9}$/.test(e164)) return { ok: false, message: 'An Indian mobile number has 10 digits and starts with 6, 7, 8 or 9.' };
  return { ok: true, value: e164 };
}
