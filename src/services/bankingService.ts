/**
 * Aureus Wealth - Banking Service Client
 * Provides typed, production-ready connection points for the separate real Prisma / Supabase backend.
 * 
 * In accordance with frontend architecture constraints:
 * - Directs all mutations and queries to the external API endpoints.
 * - If the external backend is not yet connected or offline, seamlessly falls back
 *   to the single isolated mock data source (`src/data/mockData.ts`).
 */

import { apiRequest } from './apiClient';
import {
  BankAccount,
  Transaction,
  Beneficiary,
  PaymentCard,
  BillPayment,
  SavingsGoal,
  UserSession,
  CurrencyCode
} from '../types/banking';
import { AccountCreationPayload } from '../types/auth';
import {
  INITIAL_ACCOUNTS,
  INITIAL_TRANSACTIONS,
  INITIAL_BENEFICIARIES,
  INITIAL_CARDS,
  INITIAL_BILLS,
  INITIAL_SAVINGS_GOALS,
  INITIAL_SESSIONS,
  USER_PROFILE
} from '../data/mockData';

// Helper for generating sovereign settlement wallet addresses for USD accounts
export function generateUsdWalletAddress(): string {
  const chars = '0123456789abcdef';
  let addr = '0x';
  for (let i = 0; i < 40; i++) {
    addr += chars[Math.floor(Math.random() * chars.length)];
  }
  return addr;
}

export interface OverviewAccountCard {
  id: 'current' | 'savings' | 'bills' | 'usd-wallet';
  backendId?: string;
  name: string;
  currency: CurrencyCode | 'USDC';
  balance: number;
  availableBalance?: number;
  hasBalance?: boolean;
  accountNumber?: string;
  walletAddress?: string;
  interestRate?: number;
  purpose?: string;
  status?: string;
  network?: string;
  isTestnet?: boolean;
  isWallet?: boolean;
  /** Native ETH on Base Sepolia (gas for USDC transfers), as a decimal string. */
  gasBalanceEth?: string;
}

export interface NgnTransferPayload {
  sourcePurpose: string;
  destinationAccountNumber: string;
  /** Exact decimal string, e.g. "2500.00". Never a float. */
  amount: string;
  requestId: string;
  /** Transaction-bound authorization from verifyTransactionPin(). */
  authorizationToken: string;
}

export interface WalletTransferPreparePayload {
  recipient: string;
  /** Exact decimal string, e.g. "1.5". Never a float. */
  amount: string;
  authorizationToken: string;
}

export type TransactionIntent =
  | {
      type: 'NGN_TRANSFER';
      requestId: string;
      sourcePurpose: string;
      destinationAccountNumber: string;
      amount: string;
    }
  | { type: 'USDC_TRANSFER'; recipient: string; amount: string };

function parseOverviewBalance(input: any): number {
  if (typeof input === 'number' && Number.isFinite(input)) return input;
  if (typeof input === 'string') {
    const parsed = Number(input.replace(/,/g, '').trim());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (input && typeof input === 'object') {
    const candidate =
      input.balance ??
      input.availableBalance ??
      input.available_balance ??
      input.currentBalance ??
      input.current_balance ??
      input.amount ??
      input.available;
    if (candidate !== undefined) return parseOverviewBalance(candidate);
  }
  return 0;
}

function extractAccountNumber(obj: any): string {
  if (!obj || typeof obj !== 'object') return '';
  const val =
    obj.accountNumber ??
    obj.account_number ??
    obj.nuban ??
    obj.number ??
    obj.accountNo ??
    obj.account_no;
  return typeof val === 'string' || typeof val === 'number' ? String(val).trim() : '';
}

function extractWalletAddress(obj: any): string {
  if (!obj || typeof obj !== 'object') return '';
  const val =
    obj.walletAddress ??
    obj.wallet_address ??
    obj.address ??
    obj.depositAddress ??
    obj.deposit_address ??
    obj.usdcAddress ??
    obj.usdc_address ??
    obj.accountNumber ??
    obj.account_number;
  return typeof val === 'string' ? val.trim() : '';
}

const OVERVIEW_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  AVAILABLE: 'Active',
  PENDING: 'Pending setup',
  NOT_PROVISIONED: 'Not set up',
  UNAVAILABLE: 'Balance unavailable',
  NOT_REGISTERED: 'Wallet not registered',
  NETWORK_MISMATCH: 'Network mismatch',
};

