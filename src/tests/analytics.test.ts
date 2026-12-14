import test from 'node:test';
import assert from 'node:assert/strict';
import { AnalyticsService, formatAnalyticsAmount } from '../services/analyticsService';

test('amount formatting keeps currencies distinct', () => {
  assert.equal(formatAnalyticsAmount('1234.5', 'NGN'), '₦1,234.50');
  assert.equal(formatAnalyticsAmount('2.500000', 'USDC'), '2.50 USDC');
  assert.equal(formatAnalyticsAmount('-10.00', 'NGN'), '-₦10.00');
  assert.equal(formatAnalyticsAmount('abc', 'NGN'), '—');
});

test('service requests the chosen range and reports failures (no mock fallback)', async () => {
  const paths: string[] = [];
  (globalThis as any).fetch = async (url: string) => { paths.push(new URL(url).pathname + new URL(url).search); return { ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => ({ success: false, error: 'boom' }) }; };
  const res = await AnalyticsService.get('90d');
  assert.equal(res.success, false); assert.equal(res.data, undefined);
  assert.deepEqual(paths, ['/api/banking/analytics?range=90d']);
});
