import { normalizePhone } from '@/lib/phone';
import { buildPatientPayload } from '@/lib/payloads';

const ok = (s: string) => { const r = normalizePhone(s); return r.ok ? r.value : `ERR:${r.message}`; };

describe('normalizePhone', () => {
  it.each([
    ['98765 43210', '+919876543210'], ['09876543210', '+919876543210'], ['919876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'], ['(+91) 98765 43210', '+919876543210'], ['0091 98765 43210', '+919876543210'],
    ['+1 (415) 555-2671', '+14155552671'], ['+44 20 7946 0958', '+442079460958'], ['  98765.43210 ', '+919876543210'],
  ])('%j → %s', (input, out) => expect(ok(input)).toBe(out));

  it.each([['', /Enter a phone/], ['12345', /10-digit/], ['5876543210', /10-digit/], ['98765 4321', /10-digit/], ['abc', /digits only/],
    ['98765 43210 ext 5', /digits only/], ['+91 12345 67890', /Indian mobile/], ['+0123456789', /valid/], ['+12345', /valid/]])(
    'refuses %j', (input, msg) => expect(ok(input)).toMatch(msg));

  it.each(['98+76543210', '++919876543210', '+91+9876543210', '9876543210+', '+', '+ '])('refuses malformed plus %j', (input) => expect(ok(input)).toMatch(/single \+|valid|10-digit|Enter/));
  it('E.164 length: 15 digits accepted, 16 and 7 refused', () => {
    expect(ok('+123456789012345')).toBe('+123456789012345');
    expect(ok('+1234567890123456')).toMatch(/valid/); expect(ok('+1234567')).toMatch(/valid/);
  });
  it('a country-code number without + is never read as Indian; with its own code it stays foreign', () => {
    expect(ok('44 20 7946 0958')).toMatch(/10-digit/); expect(ok('+44 20 7946 0958')).toBe('+442079460958'); expect(ok('0044 20 7946 0958')).toBe('+442079460958');
  });
  it('extensions and other characters are refused, not silently dropped', () => {
    for (const x of ['+91 98765 43210 x5', '98765 43210 ext 5', '98765 43210;', '98765 43210#2', '٩٨٧٦٥٤٣٢١٠']) expect(ok(x)).toMatch(/digits only/);
  });
  it('is idempotent on its own output', () => { const v = ok('98765 43210'); expect(ok(v)).toBe(v); });
});

describe('buildPatientPayload phone', () => {
  const f = (phone: string) => buildPatientPayload({ fullName: 'A', phone, gender: 'MALE' }).phone;
  it('sends E.164 when the entry can be normalised', () => { expect(f('98765 43210')).toBe('+919876543210'); expect(f('+44 20 7946 0958')).toBe('+442079460958'); });
  it('falls back to stripped text (API decides) when it cannot', () => expect(f('12 345')).toBe('12345'));
});