function overviewStatusLabel(status: unknown): string | undefined {
  if (typeof status !== 'string') return undefined;
  return OVERVIEW_STATUS_LABELS[status] ?? formatStatusLabel(status);
}

/** Exact backend decimal string -> number for DISPLAY only (never for transfers). */
function displayNumber(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
}

/**
 * Maps the real GET /api/banking/overview contract:
 *   { current|savings|bills: { purpose, status, account: {id,name,accountNumber,...} | null,
 *                              balance: { amount: "1000.00", ... } | null },
 *     usdcWallet: { status, network, address, chainId,
 *                   balances: { balances: { USDC: { balance }, ETH: { balance } } } | null } }
 * A balance is only reported (hasBalance) when the backend verified one; a missing
 * balance is never shown as zero.
 */
export function normalizeBankingOverview(raw: any): OverviewAccountCard[] {
  const src = raw && typeof raw === 'object' ? raw : {};

  const ngnCard = (
    id: 'current' | 'savings' | 'bills',
    name: string,
    entry: any
  ): OverviewAccountCard => {
    const verified = entry?.status === 'ACTIVE' && typeof entry?.balance?.amount === 'string';
    const amount = verified ? displayNumber(entry.balance.amount) : 0;
    return {
      id,
      backendId: entry?.account?.id ? String(entry.account.id) : undefined,
      name,
      currency: 'NGN',
      balance: amount,
      availableBalance: amount,
      hasBalance: verified,
      accountNumber: entry?.account?.accountNumber
        ? String(entry.account.accountNumber)
        : undefined,
      purpose: entry?.purpose || id.toUpperCase(),
      status: overviewStatusLabel(entry?.status) ?? 'Not set up',
    };
  };

  const wallet = src.usdcWallet ?? null;
  const usdc = wallet?.balances?.balances?.USDC;
  const eth = wallet?.balances?.balances?.ETH;
  const walletVerified = wallet?.status === 'AVAILABLE' && typeof usdc?.balance === 'string';
  const walletBalance = walletVerified ? displayNumber(usdc.balance) : 0;
  const network = wallet?.balances?.network || 'Base Sepolia';

  return [
    ngnCard('current', 'Current Account', src.current),
    ngnCard('savings', 'Savings Account', src.savings),
    ngnCard('bills', 'Bills Account', src.bills),
    {
      id: 'usd-wallet',
      name: 'USD Wallet',
      currency: 'USDC',
      balance: walletBalance,
      availableBalance: walletBalance,
      hasBalance: walletVerified,
      walletAddress: wallet?.address || undefined,
      network,
      isTestnet: /sepolia|testnet|goerli|devnet/i.test(`${network} ${wallet?.network ?? ''}`),
      status: overviewStatusLabel(wallet?.status) ?? 'Wallet not registered',
      isWallet: true,
      gasBalanceEth: typeof eth?.balance === 'string' ? eth.balance : undefined,
    },
  ];
}

/**
 * True only when GET /api/banking/overview holds real, verified data: both NGN products ACTIVE with a verified
 * balance, and a registered USDC wallet address. NOT_PROVISIONED / PENDING / UNAVAILABLE / NOT_REGISTERED
 * placeholders are never "usable", so they cannot complete the 100% readiness milestone.
 * (Mirrors isOverviewUsable in the backend readinessRules.ts.)
 */
export function isBankingOverviewUsable(raw: any): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const ngnOk = (entry: any) =>
    entry?.status === 'ACTIVE' && entry?.account != null && typeof entry?.balance?.amount === 'string';
  const wallet = raw.usdcWallet;
  const walletOk =
    typeof wallet?.address === 'string' &&
    wallet.address.length > 0 &&
    wallet.status !== 'NOT_REGISTERED' &&
    wallet.status !== 'NETWORK_MISMATCH';
  return ngnOk(raw.current) && ngnOk(raw.savings) && walletOk;
}

export interface AccountsVaultAccount {
  id: 'current' | 'savings' | 'bills' | 'usd-wallet';
  backendId?: string;
  name: string;
  description: string;
  typeLabel: string;
  currency: CurrencyCode | 'USDC';
  accountHolder?: string;
  accountNumber?: string;
  walletAddress?: string;
  network?: string;
  isTestnet?: boolean;
  status?: string;
  balance: number;
  availableBalance: number;
  hasBalance: boolean;
  isWallet: boolean;
}

