import test from 'node:test';
import assert from 'node:assert/strict';
import { isBankingOverviewUsable } from '../services/bankingService';
import { OnboardingService } from '../services/onboardingService';

const ngn = { status: 'ACTIVE', account: { id: 'a' }, balance: { amount: '1000.00' } };
const ok = { current: ngn, savings: ngn, bills: { status: 'PENDING', account: {}, balance: null }, usdcWallet: { status: 'AVAILABLE', address: '0xabc' } };

test('overview: placeholders never count as usable', () => {
  assert.equal(isBankingOverviewUsable(ok), true);
  assert.equal(isBankingOverviewUsable({ ...ok, current: { status: 'NOT_PROVISIONED', account: null, balance: null } }), false);
  assert.equal(isBankingOverviewUsable({ ...ok, savings: { status: 'PENDING', account: {}, balance: null } }), false);
  assert.equal(isBankingOverviewUsable({ ...ok, usdcWallet: { status: 'NOT_REGISTERED', address: null } }), false);
  assert.equal(isBankingOverviewUsable(undefined), false);
});

test('onboarding service: contract against mocked fetch', async () => {
  const calls: { url: string; method: string; body: any; contentType: string | null }[] = [];
  const welcome = (status: string) => ({ success: true, data: { status, required: status === 'PENDING', username: 'wv_x', firstName: 'A', lastName: 'B', displayName: 'A B', avatarUrl: null, heardAbout: null, intendedUse: null, skippedSteps: [], steps: { name: { done: true } }, canComplete: true } });
  (globalThis as any).fetch = async (url: string, init: any) => {
    const headers = new Headers(init?.headers || {});
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body instanceof FormData ? 'FORM' : init?.body ? JSON.parse(init.body) : null,
      contentType: headers.get('content-type'),
    });
    const path = new URL(url).pathname;
    const payload = path.endsWith('/reminder/claim') ? { success: true, data: { show: true } } : welcome(path.endsWith('/complete') ? 'COMPLETE' : 'PENDING');
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload };
  };

  const state = await OnboardingService.getOnboardingState({ id: 'u' } as any, 'signup');
  assert.equal(state.success, true);
  assert.equal(state.data.completed, false);
  assert.equal(state.data.currentStep, 'DISCOVERY');

  const saved = await OnboardingService.saveOnboardingProgress({ firstName: 'A', lastName: 'B', heardAbout: null, intendedUse: 'savings', skipPhoto: true, completed: true });
  assert.equal(saved.success, true);
  const patch = calls.find((c) => c.method === 'PATCH')!;
  assert.deepEqual(patch.body, { firstName: 'A', lastName: 'B', intendedUse: 'savings', skip: ['heardAbout', 'photo'] });
  const completeCall = calls.find((c) => new URL(c.url).pathname === '/api/welcome/complete' && c.method === 'POST')!;
  assert.ok(completeCall);
  assert.deepEqual(completeCall.body, {});
  assert.equal(completeCall.contentType, 'application/json');

  const claim = await OnboardingService.claimPinReminder();
  assert.deepEqual(claim, { success: true, show: true });
  const claimCall = calls.find((c) => new URL(c.url).pathname === '/api/security/transaction-pin/reminder/claim' && c.method === 'POST')!;
  assert.ok(claimCall);
  assert.deepEqual(claimCall.body, {});
  assert.equal(claimCall.contentType, 'application/json');
});

test('onboarding service: a failed lookup is an error, never "completed"', async () => {
  (globalThis as any).fetch = async () => ({ ok: false, status: 503, headers: { get: () => 'application/json' }, json: async () => ({ success: false, error: 'down' }) });
  const state = await OnboardingService.getOnboardingState({ id: 'u' } as any, 'login');
  assert.equal(state.success, false);
  assert.equal(state.data.completed, false);
});
