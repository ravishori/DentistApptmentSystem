/**
 * The appointments page's query parameters must be ones the API's FilterAppointmentsDto accepts. Validated with the real
 * DTO under a STRICT pipe (forbidNonWhitelisted), so a misnamed parameter (the old week view sent dateFrom/dateTo, which
 * the production pipe silently drops, returning unfiltered rows) fails here.
 */
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { FilterAppointmentsDto } from './modules/appointments/dto/filter-appointments.dto';
import { dayListParams, weekParams } from '../../web/src/lib/appointment-filters';

const D = 'd1111111-1111-4111-8111-111111111111';
const strict = (params: object) => {
  const clean = JSON.parse(JSON.stringify(params)); // axios drops undefined
  const dto = plainToInstance(FilterAppointmentsDto, clean, { enableImplicitConversion: true });
  return validateSync(dto, { whitelist: true, forbidNonWhitelisted: true });
};

describe('web appointment filters ↔ FilterAppointmentsDto', () => {
  it('day list params (with and without dentist/status) are accepted', () => {
    expect(strict(dayListParams({ date: '2026-12-10', status: 'all', dentistId: 'all' }))).toHaveLength(0);
    expect(strict(dayListParams({ date: '2026-12-10', status: 'scheduled', dentistId: D }))).toHaveLength(0);
  });
  it('week params use startDate/endDate and are accepted', () => {
    expect(strict(weekParams({ startDate: '2026-12-07', endDate: '2026-12-13', dentistId: D }))).toHaveLength(0);
  });
  it('the OLD names (dateFrom/dateTo/search) are rejected by the strict pipe — proving the test would catch them', () => {
    const errs = strict({ dateFrom: '2026-12-07', dateTo: '2026-12-13', search: 'asha' });
    expect(errs.length).toBeGreaterThan(0);
  });
});