function hasNumericValue(input: any): boolean {
  if (typeof input === 'number' && Number.isFinite(input)) return true;
  if (typeof input === 'string') {
    const cleaned = input.replace(/,/g, '').trim();
    return cleaned.length > 0 && Number.isFinite(Number(cleaned));
  }
  if (input && typeof input === 'object') {
    return (
      hasNumericValue(input.balance) ||
      hasNumericValue(input.availableBalance) ||
      hasNumericValue(input.available_balance) ||
      hasNumericValue(input.currentBalance) ||
      hasNumericValue(input.current_balance) ||
      hasNumericValue(input.allocatedBalance) ||
      hasNumericValue(input.allocated_balance) ||
      hasNumericValue(input.usdcBalance) ||
      hasNumericValue(input.usdc_balance) ||
      hasNumericValue(input.amount) ||
      hasNumericValue(input.available)
    );
  }
  return false;
}

function parseAvailableBalance(input: any): number {
  if (input && typeof input === 'object') {
    const avail =
      input.availableBalance ??
      input.available_balance ??
      input.available ??
      input.spendableBalance ??
      input.spendable_balance;
    if (hasNumericValue(avail)) return parseOverviewBalance(avail);
  }
  return parseOverviewBalance(input);
}

function extractHolderName(obj: any): string {
  if (!obj || typeof obj !== 'object') return '';
  const val =
    obj.accountHolder ??
    obj.account_holder ??
    obj.holderName ??
    obj.holder_name ??
    obj.ownerName ??
    obj.owner_name ??
    obj.accountName ??
    obj.user?.name ??
    obj.user?.fullName ??
    obj.customer?.name;
  if (typeof val === 'string' && val.trim()) return val.trim();
  const first = obj.user?.firstName || obj.firstName;
  const last = obj.user?.lastName || obj.lastName;
  if (first || last) return `${first || ''} ${last || ''}`.trim();
  return '';
}

function formatStatusLabel(rawStatus: any): string | undefined {
  if (typeof rawStatus !== 'string' || !rawStatus.trim()) return undefined;
  const clean = rawStatus.trim().replace(/_/g, ' ');
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export type WhalesVaultTransactionKind =
  | 'welcome_funding'
  | 'internal_transfer'
  | 'customer_transfer'
  | 'usdc_transfer'
  | 'general';

export interface WhalesVaultTransaction {
  id: string;
  description: string;
  reference: string;
  typeLabel: string;
  txKind: WhalesVaultTransactionKind;
  accountLabel: string;
  date: string;
  time: string;
  amount: number;
  signedAmount: number;
  direction: 'inflow' | 'outflow';
  currency: 'NGN' | 'USDC' | string;
  status: string;
  statusTone: 'success' | 'pending' | 'failed';
  notes?: string;
}

function formatPurposeName(raw: any): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const upper = s.toUpperCase();
  if (upper === 'CURRENT' || upper === 'CHECKING') return 'Current Account';
  if (upper === 'SAVINGS') return 'Savings Account';
  if (upper === 'BILLS' || upper === 'BILL') return 'Bills Account';
  if (upper === 'USD_WALLET' || upper === 'USD-WALLET' || upper === 'USDC_WALLET' || upper === 'WALLET') {
    return 'USD Wallet';
  }
  return s;
}

function shortenAddress(val: string): string {
  const trimmed = val.trim();
  if (/^0x[a-fA-F0-9]{16,}$/.test(trimmed)) {
    return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
  }
  return trimmed;
}

function formatAccountRef(name?: any, number?: any): string {
  const cleanName = formatPurposeName(name);
  const cleanNum = typeof number === 'string' || typeof number === 'number'
    ? shortenAddress(String(number).trim())
    : '';
  if (cleanName && cleanNum && cleanName !== cleanNum) {
    return `${cleanName} (${cleanNum})`;
  }
  return cleanName || cleanNum;
}

