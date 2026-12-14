import test from 'node:test';
import assert from 'node:assert/strict';
import { CardsService, toPaymentCard } from '../services/cardsService';

test('cards: backend payload mapped; secrets default to empty; failures are not replaced by mock cards', async () => {
  const caps = { provider: null, actions: { freeze: { available: false, dependency: 'CARD_ISSUING_PROVIDER', reason: 'x' } } };
  (globalThis as any).fetch = async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ success: true, data: { cards: [{ id: 'c1', nameOnCard: 'A', cardType: 'virtual', tier: 'T', last4: '1234', fullNumberMasked: '•••• 1234', expiry: '12/29', isFrozen: false, monthlyLimit: 5 }], capabilities: caps } }) });
  const ok = await CardsService.list();
  assert.equal(ok.data!.cards.length, 1);
  assert.equal(ok.data!.cards[0].cvv, ''); assert.equal(ok.data!.cards[0].pin, ''); assert.equal(ok.data!.cards[0].fullNumberRevealed, '');
  assert.equal(ok.data!.capabilities.actions.freeze.available, false);

  (globalThis as any).fetch = async () => ({ ok: false, status: 503, headers: { get: () => 'application/json' }, json: async () => ({ success: false, error: 'down' }) });
  const bad = await CardsService.list();
  assert.equal(bad.success, false); assert.equal(bad.data, undefined);
  assert.equal(toPaymentCard({ id: 1 }).cardType, 'virtual');
});

test('card action surfaces the 501 dependency instead of succeeding', async () => {
  (globalThis as any).fetch = async () => ({ ok: false, status: 501, headers: { get: () => 'application/json' }, json: async () => ({ success: false, error: 'needs provider', code: 'CARD_ACTION_UNAVAILABLE' }) });
  const res = await CardsService.act('c1', 'freeze');
  assert.equal(res.success, false);
  assert.equal((res.error as any).code, 'CARD_ACTION_UNAVAILABLE');
});
