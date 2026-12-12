/**
 * Offline test: the frontend mappers against the REAL backend response shapes.
 * Run: npx tsx src/tests/bankingMappers.test.ts
 */
import assert from 'node:assert/strict';
import { normalizeBankingOverview, normalizeWhalesVaultTransactions } from '../services/bankingService';

const acct = (purpose: string, n: string) => ({
  id: `id-${purpose}`, purpose, name: `${purpose} account`, currency: 'NGN',
  accountNumber: n, ledgerAddress: `customers:x:${purpose}`, ledgerStatus: 'ACTIVE',
});

// ---- overview ----
const overview = {
  current: { purpose: 'CURRENT', status: 'ACTIVE', account: acct('CURRENT', '8168020991'),
    balance: { amount: '12500.50', minorUnits: '1250050', asset: 'NGN/2', source: 'formance' } },
  savings: { purpose: 'SAVINGS', status: 'PENDING', account: acct('SAVINGS', '8168020992'), balance: null },
  bills: { purpose: 'BILLS', status: 'UNAVAILABLE', account: acct('BILLS', '8168020993'), balance: null },
  usdcWallet: { status: 'AVAILABLE', network: 'BASE_SEPOLIA', address: '0xAbC', chainId: 84532,
    balances: { network: 'Base Sepolia', balances: {
      ETH: { balance: '0.0123' }, USDC: { balance: '4.25' } } } },
};
const cards = normalizeBankingOverview(overview);
const byId = Object.fromEntries(cards.map((c) => [c.id, c]));

assert.equal(byId.current.balance, 12500.5);
assert.equal(byId.current.hasBalance, true);
assert.equal(byId.current.accountNumber, '8168020991');
assert.equal(byId['usd-wallet'].balance, 4.25);
assert.equal(byId['usd-wallet'].hasBalance, true);
assert.equal(byId['usd-wallet'].walletAddress, '0xAbC');
assert.equal(byId['usd-wallet'].gasBalanceEth, '0.0123');
// Unverified balances are NEVER presented as verified zero.
assert.equal(byId.savings.hasBalance, false);
assert.equal(byId.bills.hasBalance, false);
assert.equal(byId.savings.accountNumber, '8168020992');
console.log('ok  overview maps verified balances, ids and wallet; unverified => hasBalance=false');

const broken = normalizeBankingOverview({ ...overview, usdcWallet: { status: 'UNAVAILABLE', address: '0xAbC', balances: null } });
assert.equal(broken.find((c) => c.id === 'usd-wallet')!.hasBalance, false);
assert.equal(normalizeBankingOverview(null).every((c) => c.hasBalance === false), true);
console.log('ok  wallet read failure / empty payload => no fabricated balance');

// ---- transactions ----
const ops = [
  { id: 'a', type: 'CUSTOMER_TRANSFER', direction: 'DEBIT', status: 'CONFIRMED', currency: 'NGN', amountMinor: '25000', amount: '250.00',
    source: { purpose: 'CURRENT', accountNumber: '8168020991' }, destination: { purpose: 'CURRENT', accountNumber: '1234567890' },
    destinationAddress: null, reference: 'wv-ngn-v1:u:r', transactionHash: null, createdAt: '2026-12-01T10:00:00Z' },
  { id: 'b', type: 'DEMO_CREDIT', direction: 'CREDIT', status: 'CONFIRMED', currency: 'NGN', amount: '100000.00',
    source: null, destination: { purpose: 'CURRENT', accountNumber: '8168020991' }, reference: 'b', createdAt: '2026-12-01T09:00:00Z' },
  { id: 'c', type: 'USDC_TRANSFER', direction: 'DEBIT', status: 'SUBMITTED', currency: 'USDC', amount: '0.500000',
    source: null, destination: null, destinationAddress: '0x000000000000000000000000000000000000dEaD',
    reference: 'c', transactionHash: '0x' + 'a'.repeat(64), createdAt: '2026-12-01T11:00:00Z' },
  { id: 'd', type: 'CUSTOMER_TRANSFER', direction: 'DEBIT', status: 'NEEDS_RECONCILIATION', currency: 'NGN', amount: '10.00',
    source: { purpose: 'CURRENT', accountNumber: '8168020991' }, destination: { purpose: 'CURRENT', accountNumber: '1234567890' }, reference: 'd', createdAt: '2026-12-01T12:00:00Z' },
  { id: 'e', type: 'CUSTOMER_TRANSFER', direction: 'DEBIT', status: 'FAILED', currency: 'NGN', amount: '5.00',
    source: { purpose: 'CURRENT', accountNumber: '8168020991' }, destination: null, reference: 'e', createdAt: '2026-12-01T13:00:00Z' },
];
const tx = Object.fromEntries(normalizeWhalesVaultTransactions(ops).map((t) => [t.id, t]));

assert.equal(tx.a.amount, 250);                 // real amount, not 0
assert.equal(tx.a.signedAmount, -250);
assert.equal(tx.a.statusTone, 'success');
assert.equal(tx.b.direction, 'inflow');
assert.equal(tx.b.txKind, 'welcome_funding');
assert.equal(tx.c.currency, 'USDC');
assert.equal(tx.c.statusTone, 'pending');
assert.equal(tx.c.txKind, 'usdc_transfer');
assert.equal(tx.d.statusTone, 'pending');       // uncertain is never shown as success
assert.notEqual(tx.d.statusTone, 'success');
assert.equal(tx.e.statusTone, 'failed');
assert.equal(tx.a.reference, 'wv-ngn-v1:u:r');
assert.equal(normalizeWhalesVaultTransactions(undefined).length, 0);
console.log('ok  transactions: amounts, direction, kinds and status tones (uncertain != success)');

console.log('\nAll mapper checks passed.');
