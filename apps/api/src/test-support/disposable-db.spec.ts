import { assertTarget, describeTargetGuard } from './disposable-db';

describeTargetGuard();

describe('assertTarget: additional refusals and accepts (no database contacted)', () => {
  it.each([
    ['http://127.0.0.1:55432/x_disposable', /not a postgres URL/],
    ['postgresql://u@127.0.0.1:55433/x_disposable', /port is not 55432/],
    ['postgresql://u@10.0.0.5:55432/x_disposable', /host is not local/],
    ['postgresql://u@127.0.0.1:55432/production', /does not say it is disposable/],
    ['postgresql://u@127.0.0.1:55432/', /does not say it is disposable/],
    ['not a url', /not a URL/],
  ])('refuses %s', (u, why) => { expect(() => assertTarget(u)).toThrow(why); });
  it.each(['postgresql://u:p%40ss@127.0.0.1:55432/dentalease_disposable_it_20261206_130601_7d101f', 'postgres://u@localhost:55432/x_tmp_1', 'postgresql://u@[::1]:55432/e2e_run'])('accepts %s', (u) => {
    expect(() => assertTarget(u)).not.toThrow();
  });
});
