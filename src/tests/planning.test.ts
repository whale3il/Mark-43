import test from 'node:test';
import assert from 'node:assert/strict';
import { PlanningService, formatNaira, newClientId } from '../services/planningService';

test('naira formatting and unique client ids', () => {
  assert.equal(formatNaira('25000.00'), '₦25,000.00');
  assert.equal(formatNaira('x'), '—');
  assert.notEqual(newClientId(), newClientId());
});

test('contribution retries reuse the same clientId (idempotent) and never fall back to local data', async () => {
  const bodies: any[] = [];
  let fail = true;
  (globalThis as any).fetch = async (url: string, init: any = {}) => {
    bodies.push({ path: new URL(url).pathname, body: init.body ? JSON.parse(init.body) : null });
    if (fail) { fail = false; return { ok: false, status: 503, headers: { get: () => 'application/json' }, json: async () => ({ success: false, error: 'try later' }) }; }
    return { ok: true, status: 201, headers: { get: () => 'application/json' }, json: async () => ({ success: true, data: { id: 'g1' } }) };
  };
  const clientId = newClientId();
  const first = await PlanningService.contribute('g1', { amount: '5000', clientId });
  const retry = await PlanningService.contribute('g1', { amount: '5000', clientId });
  assert.equal(first.success, false); assert.equal(retry.success, true);
  assert.equal(bodies[0].path, '/api/planning/goals/g1/contributions');
  assert.equal(bodies[0].body.clientId, bodies[1].body.clientId);
});
