import test from 'node:test';
import assert from 'node:assert/strict';
import { NotificationService, formatNotificationTime, toBankNotification } from '../services/notificationService';

const item = (o: any = {}) => ({ id: 'n1', type: 'support_reply', title: 'New reply from Support', message: 'm', read: false, createdAt: '2026-12-01T10:00:00.000Z', sourceType: 'SUPPORT_MESSAGE', sourceId: 'm1', contextId: 'c1', ...o });

test('mapping keeps source linkage and falls back to system for unknown types', () => {
  const n = toBankNotification(item(), new Date('2026-12-01T10:30:00Z'));
  assert.equal(n.type, 'support_reply'); assert.equal(n.timestamp, '30m ago'); assert.equal(n.contextId, 'c1');
  assert.equal(toBankNotification(item({ type: 'weird' })).type, 'system');
  assert.equal(formatNotificationTime('2026-12-01T10:00:20Z', new Date('2026-12-01T10:00:30Z')), 'Just now');
});

test('service calls the backend contract (list, read, unread, read-all with asOf)', async () => {
  const calls: { path: string; method: string; body: any }[] = [];
  (globalThis as any).fetch = async (url: string, init: any = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname + u.search, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    const data = u.pathname === '/api/notifications' ? { items: [item()], unreadCount: 3, nextCursor: null } : {};
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ success: true, data }) };
  };
  const list = await NotificationService.list(10);
  assert.equal(list.data!.unreadCount, 3);                 // count comes from the backend, not from items.length
  assert.equal(list.data!.items.length, 1);
  await NotificationService.setRead('n1', true);
  await NotificationService.setRead('n1', false);
  await NotificationService.readAll('2026-12-01T10:00:00.000Z');
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [
    'GET /api/notifications?limit=10',
    'POST /api/notifications/n1/read',
    'POST /api/notifications/n1/unread',
    'POST /api/notifications/read-all',
  ]);
  assert.deepEqual(calls[3].body, { asOf: '2026-12-01T10:00:00.000Z' });
});
