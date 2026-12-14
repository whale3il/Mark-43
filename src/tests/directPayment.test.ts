import test from 'node:test';
import assert from 'node:assert/strict';
import { MessagesService } from '../services/messagesService';

function mockFetch(handler: (path: string, init: any) => { ok?: boolean; status?: number; body: any }) {
  const calls: { path: string; method: string; body: any }[] = [];
  (globalThis as any).fetch = async (url: string, init: any = {}) => {
    const path = new URL(url).pathname;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ path, method: init.method ?? 'GET', body });
    const r = handler(path, init);
    return { ok: r.ok ?? true, status: r.status ?? 200, headers: { get: () => 'application/json' }, json: async () => r.body };
  };
  return calls;
}

test('prepare sends no PIN or authorization token and returns the backend-resolved review + intent', async () => {
  const calls = mockFetch(() => ({ body: { success: true, data: {
    intentId: 'i1', requestId: 'r1', status: 'PENDING',
    review: { amount: '10.00', currency: 'NGN', source: { purpose: 'CURRENT', label: 'Current account' }, destination: { purpose: 'SAVINGS', label: 'Savings account', masked: '•••• 4321' } },
    authorization: { verifyPath: '/api/banking/transactions/verify-pin', intent: { type: 'NGN_TRANSFER', requestId: 'r1', sourcePurpose: 'CURRENT', destinationAccountNumber: '2000000020', amount: '10.00' } },
  } } }));
  const res = await MessagesService.createPaymentIntent('c1', { requestId: 'r1', sourceAccount: 'CURRENT', destinationAccount: 'SAVINGS', amount: '10.00', currency: 'NGN', authorizationToken: 'SHOULD-NOT-BE-SENT' } as any, 'me');
  assert.equal(res.success, true);
  assert.equal(res.data!.authorization!.intent.destinationAccountNumber, '2000000020');
  assert.equal(res.data!.review!.destination.masked, '•••• 4321');
  assert.ok(!JSON.stringify(calls[0].body).includes('SHOULD-NOT-BE-SENT'));
  assert.ok(!('pin' in calls[0].body));
});

test('sync is a plain POST to the request-scoped route and surfaces pending/confirmed', async () => {
  const calls = mockFetch(() => ({ body: { success: true, data: { status: 'IN_PROGRESS', created: false, messageId: null } } }));
  const pending = await MessagesService.syncPayment('c1', 'r1');
  assert.equal(pending.data!.status, 'IN_PROGRESS'); assert.equal(pending.data!.messageId, null);
  assert.equal(calls[0].path, '/api/messages/conversations/c1/payment-intents/r1/sync');
  const done = mockFetch(() => ({ body: { success: true, data: { status: 'confirmed', created: true, messageId: 'm9' } } }));
  assert.equal((await MessagesService.syncPayment('c1', 'r1', 'op9')).data!.status, 'CONFIRMED');
  assert.deepEqual(done[0].body, { operationId: 'op9' });
});
