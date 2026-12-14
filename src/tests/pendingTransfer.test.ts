import test from 'node:test';
import assert from 'node:assert/strict';
import { clearPendingTransfer, loadPendingTransfer, savePendingTransfer, sanitizePendingTransfer, pendingTransferKey, type StorageLike } from '../utils/pendingTransfer';

const mem = (): StorageLike & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};
const rec = { kind: 'NGN' as const, requestId: 'r-1', sourceAccountId: 'current', destinationMode: 'external' as const, internalDestId: 'savings', externalAccountNumber: '1000000020', recipientWalletAddress: '', amount: '1500.00' };

test('saves only whitelisted, non-secret fields; per customer; round-trips', () => {
  const s = mem();
  savePendingTransfer(s, 'cust-1', { ...rec, pin: '1234', authorizationToken: 'tok.sig', password: 'x' } as any, 1000);
  const raw = s.data.get(pendingTransferKey('cust-1'))!;
  for (const secret of ['1234', 'tok.sig', 'password', 'pin', 'authorization']) assert.ok(!raw.includes(secret), secret);
  assert.deepEqual(loadPendingTransfer(s, 'cust-1', 2000)?.requestId, 'r-1');
  assert.equal(loadPendingTransfer(s, 'cust-2', 2000), null);                   // another customer on the same browser sees nothing
});

test('expired, malformed or tampered records are ignored; clear removes it', () => {
  const s = mem();
  savePendingTransfer(s, 'c', rec, 0);
  assert.equal(loadPendingTransfer(s, 'c', 25 * 60 * 60 * 1000), null);
  s.setItem(pendingTransferKey('c'), '{not json'); assert.equal(loadPendingTransfer(s, 'c'), null);
  assert.equal(sanitizePendingTransfer({ v: 2, kind: 'NGN', requestId: 'x', savedAt: Date.now() }), null);
  assert.equal(sanitizePendingTransfer({ v: 1, kind: 'WIRE', requestId: 'x', savedAt: Date.now() }), null);
  savePendingTransfer(s, 'c', rec); clearPendingTransfer(s, 'c'); assert.equal(loadPendingTransfer(s, 'c'), null);
});
