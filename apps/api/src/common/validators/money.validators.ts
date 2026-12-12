/**
 * Request validators for money and percentage fields (WP-BILL-1A).
 *
 *  - `StrictJsonValue`  keeps the value exactly as the client sent it. The production ValidationPipe runs with `enableImplicitConversion`,
 *    which would otherwise turn `[5]`, `true`, `""` or `"12.50"` into the numbers 5, 1, 0 and 12.5 BEFORE validation. Money fields must
 *    be real JSON numbers.
 *  - `MaxTwoDecimals`   replaces class-validator's `@IsNumber({ maxDecimalPlaces })`, whose implementation throws a TypeError for exponent
 *    form numbers (1e-7, 5e-324) and so produced an unexpected HTTP 500. This validator never throws and checks the exact value.
 * Combine with `@IsNumber()` (finite, number type) and `@Min` / `@Max`.
 */
import { registerDecorator, ValidationOptions } from 'class-validator';
import { Transform } from 'class-transformer';
import { hasAtMostTwoDecimals } from '../money';

export const StrictJsonValue = (): PropertyDecorator => Transform(({ obj, key }) => (obj as Record<string, unknown> | null | undefined)?.[key], { toClassOnly: true });

export function MaxTwoDecimals(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'maxTwoDecimals',
      target: target.constructor,
      propertyName: propertyName as string,
      options: { message: ({ property }) => `${property} must be a number with at most 2 decimal places`, ...options },
      validator: { validate: (value: unknown) => hasAtMostTwoDecimals(value) },
    });
  };
}
