import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAuthUser } from '../services/authService';
import { ProfileService, profileToUserUpdates } from '../services/profileService';

test('normalizeAuthUser restores name, username and photo from the backend user', () => {
  const user = normalizeAuthUser({ id: 'u', email: 'a@b.c', username: 'ada_l', firstName: 'Ada', lastName: 'Lovelace', displayName: 'Ada Lovelace', profile: { avatarUrl: 'https://signed/x.png' } });
  assert.equal(user.name, 'Ada Lovelace'); assert.equal(user.avatarUrl, 'https://signed/x.png'); assert.equal(user.username, 'ada_l');
  const bare = normalizeAuthUser({ id: 'u', email: 'a@b.c', username: 'wv_1', firstName: null, lastName: null, profile: { avatarUrl: null } });
  assert.equal(bare.firstName, ''); assert.equal(bare.name, 'wv_1'); assert.equal(bare.avatarUrl, '');
});

test('saved profile maps onto currentUser fields', () => {
  assert.deepEqual(profileToUserUpdates({ id: 'u', email: 'e', username: 'ada_l', firstName: 'Ada', lastName: 'L', displayName: 'Ada L', avatarUrl: null, welcomeStatus: 'COMPLETE' }),
    { firstName: 'Ada', lastName: 'L', name: 'Ada L', username: 'ada_l', avatarUrl: '' });
});

test('ProfileService: PATCH body, username check, multipart avatar, surfaced 409', async () => {
  const calls: any[] = [];
  (globalThis as any).fetch = async (url: string, init: any = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname + u.search, method: init.method ?? 'GET', form: init.body instanceof FormData, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
    if (init.method === 'PATCH' && calls.length === 2) {
      return { ok: false, status: 409, headers: { get: () => 'application/json' }, json: async () => ({ success: false, error: 'This username is already taken.', code: 'USERNAME_TAKEN' }) };
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ success: true, data: { available: true } }) };
  };
  await ProfileService.checkUsername('ada l');
  const taken = await ProfileService.update({ username: 'taken' });
  await ProfileService.uploadAvatar(new Blob(['x'], { type: 'image/png' }));
  assert.equal(calls[0].path, '/api/profile/username-available?username=ada%20l');
  assert.deepEqual(calls[1].body, { username: 'taken' });
  assert.equal(taken.success, false); assert.equal(taken.error, 'This username is already taken.');
  assert.equal(calls[2].form, true); assert.equal(calls[2].method, 'POST');
});