function toTitleCaseLabel(raw: string): string {
  return raw
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function extractTransactionsArray(raw: any, depth = 0): any[] {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object' || depth > 3) return [];
  const keys = [
    'transactions',
    'items',
    'records',
    'ledger',
    'history',
    'entries',
    'results',
    'rows',
    'data',
  ];
  for (const key of keys) {
    const candidate = raw[key];
    if (Array.isArray(candidate)) return candidate;
  }
  for (const key of keys) {
    const candidate = raw[key];
    if (candidate && typeof candidate === 'object') {
      const nested = extractTransactionsArray(candidate, depth + 1);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

function formatLedgerDateTime(tx: any): { date: string; time: string } {
  if (typeof tx?.date === 'string' && tx.date.trim() && typeof tx?.time === 'string' && tx.time.trim()) {
    return { date: tx.date.trim(), time: tx.time.trim() };
  }
  const rawTs =
    tx?.createdAt ??
    tx?.created_at ??
    tx?.timestamp ??
    tx?.occurredAt ??
    tx?.occurred_at ??
    tx?.settledAt ??
    tx?.completedAt ??
    tx?.updatedAt ??
    tx?.date;

  if (!rawTs) return { date: '—', time: '—' };
  const parsed = new Date(rawTs);
  if (Number.isNaN(parsed.getTime())) {
    return { date: String(rawTs), time: '—' };
  }
  return {
    date: parsed.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }),
    time: parsed.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

const TRANSACTION_STATUS: Record<string, { label: string; tone: WhalesVaultTransaction['statusTone'] }> = {
  CONFIRMED: { label: 'Completed', tone: 'success' },
  PENDING: { label: 'Pending', tone: 'pending' },
  SUBMITTED: { label: 'Submitted', tone: 'pending' },
  FAILED: { label: 'Failed', tone: 'failed' },
  // Outcome unknown: never presented as success or failure.
  NEEDS_RECONCILIATION: { label: 'Under review', tone: 'pending' },
};

const WELCOME_TYPES = new Set(['DEMO_CREDIT', 'USDC_WELCOME', 'USDC_WELCOME_CREDIT', 'ETH_WELCOME_CREDIT']);

/**
 * Maps the real GET /api/banking/transactions contract (array of banking operations):
 * { id, type, direction: CREDIT|DEBIT|INTERNAL_TRANSFER|UNCLASSIFIED, status, currency,
 *   amount: "250.00", source|destination: {purpose, accountNumber}|null, destinationAddress,
 *   reference, transactionHash, explorerUrl, createdAt, confirmedAt }
 */
export function normalizeWhalesVaultTransactions(raw: any): WhalesVaultTransaction[] {
  const list: any[] = Array.isArray(raw) ? raw : [];

  return list
    .filter((tx) => tx && typeof tx === 'object' && tx.id)
    .map((tx): WhalesVaultTransaction => {
      const type = String(tx.type || '');
      const currency = String(tx.currency || tx.asset || 'NGN');
      const absAmount = Math.abs(displayNumber(tx.amount));
      const status = TRANSACTION_STATUS[String(tx.status)] ?? {
        label: formatStatusLabel(tx.status) || 'Pending',
        tone: 'pending' as const,
      };

      const inflow = tx.direction === 'CREDIT';
      const direction: 'inflow' | 'outflow' = inflow ? 'inflow' : 'outflow';

      const txKind: WhalesVaultTransactionKind = WELCOME_TYPES.has(type)
        ? 'welcome_funding'
        : type === 'USDC_TRANSFER'
        ? 'usdc_transfer'
        : tx.direction === 'INTERNAL_TRANSFER' || type === 'OWN_TRANSFER'
        ? 'internal_transfer'
        : type === 'CUSTOMER_TRANSFER'
        ? 'customer_transfer'
        : 'general';

      const sourceRef = formatAccountRef(tx.source?.purpose, tx.source?.accountNumber);
      const destRef =
        formatAccountRef(tx.destination?.purpose, tx.destination?.accountNumber) ||
        (tx.destinationAddress ? shortenAddress(String(tx.destinationAddress)) : '');

      let description: string;
      let typeLabel: string;
      switch (txKind) {
        case 'welcome_funding':
          description = currency === 'ETH' ? 'Welcome gas credit' : 'Welcome funding';
          typeLabel = 'Welcome Funding';
          break;
        case 'usdc_transfer':
          description = `USDC transfer${destRef ? ` to ${destRef}` : ''}`;
          typeLabel = 'USDC Transfer';
          break;
        case 'internal_transfer':
          description = `Transfer${sourceRef ? ` from ${sourceRef}` : ''}${destRef ? ` to ${destRef}` : ''}`;
          typeLabel = 'Own-account Transfer';
          break;
        case 'customer_transfer':
          description = inflow
            ? `Transfer received${sourceRef ? ` from ${sourceRef}` : ''}`
            : `Transfer sent${destRef ? ` to ${destRef}` : ''}`;
          typeLabel = 'Customer Transfer';
          break;
        default:
          description = toTitleCaseLabel(type || 'Transaction');
          typeLabel = toTitleCaseLabel(type || 'Transaction');
      }

      const { date, time } = formatLedgerDateTime(tx);

      return {
        id: String(tx.id),
        description,
        reference: String(tx.reference || tx.id),
        typeLabel,
        txKind,
        accountLabel: (inflow ? destRef : sourceRef) || (currency === 'USDC' ? 'USD Wallet' : ''),
        date,
        time,
        amount: absAmount,
        signedAmount: direction === 'outflow' ? -absAmount : absAmount,
        direction,
        currency,
        status: status.label,
        statusTone: status.tone,
        notes:
          tx.status === 'NEEDS_RECONCILIATION'
            ? 'The outcome of this transaction is being verified. Do not repeat it.'
            : tx.transactionHash
            ? `Transaction hash: ${tx.transactionHash}`
            : undefined,
      };
    });
}

/** Normalizes ApiResponse.error (string | object | undefined) to one shape. */
export function toApiError(err: unknown): { code: string; message: string; status?: number } {
  if (typeof err === 'string') return { code: 'ERROR', message: err };
  if (err && typeof err === 'object') {
    const e = err as { code?: string; message?: string; status?: number };
    return { code: e.code || 'ERROR', message: e.message || 'Request failed', status: e.status };
  }
  return { code: 'ERROR', message: 'Request failed' };
}

export interface UsdcTransferStatus {
  operationId: string;
  status: 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED' | 'NEEDS_RECONCILIATION';
  errorCode: string | null;
  uncertain: boolean;
  chainChecked: boolean;
  amount: string;
  recipient: string;
  transactionHash: string | null;
  explorerUrl: string | null;
}

export class BankingService {
  static async getUsdcNgnQuote(signal?: AbortSignal) {
    return apiRequest<{ rate: number; quotedAt: string }>('/banking/rates/usdc-ngn', { signal });
  }

  /**
   * GET /api/banking/overview
   * Retrieves the 4 dashboard summary cards (Current, Savings, Bills in NGN, and USD Wallet in USDC).
   */
  static async getOverview() {
    const res = await apiRequest<any>('/banking/overview');
    if (res.success && res.data) {
      return {
        success: true,
        data: normalizeBankingOverview(res.data),
      };
    }
    return {
      success: false,
      error: toApiError(res.error),
    };
  }

  /**
   * GET /api/banking/overview for the readiness 100% milestone. Succeeds only when the overview is usable
   * (see isBankingOverviewUsable); otherwise reports which part is not ready so the step can be retried.
   */
  static async getReadyOverview(): Promise<{
    success: boolean;
    data?: OverviewAccountCard[];
    error?: { code: string; message: string; status?: number };
  }> {
    const res = await apiRequest<any>('/banking/overview');
    if (!res.success || !res.data) {
      return { success: false, error: toApiError(res.error) };
    }
    if (!isBankingOverviewUsable(res.data)) {
      return {
        success: false,
        error: {
          code: 'OVERVIEW_NOT_READY',
          message: 'Your accounts are still being set up. Please retry in a moment.',
        },
      };
    }
    return { success: true, data: normalizeBankingOverview(res.data) };
  }

  /**
   * POST /api/readiness/retry { step: 'overview' } re-runs idempotent account provisioning on the server.
   * Safe to call repeatedly or from several tabs.
   */
  static async retryOverviewProvisioning() {
    return apiRequest<{ provisioningCompleted: boolean }>('/readiness/retry', {
      method: 'POST',
      body: { step: 'overview' },
    });
  }

  /**
   * GET /api/wallet
   * Retrieves blockchain USD Wallet (USDC) balance, address, network, and status.
   */
  static async getWallet() {
    return apiRequest<any>('/wallet');
  }

  /**
   * Queries GET /api/banking/overview, GET /api/banking/accounts, and GET /api/wallet
   * to build the 4 Accounts & Vaults entries solely from backend-supported data.
   */
  static async getAccountsAndVaults(fallbackAccountHolder?: string): Promise<{
    success: boolean;
    data: AccountsVaultAccount[];
    error?: string;
  }> {
    // GET /api/banking/overview already carries account identifiers, wallet address and
    // verified balances (Formance for NGN, Base Sepolia for USDC), so every screen shows
    // the same numbers from one request.
    const res = await apiRequest<any>('/banking/overview');

    if (!res.success || !res.data) {
      return {
        success: false,
        data: [],
        error: toApiError(res.error).message,
      };
    }

    const cards = normalizeBankingOverview(res.data);
    const holder = String(fallbackAccountHolder || '').trim() || undefined;

    const meta: Record<OverviewAccountCard['id'], { description: string; typeLabel: string }> = {
      current: {
        description: 'The primary account for everyday banking and financial transactions.',
        typeLabel: 'CURRENT · NGN',
      },
      savings: {
        description: 'A dedicated account for setting money aside.',
        typeLabel: 'SAVINGS · NGN',
      },
      bills: {
        description:
          'A dedicated account for allocating funds towards bills and recurring expenses.',
        typeLabel: 'BILLS · NGN',
      },
      'usd-wallet': {
        description: 'A blockchain-based wallet for holding digital dollars.',
        typeLabel: 'WALLET · USDC',
      },
    };

    const data: AccountsVaultAccount[] = cards.map((card) => ({
      id: card.id,
      backendId: card.backendId,
      name: card.name,
      description: meta[card.id].description,
      typeLabel: meta[card.id].typeLabel,
      currency: card.currency,
      accountHolder: holder,
      accountNumber: card.accountNumber,
      walletAddress: card.walletAddress,
      network: card.network,
      isTestnet: card.isTestnet,
      status: card.status,
      balance: card.balance,
      availableBalance: card.availableBalance ?? card.balance,
      hasBalance: Boolean(card.hasBalance),
      isWallet: Boolean(card.isWallet),
    }));

    return { success: true, data };
  }

  /**
   * Customer dashboard data from routes that exist on the backend.
   *
   * The previous implementation called GET /api/banking/dashboard (not served by the backend) and silently fell
   * back to demo mock data. Accounts now come from GET /api/banking/overview. Transactions are read by the
   * dashboard from GET /api/banking/transactions. Cards, bills, goals, beneficiaries and sessions are returned
   * only when a real route supplies them; they are never filled with mock data here.
   */
  static async getDashboard(): Promise<{
    success: boolean;
    data?: {
      accounts: BankAccount[];
      transactions?: Transaction[];
      beneficiaries?: Beneficiary[];
      cards?: PaymentCard[];
      bills?: BillPayment[];
      goals?: SavingsGoal[];
      sessions?: UserSession[];
    };
    error?: { code: string; message: string; status?: number };
  }> {
    const overview: { success: boolean; data?: OverviewAccountCard[]; error?: any } = await BankingService.getOverview();
    if (!overview.success || !overview.data) {
      return { success: false, error: overview.error };
    }

    const accounts: BankAccount[] = overview.data.map((card) => ({
      id: card.backendId ?? card.id,
      name: card.name,
      type: card.id === 'savings' ? 'savings' : card.isWallet ? 'multicurrency' : 'checking',
      accountNumber: card.accountNumber ?? '',
      routingNumber: '',
      balance: card.balance,
      availableBalance: card.availableBalance ?? card.balance,
      currency: card.currency as CurrencyCode,
      interestRate: card.interestRate,
      colorTheme: card.isWallet ? 'emerald' : card.id === 'savings' ? 'zinc' : 'blue',
      walletAddress: card.walletAddress,
      isWalletProvisioned: Boolean(card.isWallet && card.walletAddress),
    }));

    return { success: true, data: { accounts } };
  }

  /**
   * GET /api/banking/accounts
   */
  static async getAccounts() {
    const res = await apiRequest<BankAccount[]>('/banking/accounts');
    if (res.success && res.data) return res;
    return { success: true, data: INITIAL_ACCOUNTS };
  }

  /**
   * POST /api/banking/accounts
   * Note: USD accounts automatically provision a sovereign wallet address.
   */
  static async createAccount(payload: AccountCreationPayload) {
    const res = await apiRequest<BankAccount>('/banking/accounts', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    if (res.success && res.data) return res;

    // Offline / Preview fallback:
    const isUsd = (payload.currency || 'USD') === 'USD';
    const accountName = payload.name || payload.accountNickname || payload.accountCategoryTitle || 'New Vault';
    const accountType = payload.type || payload.accountType || 'checking';
    const newAccount: BankAccount = {
      id: `acc-${Date.now()}`,
      name: accountName,
      type: accountType as any,
      accountNumber: `8940 1192 ${Math.floor(1000 + Math.random() * 9000)}`,
      routingNumber: '021000089',
      balance: payload.initialDeposit || 0,
      availableBalance: payload.initialDeposit || 0,
      currency: (payload.currency as any) || 'USD',
      interestRate: accountType === 'savings' ? 4.85 : undefined,
      colorTheme: payload.colorTheme || (isUsd ? 'emerald' : 'sky'),
      walletAddress: isUsd ? generateUsdWalletAddress() : undefined,
      isWalletProvisioned: isUsd
    };

    return { success: true, data: newAccount };

  }

  /**
   * GET /api/banking/transactions
   * Retrieves actual WhalesVault transaction records without mock fallbacks.
   */
  static async getTransactions(): Promise<{
    success: boolean;
    data: WhalesVaultTransaction[];
    error?: { code: string; message: string; status?: number };
  }> {
    const res = await apiRequest<any>('/banking/transactions');
    if (res.success) {
      return {
        success: true,
        data: normalizeWhalesVaultTransactions(res.data),
      };
    }
    return {
      success: false,
      data: [],
      error: toApiError(res.error),
    };
  }

  /**
   * POST /api/banking/transfers
   */
  static async executeTransfer(payload: {
    sourceAccountId: string;
    beneficiaryId: string;
    amount: number;
    memo?: string;
    speed: string;
  }) {
    // The backend has no beneficiary-based transfer route. Customers transfer through
    // /banking/transfers/ngn (executeNgnTransfer) or the USDC wallet flow. This method
    // used to fabricate a "settled" transaction locally; it now fails honestly.
    void payload;
    return {
      success: false as const,
      data: undefined as Transaction | undefined,
      error: {
        code: 'NOT_SUPPORTED',
        message: 'Beneficiary transfers are not available. Use the Transfers screen.',
      },
    };
  }

  /** GET /api/security/transaction-pin/status */
  static async getTransactionPinStatus() {
    return apiRequest<{ hasTransactionPin: boolean; locked: boolean; lockedUntil: string | null }>(
      '/security/transaction-pin/status'
    );
  }

  /** POST /api/security/transaction-pin  (first-time setup; existing backend endpoint) */
  static async setupTransactionPin(pin: string) {
    return apiRequest<any>('/security/transaction-pin', {
      method: 'POST',
      body: { pin },
    });
  }

  /**
   * POST /api/banking/transactions/verify-pin
   * Verifies the PIN for ONE specific transaction and returns a short-lived authorization
   * token bound to it. The token is sent with the transfer; the PIN is not sent again.
   */
  static async verifyTransactionPin(pin: string, intent: TransactionIntent) {
    return apiRequest<{ authorizationToken: string; expiresAt: string; ttlSeconds: number }>(
      '/banking/transactions/verify-pin',
      { method: 'POST', body: { pin, intent } }
    );
  }

  /** GET /api/banking/recipients/resolve - verifies who owns an account number. */
  static async resolveRecipient(accountNumber: string, sourcePurpose?: string) {
    const query = new URLSearchParams({ accountNumber });
    if (sourcePurpose) query.set('sourcePurpose', sourcePurpose);
    return apiRequest<{
      accountNumber: string;
      purpose: string;
      displayName: string;
      isOwnAccount: boolean;
    }>(`/banking/recipients/resolve?${query.toString()}`);
  }

  /**
   * POST /api/banking/transfers/ngn
   * Executes an NGN transfer from Current, Savings, or Bills accounts. Idempotent on requestId.
   */
  static async executeNgnTransfer(payload: NgnTransferPayload) {
    return apiRequest<any>('/banking/transfers/ngn', {
      method: 'POST',
      body: payload,
    });
  }

  /** GET /api/banking/transfers/ngn/:requestId/status - read-only, never resubmits. */
  static async getNgnTransferStatus(requestId: string) {
    return apiRequest<{ status: string; errorCode: string | null; reference: string }>(
      `/banking/transfers/ngn/${encodeURIComponent(requestId)}/status`
    );
  }

  /**
   * POST /api/wallet/transfer/prepare
   * Prepares a USDC transfer on Base Sepolia and records a PENDING operation before signing.
   */
  static async prepareWalletTransfer(payload: WalletTransferPreparePayload) {
    return apiRequest<any>('/wallet/transfer/prepare', {
      method: 'POST',
      body: payload,
    });
  }

  /** POST /api/wallet/transfer/submit - records the hash the customer's wallet broadcast. */
  static async submitWalletTransfer(operationId: string, transactionHash: string) {
    return apiRequest<UsdcTransferStatus>('/wallet/transfer/submit', {
      method: 'POST',
      body: { operationId, transactionHash },
    });
  }

  /** GET /api/wallet/transfer/:operationId/status - on-chain confirmation (read-only). */
  static async getWalletTransferStatus(operationId: string) {
    return apiRequest<UsdcTransferStatus>(
      `/wallet/transfer/${encodeURIComponent(operationId)}/status`
    );
  }

  /**
   * GET /api/banking/cards
   */
  /** Cards moved to CardsService (GET /api/cards). The old mock-backed method was removed. */
  static async getCards() {
    return apiRequest<PaymentCard[]>('/cards');
  }

  /**
   * PATCH /api/banking/cards/:id
   */
  static async updateCard(cardId: string, updates: Partial<PaymentCard>) {
    return apiRequest<PaymentCard>(`/banking/cards/${cardId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    });
  }

  /**
   * POST /api/banking/cards
   */
  static async issueCard(payload: Partial<PaymentCard>) {
    return apiRequest<PaymentCard>('/banking/cards', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  /**
   * GET /api/banking/beneficiaries
   */
  static async getBeneficiaries() {
    const res = await apiRequest<Beneficiary[]>('/banking/beneficiaries');
    if (res.success && res.data) return res;
    return { success: true, data: INITIAL_BENEFICIARIES };
  }

  /**
   * POST /api/banking/beneficiaries
   */
  static async addBeneficiary(payload: Omit<Beneficiary, 'id'>) {
    const res = await apiRequest<Beneficiary>('/banking/beneficiaries', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    if (res.success && res.data) return res;
    const ben: Beneficiary = { ...payload, id: `ben-${Date.now()}` };
    return { success: true, data: ben };
  }

  /**
   * DELETE /api/banking/beneficiaries/:id
   */
  static async deleteBeneficiary(beneficiaryId: string) {
    return apiRequest(`/banking/beneficiaries/${beneficiaryId}`, {
      method: 'DELETE'
    });
  }

  /**
   * GET /api/banking/bills
   */
  static async getBills() {
    const res = await apiRequest<BillPayment[]>('/banking/bills');
    if (res.success && res.data) return res;
    return { success: true, data: INITIAL_BILLS };
  }

  /**
   * POST /api/banking/bills/:id/pay
   */
  static async payBill(billId: string) {
    return apiRequest<Transaction>(`/banking/bills/${billId}/pay`, {
      method: 'POST'
    });
  }

  /**
   * PATCH /api/banking/bills/:id/autopay
   */
  static async toggleAutopay(billId: string, autoPay: boolean) {
    return apiRequest<BillPayment>(`/banking/bills/${billId}/autopay`, {
      method: 'PATCH',
      body: JSON.stringify({ autoPay })
    });
  }

  /**
   * POST /api/banking/bills
   */
  static async addBill(payload: Partial<BillPayment>) {
    return apiRequest<BillPayment>('/banking/bills', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  /**
   * GET /api/banking/goals
   */
  static async getGoals() {
    const res = await apiRequest<SavingsGoal[]>('/banking/goals');
    if (res.success && res.data) return res;
    return { success: true, data: INITIAL_SAVINGS_GOALS };
  }

  /**
   * POST /api/banking/goals
   */
  static async createGoal(payload: Partial<SavingsGoal>) {
    return apiRequest<SavingsGoal>('/banking/goals', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  /**
   * POST /api/banking/goals/:id/deposit
   */
  static async depositToGoal(goalId: string, amount: number) {
    return apiRequest<SavingsGoal>(`/banking/goals/${goalId}/deposit`, {
      method: 'POST',
      body: JSON.stringify({ amount })
    });
  }

  /**
   * GET /api/banking/sessions
   */
  static async getSessions() {
    const res = await apiRequest<UserSession[]>('/banking/sessions');
    if (res.success && res.data) return res;
    return { success: true, data: INITIAL_SESSIONS };
  }

  /**
   * DELETE /api/banking/sessions/:id
   */
  static async revokeSession(sessionId: string) {
    return apiRequest(`/banking/sessions/${sessionId}`, {
      method: 'DELETE'
    });
  }
}
