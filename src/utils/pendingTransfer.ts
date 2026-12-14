/**
 * Recovery record for a transfer that was submitted but not yet settled, so a refresh resumes STATUS CHECKING by its
 * existing id (NGN requestId / USDC operationId) instead of showing an empty form that could be submitted again.
 *
 * Whitelist only: identifiers, accounts and the amount. Never a PIN, authorization token, password or signature.
 */
export interface PendingTransferRecord {
  v: 1;
  kind: 'NGN' | 'USDC';
  requestId: string;
  sourceAccountId: string;
  destinationMode: 'internal' | 'external';
  internalDestId: string;
  externalAccountNumber: string;
  recipientWalletAddress: string;
  amount: string;
  operationId?: string;
  transactionHash?: string;
  savedAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const pendingTransferKey = (customerId: string) => `whalesVault:pending-transfer:${customerId}`;

const str = (v: unknown, max = 128) => (typeof v === 'string' && v.length <= max ? v : '');

export function sanitizePendingTransfer(raw: unknown, now: number = Date.now()): PendingTransferRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || (r.kind !== 'NGN' && r.kind !== 'USDC')) return null;
  const requestId = str(r.requestId);
  const savedAt = typeof r.savedAt === 'number' ? r.savedAt : 0;
  if (!requestId || now - savedAt > MAX_AGE_MS || savedAt > now + 60_000) return null;
  return {
    v: 1, kind: r.kind, requestId,
    sourceAccountId: str(r.sourceAccountId, 32),
    destinationMode: r.destinationMode === 'external' ? 'external' : 'internal',
    internalDestId: str(r.internalDestId, 32),
    externalAccountNumber: str(r.externalAccountNumber, 32),
    recipientWalletAddress: str(r.recipientWalletAddress, 64),
    amount: str(r.amount, 32),
    operationId: str(r.operationId) || undefined,
    transactionHash: str(r.transactionHash, 80) || undefined,
    savedAt,
  };
}

export function savePendingTransfer(storage: StorageLike, customerId: string, record: Omit<PendingTransferRecord, 'v' | 'savedAt'>, now = Date.now()): void {
  if (!customerId) return;
  try {
    // Re-run through the whitelist so nothing unexpected (e.g. a token that slipped into the object) is persisted.
    const clean = sanitizePendingTransfer({ ...record, v: 1, savedAt: now }, now);
    if (clean) storage.setItem(pendingTransferKey(customerId), JSON.stringify(clean));
  } catch {
    // Storage disabled: recovery is best effort; the backend status route remains authoritative.
  }
}

export function loadPendingTransfer(storage: StorageLike, customerId: string, now = Date.now()): PendingTransferRecord | null {
  if (!customerId) return null;
  try {
    const raw = storage.getItem(pendingTransferKey(customerId));
    return raw ? sanitizePendingTransfer(JSON.parse(raw), now) : null;
  } catch {
    return null;
  }
}

export function clearPendingTransfer(storage: StorageLike, customerId: string): void {
  try { storage.removeItem(pendingTransferKey(customerId)); } catch { /* ignore */ }
}
