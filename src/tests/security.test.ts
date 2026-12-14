import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSecurityTasks, SecurityService } from '../services/securityService';

const pw = (hasPassword: boolean) => ({ hasPassword, canSetPassword: !hasPassword, canChangePassword: hasPassword, providers: [] });

test('tasks derive from saved state; password setup offered only without a password', () => {
  const google = buildSecurityTasks({ emailVerified: true, firstName: 'A', lastName: 'B', pinStatus: 'unset', password: pw(false) });
  assert.deepEqual(google.map((t) => [t.id, t.done, t.action]), [['email', true, null], ['name', true, 'profile'], ['pin', false, 'pin'], ['password', false, 'password']]);
  const done = buildSecurityTasks({ emailVerified: true, firstName: 'A', lastName: 'B', pinStatus: 'set', password: pw(true) });
  assert.ok(done.every((t) => t.done));
  const loading = buildSecurityTasks({ emailVerified: undefined, pinStatus: 'loading', password: null });
  assert.ok(loading.filter((t) => t.id !== 'name').every((t) => !t.known));
});

test('credentials go only to the backend routes and are not echoed or stored', async () => {
  const calls: any[] = [];
  (globalThis as any).localStorage = { setItem() { throw new Error('storage must not be used'); } };
  (globalThis as any).sessionStorage = (globalThis as any).localStorage;
  (globalThis as any).fetch = async (url: string, init: any) => {
    calls.push({ path: new URL(url).pathname, body: JSON.parse(init.body) });
    return { ok: false, status: 401, headers: { get: () => 'application/json' }, json: async () => ({ success: false, error: 'Your current password is incorrect.', code: 'INVALID_CURRENT_PASSWORD' }) };
  };
  const res = await SecurityService.changePassword('old-secret-1', 'new-secret-22');
  assert.equal(res.success, false);
  assert.equal(res.code, 'INVALID_CURRENT_PASSWORD');
  assert.ok(!JSON.stringify(res).includes('secret'));
  await SecurityService.changePin('1234', '4321');
  assert.deepEqual(calls.map((c) => c.path), ['/api/security/password/change', '/api/security/transaction-pin/change']);
});
