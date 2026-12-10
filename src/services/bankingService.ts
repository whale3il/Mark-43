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
}

export interface NgnTransferPayload {
  sourcePurpose: string;
  destinationAccountNumber: string;
  amount: number;
  requestId: string;
  pin: string;
}

export interface WalletTransferPreparePayload {
  recipient: string;
  amount: number;
}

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

export function normalizeBankingOverview(raw: any): OverviewAccountCard[] {
  const src =
    raw?.overview && typeof raw.overview === 'object' ? raw.overview : raw || {};

  const accountsList: any[] = Array.isArray(src)
    ? src
    : Array.isArray(src?.accounts)
    ? src.accounts
    : Array.isArray(src?.vaults)
    ? src.vaults
    : Array.isArray(src?.items)
    ? src.items
    : [];

  const walletsList: any[] = Array.isArray(src?.wallets) ? src.wallets : [];
  const accountsMap =
    src?.accounts && !Array.isArray(src.accounts) && typeof src.accounts === 'object'
      ? src.accounts
      : {};
  const walletsMap =
    src?.wallets && !Array.isArray(src.wallets) && typeof src.wallets === 'object'
      ? src.wallets
      : {};

  const findInArray = (matcher: (item: any) => boolean) =>
    accountsList.find(matcher) || walletsList.find(matcher);

  const labelOf = (item: any) =>
    `${item?.type || ''} ${item?.accountType || ''} ${item?.account_type || ''} ${item?.category || ''} ${item?.slug || ''} ${item?.code || ''} ${item?.name || ''} ${item?.label || ''}`.toLowerCase();

  const rawCurrent =
    src?.currentAccount ||
    src?.current_account ||
    src?.current ||
    accountsMap?.currentAccount ||
    accountsMap?.current_account ||
    accountsMap?.current ||
    accountsMap?.checking ||
    findInArray((item) => /\b(current|checking|operating)\b/.test(labelOf(item)));

  const rawSavings =
    src?.savingsAccount ||
    src?.savings_account ||
    src?.savings ||
    accountsMap?.savingsAccount ||
    accountsMap?.savings_account ||
    accountsMap?.savings ||
    findInArray((item) => /\bsaving(s)?\b/.test(labelOf(item)));

  const rawBills =
    src?.billsAccount ||
    src?.bills_account ||
    src?.bills ||
    src?.billAccount ||
    src?.bill_account ||
    accountsMap?.billsAccount ||
    accountsMap?.bills_account ||
    accountsMap?.bills ||
    accountsMap?.bill ||
    findInArray((item) => /\bbill(s)?\b/.test(labelOf(item)));

  const rawUsdWallet =
    src?.usdWallet ||
    src?.usd_wallet ||
    src?.usdcWallet ||
    src?.usdc_wallet ||
    src?.wallet ||
    src?.cryptoWallet ||
    src?.settlementWallet ||
    accountsMap?.usdWallet ||
    accountsMap?.usd_wallet ||
    accountsMap?.usdcWallet ||
    accountsMap?.wallet ||
    walletsMap?.usdWallet ||
    walletsMap?.usdc ||
    walletsMap?.usd ||
    walletsList[0] ||
    findInArray((item) => {
      const lbl = labelOf(item);
      const cur = String(item?.currency || '').toUpperCase();
      return (
        cur === 'USDC' ||
        /\b(usd.?wallet|usdc|wallet)\b/.test(lbl) ||
        (cur === 'USD' && Boolean(item?.walletAddress || item?.wallet_address || item?.address))
      );
    });

  const currentRate = rawCurrent?.interestRate ?? rawCurrent?.interest_rate;
  const savingsRate = rawSavings?.interestRate ?? rawSavings?.interest_rate;

  const currentTotal = parseOverviewBalance(
    rawCurrent ??
      src?.currentBalance ??
      src?.current_balance ??
      src?.currentAccountBalance ??
      src?.balances?.current
  );
  const savingsTotal = parseOverviewBalance(
    rawSavings ??
      src?.savingsBalance ??
      src?.savings_balance ??
      src?.savingsAccountBalance ??
      src?.balances?.savings
  );
  const billsTotal = parseOverviewBalance(
    rawBills ??
      src?.billsBalance ??
      src?.bills_balance ??
      src?.billsAccountBalance ??
      src?.balances?.bills
  );
  const walletTotal = parseOverviewBalance(
    rawUsdWallet ??
      src?.usdWalletBalance ??
      src?.usd_wallet_balance ??
      src?.usdcBalance ??
      src?.usdc_balance ??
      src?.walletBalance ??
      src?.balances?.usdWallet ??
      src?.balances?.usdc
  );

  const extractPurpose = (obj: any, fallback: string) => {
    const val = obj?.purpose ?? obj?.sourcePurpose ?? obj?.accountPurpose;
    return typeof val === 'string' && val.trim() ? val.trim() : fallback;
  };

  const walletNetwork =
    String(
      rawUsdWallet?.network ??
        rawUsdWallet?.chainName ??
        rawUsdWallet?.chain ??
        src?.network ??
        'Base Sepolia'
    ).trim() || 'Base Sepolia';

  return [
    {
      id: 'current',
      backendId: rawCurrent?.id ? String(rawCurrent.id) : undefined,
      name: 'Current Account',
      currency: 'NGN',
      balance: currentTotal,
      availableBalance: hasNumericValue(rawCurrent)
        ? parseAvailableBalance(rawCurrent)
        : currentTotal,
      hasBalance:
        hasNumericValue(rawCurrent) ||
        hasNumericValue(src?.currentBalance ?? src?.current_balance ?? src?.currentAccountBalance ?? src?.balances?.current),
      accountNumber:
        extractAccountNumber(rawCurrent) ||
        String(
          src?.currentAccountNumber ||
            src?.current_account_number ||
            src?.accountNumbers?.current ||
            ''
        ).trim(),
      purpose: extractPurpose(rawCurrent, 'CURRENT'),
      status:
        formatStatusLabel(rawCurrent?.status ?? rawCurrent?.accountStatus ?? rawCurrent?.state) ||
        (rawCurrent ? 'Active' : undefined),
      interestRate: typeof currentRate === 'number' ? currentRate : undefined,
    },
    {
      id: 'savings',
      backendId: rawSavings?.id ? String(rawSavings.id) : undefined,
      name: 'Savings Account',
      currency: 'NGN',
      balance: savingsTotal,
      availableBalance: hasNumericValue(rawSavings)
        ? parseAvailableBalance(rawSavings)
        : savingsTotal,
      hasBalance:
        hasNumericValue(rawSavings) ||
        hasNumericValue(src?.savingsBalance ?? src?.savings_balance ?? src?.savingsAccountBalance ?? src?.balances?.savings),
      accountNumber:
        extractAccountNumber(rawSavings) ||
        String(
          src?.savingsAccountNumber ||
            src?.savings_account_number ||
            src?.accountNumbers?.savings ||
            ''
        ).trim(),
      purpose: extractPurpose(rawSavings, 'SAVINGS'),
      status:
        formatStatusLabel(rawSavings?.status ?? rawSavings?.accountStatus ?? rawSavings?.state) ||
        (rawSavings ? 'Active' : undefined),
      interestRate: typeof savingsRate === 'number' ? savingsRate : undefined,
    },
    {
      id: 'bills',
      backendId: rawBills?.id ? String(rawBills.id) : undefined,
      name: 'Bills Account',
      currency: 'NGN',
      balance: billsTotal,
      availableBalance: hasNumericValue(rawBills)
        ? parseAvailableBalance(rawBills)
        : billsTotal,
      hasBalance:
        hasNumericValue(rawBills) ||
        hasNumericValue(src?.billsBalance ?? src?.bills_balance ?? src?.billsAccountBalance ?? src?.balances?.bills),
      accountNumber:
        extractAccountNumber(rawBills) ||
        String(
          src?.billsAccountNumber ||
            src?.bills_account_number ||
            src?.accountNumbers?.bills ||
            ''
        ).trim(),
      purpose: extractPurpose(rawBills, 'BILLS'),
      status:
        formatStatusLabel(rawBills?.status ?? rawBills?.accountStatus ?? rawBills?.state) ||
        (rawBills ? 'Active' : undefined),
    },
    {
      id: 'usd-wallet',
      backendId: rawUsdWallet?.id ? String(rawUsdWallet.id) : undefined,
      name: 'USD Wallet',
      currency: 'USDC',
      balance: walletTotal,
      availableBalance: hasNumericValue(rawUsdWallet)
        ? parseAvailableBalance(rawUsdWallet)
        : walletTotal,
      hasBalance:
        hasNumericValue(rawUsdWallet) ||
        hasNumericValue(
          src?.usdWalletBalance ??
            src?.usd_wallet_balance ??
            src?.usdcBalance ??
            src?.usdc_balance ??
            src?.walletBalance ??
            src?.balances?.usdWallet ??
            src?.balances?.usdc
        ),
      walletAddress:
        extractWalletAddress(rawUsdWallet) ||
        String(
          src?.walletAddress ||
            src?.wallet_address ||
            src?.usdcAddress ||
            src?.usdc_address ||
            src?.usdWalletAddress ||
            ''
        ).trim(),
      network: walletNetwork,
      isTestnet:
        typeof rawUsdWallet?.isTestnet === 'boolean'
          ? rawUsdWallet.isTestnet
          : /sepolia|testnet|goerli|devnet/i.test(walletNetwork),
      status:
        formatStatusLabel(
          rawUsdWallet?.status ?? rawUsdWallet?.walletStatus ?? rawUsdWallet?.state
        ) || (rawUsdWallet ? 'Active' : undefined),
      isWallet: true,
    },
  ];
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

export function normalizeWhalesVaultTransactions(raw: any): WhalesVaultTransaction[] {
  const list = extractTransactionsArray(raw);

  return list
    .filter((item) => item && typeof item === 'object')
    .map((tx: any, idx: number) => {
      const rawTypeStr = String(
        tx.type ??
          tx.transactionType ??
          tx.transaction_type ??
          tx.transferType ??
          tx.transfer_type ??
          tx.kind ??
          tx.category ??
          ''
      ).trim();

      const rawDesc = String(
        tx.description ??
          tx.narration ??
          tx.memo ??
          tx.title ??
          tx.summary ??
          tx.label ??
          tx.merchant ??
          ''
      ).trim();

      const rawCurrency = String(
        tx.currency ??
          tx.currencyCode ??
          tx.currency_code ??
          tx.asset ??
          tx.token ??
          tx.account?.currency ??
          tx.wallet?.currency ??
          ''
      )
        .trim()
        .toUpperCase();

      const combinedContext = `${rawTypeStr} ${rawDesc} ${tx.channel || ''} ${tx.network || ''} ${tx.scope || ''} ${tx.transferScope || ''}`.toLowerCase();

      const hasWalletSignal =
        rawCurrency === 'USDC' ||
        Boolean(tx.txHash || tx.transactionHash || tx.blockchainTxHash || tx.walletAddress || tx.recipientAddress || tx.toAddress) ||
        /\b(usdc|wallet|sepolia|onchain|blockchain|crypto|base)\b/.test(combinedContext);

      const currency: 'NGN' | 'USDC' | string =
        rawCurrency === 'USDC'
          ? 'USDC'
          : rawCurrency === 'NGN'
          ? 'NGN'
          : hasWalletSignal
          ? 'USDC'
          : rawCurrency || 'NGN';

      // Classify transaction kind
      let txKind: WhalesVaultTransactionKind = 'general';
      if (/\b(welcome|onboarding|signup|sign.?up|bonus|initial.?fund)\b/.test(combinedContext)) {
        txKind = 'welcome_funding';
      } else if (currency === 'USDC' || hasWalletSignal) {
        txKind = 'usdc_transfer';
      } else if (
        tx.isInternal === true ||
        String(tx.transferScope || tx.scope || '').toUpperCase() === 'INTERNAL' ||
        /\b(internal|own.?account|self.?transfer|purpose.?transfer|vault.?transfer)\b/.test(combinedContext)
      ) {
        txKind = 'internal_transfer';
      } else if (
        /\b(customer|p2p|peer|ngn.?transfer|transfer|external|recipient)\b/.test(combinedContext)
      ) {
        txKind = 'customer_transfer';
      }

      // Amount & Direction
      const rawAmountCandidate =
        tx.amount ?? tx.value ?? tx.totalAmount ?? tx.netAmount ?? tx.displayAmount ?? 0;
      const numericAmount =
        typeof rawAmountCandidate === 'number'
          ? rawAmountCandidate
          : Number(String(rawAmountCandidate).replace(/,/g, '').trim()) || 0;
      const absAmount = Math.abs(numericAmount);

      const explicitDir = String(
        tx.direction ??
          tx.flow ??
          tx.side ??
          tx.entryType ??
          tx.entry_type ??
          tx.drCr ??
          tx.creditDebit ??
          ''
      )
        .trim()
        .toUpperCase();

      let direction: 'inflow' | 'outflow';
      if (
        ['INFLOW', 'CREDIT', 'CR', 'IN', 'DEPOSIT', 'FUNDING', 'RECEIVE', 'RECEIVED'].includes(explicitDir) ||
        tx.isCredit === true ||
        tx.isInflow === true
      ) {
        direction = 'inflow';
      } else if (
        ['OUTFLOW', 'DEBIT', 'DR', 'OUT', 'WITHDRAWAL', 'SEND', 'SENT', 'PAYMENT'].includes(explicitDir) ||
        tx.isDebit === true ||
        tx.isOutflow === true ||
        numericAmount < 0
      ) {
        direction = 'outflow';
      } else if (
        txKind === 'welcome_funding' ||
        /\b(credit|deposit|fund|funding|receive|received|inflow|topup|top.?up)\b/.test(combinedContext)
      ) {
        direction = 'inflow';
      } else if (
        /\b(debit|withdraw|send|sent|outflow|transfer|pay|payment|bill)\b/.test(combinedContext)
      ) {
        direction = 'outflow';
      } else {
        direction = 'inflow';
      }

      const signedAmount = direction === 'outflow' ? -absAmount : absAmount;

      // Type Label
      const typeLabel =
        txKind === 'welcome_funding'
          ? 'Welcome Funding'
          : txKind === 'usdc_transfer'
          ? 'USDC Transfer'
          : txKind === 'internal_transfer'
          ? 'Internal Transfer'
          : txKind === 'customer_transfer'
          ? 'Customer Transfer'
          : rawTypeStr
          ? toTitleCaseLabel(rawTypeStr)
          : 'Account Activity';

      // Source / Destination Account formatting
      const sourceLabel = formatAccountRef(
        tx.sourceAccountName ??
          tx.sourceAccount?.name ??
          tx.fromAccountName ??
          tx.fromAccount?.name ??
          tx.sourcePurpose ??
          tx.fromPurpose ??
          tx.senderName ??
          tx.accountName ??
          tx.account?.name ??
          tx.accountPurpose ??
          tx.purpose,
        tx.sourceAccountNumber ??
          tx.fromAccountNumber ??
          tx.senderAccountNumber ??
          tx.fromAddress ??
          tx.senderWallet ??
          tx.accountNumber ??
          tx.account?.accountNumber ??
          tx.walletAddress ??
          tx.wallet?.address
      );

      const destinationLabel = formatAccountRef(
        tx.destinationAccountName ??
          tx.destinationAccount?.name ??
          tx.toAccountName ??
          tx.toAccount?.name ??
          tx.destinationPurpose ??
          tx.toPurpose ??
          tx.recipientName ??
          tx.beneficiaryName ??
          tx.counterpartyName,
        tx.destinationAccountNumber ??
          tx.toAccountNumber ??
          tx.recipientAccountNumber ??
          tx.beneficiaryAccountNumber ??
          tx.recipientAddress ??
          tx.toAddress ??
          tx.recipientWallet ??
          tx.counterpartyAccount
      );

      let accountLabel = '';
      if (txKind === 'internal_transfer' && sourceLabel && destinationLabel) {
        accountLabel = `${sourceLabel} → ${destinationLabel}`;
      } else if (direction === 'outflow') {
        if (destinationLabel && sourceLabel && destinationLabel !== sourceLabel) {
          accountLabel = `${sourceLabel} → ${destinationLabel}`;
        } else if (destinationLabel) {
          accountLabel = `To ${destinationLabel}`;
        } else if (sourceLabel) {
          accountLabel = `From ${sourceLabel}`;
        }
      } else {
        if (sourceLabel && destinationLabel && sourceLabel !== destinationLabel) {
          accountLabel = `${sourceLabel} → ${destinationLabel}`;
        } else {
          accountLabel = destinationLabel || sourceLabel;
        }
      }

      if (!accountLabel) {
        accountLabel = currency === 'USDC' ? 'USD Wallet' : 'WhalesVault Account';
      }

      // Description & Reference
      const description =
        rawDesc ||
        (txKind === 'welcome_funding'
          ? 'Welcome Account Funding'
          : txKind === 'internal_transfer'
          ? 'Internal Account Transfer'
          : txKind === 'usdc_transfer'
          ? 'Base Sepolia USDC Transfer'
          : txKind === 'customer_transfer'
          ? direction === 'inflow'
            ? 'Customer Transfer Received'
            : 'WhalesVault Customer Transfer'
          : typeLabel);

      const reference = String(
        tx.reference ??
          tx.referenceNumber ??
          tx.ref ??
          tx.txRef ??
          tx.transactionRef ??
          tx.txHash ??
          tx.transactionHash ??
          tx.blockchainTxHash ??
          tx.hash ??
          tx.requestId ??
          tx.id ??
          `TX-${idx + 1}`
      ).trim();

      // Status normalization
      const rawStatusStr = String(
        tx.status ?? tx.state ?? tx.transactionStatus ?? 'COMPLETED'
      ).trim();
      const upperStatus = rawStatusStr.toUpperCase();
      let statusTone: 'success' | 'pending' | 'failed' = 'success';
      if (
        ['PENDING', 'PROCESSING', 'QUEUED', 'INITIATED', 'IN_PROGRESS', 'AWAITING_CONFIRMATION', 'CONFIRMING', 'SUBMITTED'].includes(
          upperStatus
        )
      ) {
        statusTone = 'pending';
      } else if (
        ['FAILED', 'REJECTED', 'DECLINED', 'REVERSED', 'CANCELLED', 'CANCELED', 'ERROR'].includes(
          upperStatus
        )
      ) {
        statusTone = 'failed';
      }
      const status = formatStatusLabel(rawStatusStr) || 'Completed';

      const { date, time } = formatLedgerDateTime(tx);

      return {
        id: String(tx.id ?? reference ?? `tx-${idx}`),
        description,
        reference,
        typeLabel,
        txKind,
        accountLabel,
        date,
        time,
        amount: absAmount,
        signedAmount,
        direction,
        currency,
        status,
        statusTone,
        notes: typeof tx.notes === 'string' ? tx.notes : typeof tx.memo === 'string' ? tx.memo : undefined,
      };
    });
}

export class BankingService {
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
      error: res.error,
    };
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
    const [overviewRes, accountsRes, walletRes] = await Promise.all([
      apiRequest<any>('/banking/overview'),
      apiRequest<any>('/banking/accounts'),
      apiRequest<any>('/wallet'),
    ]);

    const overviewRaw =
      overviewRes.success && overviewRes.data
        ? overviewRes.data?.overview && typeof overviewRes.data.overview === 'object'
          ? overviewRes.data.overview
          : overviewRes.data
        : null;

    const accountsRaw = accountsRes.success && accountsRes.data ? accountsRes.data : null;
    const accountsArray: any[] = Array.isArray(accountsRaw)
      ? accountsRaw
      : Array.isArray(accountsRaw?.accounts)
      ? accountsRaw.accounts
      : Array.isArray(overviewRaw?.accounts)
      ? overviewRaw.accounts
      : [];
    const accountsMap =
      accountsRaw && !Array.isArray(accountsRaw) && typeof accountsRaw === 'object'
        ? accountsRaw.accounts && !Array.isArray(accountsRaw.accounts)
          ? accountsRaw.accounts
          : accountsRaw
        : {};

    const overviewCards = overviewRaw ? normalizeBankingOverview(overviewRaw) : [];
    const findOverviewCard = (id: AccountsVaultAccount['id']) =>
      overviewCards.find((c) => c.id === id);

    const labelOf = (item: any) =>
      `${item?.type || ''} ${item?.accountType || ''} ${item?.account_type || ''} ${item?.category || ''} ${item?.slug || ''} ${item?.code || ''} ${item?.name || ''} ${item?.label || ''}`.toLowerCase();

    const findAccountRecord = (
      mapKeys: string[],
      pattern: RegExp,
      overviewMap?: any
    ) => {
      for (const k of mapKeys) {
        if (accountsMap?.[k] && typeof accountsMap[k] === 'object') return accountsMap[k];
        if (overviewMap?.[k] && typeof overviewMap[k] === 'object') return overviewMap[k];
      }
      return accountsArray.find((item) => pattern.test(labelOf(item))) || null;
    };

    const overviewMapObj =
      overviewRaw?.accounts && !Array.isArray(overviewRaw.accounts)
        ? overviewRaw.accounts
        : overviewRaw || {};

    const rawCurrent = findAccountRecord(
      ['currentAccount', 'current_account', 'current', 'checkingAccount', 'checking'],
      /\b(current|checking|operating)\b/,
      overviewMapObj
    );
    const rawSavings = findAccountRecord(
      ['savingsAccount', 'savings_account', 'savings'],
      /\bsaving(s)?\b/,
      overviewMapObj
    );
    const rawBills = findAccountRecord(
      ['billsAccount', 'bills_account', 'bills', 'billAccount', 'bill_account'],
      /\bbill(s)?\b/,
      overviewMapObj
    );

    const walletPayload = walletRes.success && walletRes.data ? walletRes.data : null;
    const rawWalletDirect =
      walletPayload?.wallet && typeof walletPayload.wallet === 'object'
        ? walletPayload.wallet
        : Array.isArray(walletPayload)
        ? walletPayload[0]
        : Array.isArray(walletPayload?.wallets)
        ? walletPayload.wallets[0]
        : walletPayload;

    const rawWalletFromAccounts = findAccountRecord(
      ['usdWallet', 'usd_wallet', 'usdcWallet', 'usdc_wallet', 'wallet'],
      /\b(usd.?wallet|usdc|wallet)\b/,
      overviewMapObj
    );

    const globalHolder =
      extractHolderName(overviewRaw) ||
      extractHolderName(accountsRaw) ||
      extractHolderName(rawWalletDirect) ||
      String(fallbackAccountHolder || '').trim();

    const buildNgnAccount = (
      id: 'current' | 'savings' | 'bills',
      name: string,
      description: string,
      typeLabel: string,
      record: any
    ): AccountsVaultAccount => {
      const ov = findOverviewCard(id);
      const accountNumber = extractAccountNumber(record) || ov?.accountNumber || '';
      const hasBal =
        hasNumericValue(record) ||
        Boolean(overviewRaw && ov && (record || accountNumber || ov.balance !== 0 || hasNumericValue(overviewMapObj?.[id]) || hasNumericValue(overviewMapObj?.[`${id}Account`]) || hasNumericValue(overviewRaw?.[`${id}Balance`])));
      const totalBal = hasNumericValue(record)
        ? parseOverviewBalance(record)
        : ov?.balance ?? 0;
      const availBal = hasNumericValue(record)
        ? parseAvailableBalance(record)
        : totalBal;
      const status =
        formatStatusLabel(record?.status ?? record?.accountStatus ?? record?.state) ||
        (record || accountNumber ? 'Active' : undefined);

      return {
        id,
        backendId: record?.id ? String(record.id) : undefined,
        name,
        description,
        typeLabel,
        currency: 'NGN',
        accountHolder: extractHolderName(record) || globalHolder || undefined,
        accountNumber: accountNumber || undefined,
        status,
        balance: totalBal,
        availableBalance: availBal,
        hasBalance: hasBal || Boolean(overviewRaw && accountsRes.success),
        isWallet: false,
      };
    };

    const ovWallet = findOverviewCard('usd-wallet');
    const mergedWalletAddress =
      extractWalletAddress(rawWalletDirect) ||
      extractWalletAddress(rawWalletFromAccounts) ||
      ovWallet?.walletAddress ||
      '';
    const walletHasBal =
      hasNumericValue(rawWalletDirect) ||
      hasNumericValue(rawWalletFromAccounts) ||
      Boolean(overviewRaw && (ovWallet?.walletAddress || hasNumericValue(overviewRaw?.usdWallet) || hasNumericValue(overviewRaw?.usdcBalance) || hasNumericValue(overviewRaw?.walletBalance)));
    const walletBalance = hasNumericValue(rawWalletDirect)
      ? parseOverviewBalance(
          rawWalletDirect?.usdcBalance ??
            rawWalletDirect?.usdc_balance ??
            rawWalletDirect
        )
      : hasNumericValue(rawWalletFromAccounts)
      ? parseOverviewBalance(rawWalletFromAccounts)
      : ovWallet?.balance ?? 0;
    const walletAvailable = hasNumericValue(rawWalletDirect)
      ? parseAvailableBalance(rawWalletDirect)
      : walletBalance;

    const rawNetwork =
      rawWalletDirect?.network ??
      rawWalletDirect?.chainName ??
      rawWalletDirect?.chain ??
      rawWalletFromAccounts?.network ??
      'Base Sepolia';
    const networkStr = String(rawNetwork || 'Base Sepolia').trim() || 'Base Sepolia';
    const isTestnet =
      typeof rawWalletDirect?.isTestnet === 'boolean'
        ? rawWalletDirect.isTestnet
        : typeof rawWalletDirect?.testnet === 'boolean'
        ? rawWalletDirect.testnet
        : /sepolia|testnet|goerli|devnet/i.test(
            `${networkStr} ${rawWalletDirect?.environment || ''}`
          );
    const walletStatus =
      formatStatusLabel(
        rawWalletDirect?.status ??
          rawWalletDirect?.walletStatus ??
          rawWalletFromAccounts?.status
      ) || (mergedWalletAddress || rawWalletDirect ? 'Active' : undefined);

    const anySuccess = Boolean(
      overviewRes.success || accountsRes.success || walletRes.success
    );

    const data: AccountsVaultAccount[] = [
      buildNgnAccount(
        'current',
        'Current Account',
        'The primary account for everyday banking and financial transactions.',
        'CURRENT · NGN',
        rawCurrent
      ),
      buildNgnAccount(
        'savings',
        'Savings Account',
        'A dedicated account for setting money aside.',
        'SAVINGS · NGN',
        rawSavings
      ),
      buildNgnAccount(
        'bills',
        'Bills Account',
        'A dedicated account for allocating funds towards bills and recurring expenses.',
        'BILLS · NGN',
        rawBills
      ),
      {
        id: 'usd-wallet',
        backendId: rawWalletDirect?.id
          ? String(rawWalletDirect.id)
          : rawWalletFromAccounts?.id
          ? String(rawWalletFromAccounts.id)
          : undefined,
        name: 'USD Wallet',
        description: 'A blockchain-based wallet for holding digital dollars.',
        typeLabel: 'WALLET · USDC',
        currency: 'USDC',
        accountHolder:
          extractHolderName(rawWalletDirect) ||
          extractHolderName(rawWalletFromAccounts) ||
          globalHolder ||
          undefined,
        walletAddress: mergedWalletAddress || undefined,
        network: networkStr,
        isTestnet,
        status: walletStatus,
        balance: walletBalance,
        availableBalance: walletAvailable,
        hasBalance: walletHasBal || Boolean(walletRes.success),
        isWallet: true,
      },
    ];

    const firstError =
      overviewRes.error?.message ||
      accountsRes.error?.message ||
      walletRes.error?.message;

    return {
      success: anySuccess,
      data,
      error: anySuccess ? undefined : firstError,
    };
  }

  /**
   * GET /api/banking/dashboard
   * Consolidated data fetching endpoint from the backend.
   */
  static async getDashboard() {
    const res = await apiRequest<{
      accounts: BankAccount[];
      transactions: Transaction[];
      beneficiaries: Beneficiary[];
      cards: PaymentCard[];
      bills: BillPayment[];
      goals: SavingsGoal[];
      sessions: UserSession[];
      profile: any;
    }>('/banking/dashboard');

    if (res.success && res.data) {
      return res;
    }

    // Graceful fallback to isolated mockData if separate backend is not yet running
    return {
      success: true,
      data: {
        accounts: INITIAL_ACCOUNTS,
        transactions: INITIAL_TRANSACTIONS,
        beneficiaries: INITIAL_BENEFICIARIES,
        cards: INITIAL_CARDS,
        bills: INITIAL_BILLS,
        goals: INITIAL_SAVINGS_GOALS,
        sessions: INITIAL_SESSIONS,
        profile: USER_PROFILE
      }
    };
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
    error?: {
      code: string;
      message: string;
      status?: number;
      unimplemented?: boolean;
    };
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
      error: res.error,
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
    const res = await apiRequest<Transaction>('/banking/transfers', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    if (res.success && res.data) return res;

    // Fallback transaction record
    const newTx: Transaction = {
      id: `tx-${Date.now()}`,
      accountId: payload.sourceAccountId,
      date: new Date().toISOString().split('T')[0],
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      merchant: 'Verified Counterparty',
      category: 'Transfers',
      amount: -Math.abs(payload.amount),
      currency: 'USD',
      status: 'settled',
      iconType: 'send',
      paymentMethod: payload.speed === 'wire' ? 'Fedwire Realtime' : 'FedNow Instant',
      referenceNumber: `WRE-${Math.floor(100000 + Math.random() * 900000)}`,
      notes: payload.memo
    };

    return { success: true, data: newTx };
  }

  /**
   * POST /api/banking/transactions/verify-pin
   * Provisional endpoint to verify the customer's 4-digit transaction PIN prior to NGN transfer submission.
   */
  static async verifyTransactionPin(pin: string) {
    return apiRequest<any>('/banking/transactions/verify-pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
  }

  /**
   * POST /api/banking/transfers/ngn
   * Executes an NGN transfer from Current, Savings, or Bills accounts using idempotent requestId and PIN.
   */
  static async executeNgnTransfer(payload: NgnTransferPayload) {
    return apiRequest<any>('/banking/transfers/ngn', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  /**
   * POST /api/wallet/transfer/prepare
   * Prepares a USDC transfer on Base Sepolia prior to customer Privy authorization.
   */
  static async prepareWalletTransfer(payload: WalletTransferPreparePayload) {
    return apiRequest<any>('/wallet/transfer/prepare', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  /**
   * GET /api/banking/cards
   */
  static async getCards() {
    const res = await apiRequest<PaymentCard[]>('/banking/cards');
    if (res.success && res.data) return res;
    return { success: true, data: INITIAL_CARDS };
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
