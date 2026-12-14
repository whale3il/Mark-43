import React, { useState, useEffect } from 'react';
import {
  Plus,
  Copy,
  Check,
  Wallet,
  Landmark
} from 'lucide-react';
import { BankAccount, Transaction, CurrencyCode } from '../types/banking';
import {
  AccountsVaultAccount,
  BankingService,
  WhalesVaultTransaction,
} from '../services/bankingService';

interface AccountsViewProps {
  /** Controlled selection from the URL (/accounts/:accountId). Falls back to local state when not provided. */
  selectedAccountId?: string | null;
  onSelectAccount?: (accountId: string) => void;
  accounts: BankAccount[];
  transactions: Transaction[];
  maskBalance: boolean;
  currency: CurrencyCode;
  accountHolderName?: string;
  onOpenTransfer: (accountId?: AccountsVaultAccount['id']) => void;
  onOpenNewVaultModal: () => void;
  onSelectTransaction: (tx: Transaction) => void;
  theme?: 'dark' | 'light';
}

const INITIAL_ACCOUNTS_PLACEHOLDERS: AccountsVaultAccount[] = [
  {
    id: 'current',
    name: 'Current Account',
    description: 'The primary account for everyday banking and financial transactions.',
    typeLabel: 'CURRENT · NGN',
    currency: 'NGN',
    balance: 0,
    availableBalance: 0,
    hasBalance: false,
    isWallet: false,
  },
  {
    id: 'savings',
    name: 'Savings Account',
    description: 'A dedicated account for setting money aside.',
    typeLabel: 'SAVINGS · NGN',
    currency: 'NGN',
    balance: 0,
    availableBalance: 0,
    hasBalance: false,
    isWallet: false,
  },
  {
    id: 'bills',
    name: 'Bills Account',
    description: 'A dedicated account for allocating funds towards bills and recurring expenses.',
    typeLabel: 'BILLS · NGN',
    currency: 'NGN',
    balance: 0,
    availableBalance: 0,
    hasBalance: false,
    isWallet: false,
  },
  {
    id: 'usd-wallet',
    name: 'USD Wallet',
    description: 'A blockchain-based wallet for holding digital dollars.',
    typeLabel: 'WALLET · USDC',
    currency: 'USDC',
    network: 'Base Sepolia',
    isTestnet: true,
    balance: 0,
    availableBalance: 0,
    hasBalance: false,
    isWallet: true,
  },
];

export const AccountsView: React.FC<AccountsViewProps> = ({
  transactions,
  maskBalance,
  accountHolderName,
  onOpenTransfer,
  onOpenNewVaultModal,
  onSelectTransaction,
  selectedAccountId: controlledAccountId,
  onSelectAccount,
  theme = 'dark'
}) => {
  const isLight = theme === 'light';
  const [vaultAccounts, setVaultAccounts] = useState<AccountsVaultAccount[]>(
    INITIAL_ACCOUNTS_PLACEHOLDERS
  );
  const [localAccountId, setLocalAccountId] =
    useState<AccountsVaultAccount['id']>('current');
  const selectedAccountId = (controlledAccountId ?? localAccountId) as AccountsVaultAccount['id'];
  const setSelectedAccountId = (id: AccountsVaultAccount['id']) => {
    setLocalAccountId(id);
    onSelectAccount?.(id);
  };
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Real transaction history (GET /api/banking/transactions); replaces the mock prop.
  const [ledgerTransactions, setLedgerTransactions] = useState<WhalesVaultTransaction[]>([]);

  useEffect(() => {
    let active = true;
    BankingService.getTransactions()
      .then((res) => {
        if (active && res.success) setLedgerTransactions(res.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setLoadError(null);

    BankingService.getAccountsAndVaults(accountHolderName)
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res.data) && res.data.length > 0) {
          setVaultAccounts(res.data);
        }
        if (!res.success && res.error) {
          setLoadError(res.error);
        }
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err?.message || 'Unable to load account details.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [accountHolderName]);

  const selectedAccount =
    vaultAccounts.find((a) => a.id === selectedAccountId) || vaultAccounts[0];

  // A record belongs to this account when its account label names it (NGN: by account number;
  // USD Wallet: all USDC records).
  const accountTransactions = ledgerTransactions.filter((t) =>
    selectedAccount.isWallet
      ? t.currency === 'USDC' || t.accountLabel === 'USD Wallet'
      : Boolean(selectedAccount.accountNumber) &&
        t.accountLabel.includes(selectedAccount.accountNumber as string)
  );

  const toReceiptTransaction = (tx: WhalesVaultTransaction): Transaction => ({
    id: tx.id,
    accountId: tx.accountLabel,
    date: tx.date,
    time: tx.time,
    merchant: tx.description,
    category: tx.txKind === 'welcome_funding' ? 'Income & Dividends' : 'Transfers',
    amount: tx.signedAmount,
    currency: tx.currency === 'USDC' ? 'USD' : (tx.currency as CurrencyCode),
    status: tx.statusTone === 'success' ? 'settled' : 'pending',
    assetLabel: tx.currency,
    statusLabel: tx.status,
    iconType: tx.txKind,
    paymentMethod: `${tx.typeLabel} · ${tx.accountLabel}`,
    referenceNumber: tx.reference,
    notes: tx.notes,
  });

  const copyField = (val: string | undefined, key: string) => {
    if (!val) return;
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const formatAmount = (
    num: number,
    cur: CurrencyCode | 'USDC' = 'NGN',
    hasBalance = true
  ) => {
    if (maskBalance) return '••••••';
    if (!hasBalance) return '—';
    if (cur === 'USDC') {
      return `${num.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} USDC`;
    }
    const symbol =
      cur === 'EUR'
        ? '€'
        : cur === 'GBP'
        ? '£'
        : cur === 'CHF'
        ? 'CHF '
        : cur === 'NGN'
        ? '₦'
        : '$';
    return `${symbol}${num.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const formatCardIdentifier = (acc: AccountsVaultAccount) => {
    if (acc.isWallet) {
      if (!acc.walletAddress) return '—';
      if (acc.walletAddress.length <= 14) return acc.walletAddress;
      return `${acc.walletAddress.slice(0, 6)}...${acc.walletAddress.slice(-4)}`;
    }
    if (!acc.accountNumber) return '—';
    return `•••• ${acc.accountNumber.slice(-4)}`;
  };

  const getAccountNumberLabel = (id: AccountsVaultAccount['id']) => {
    if (id === 'savings') return 'Savings Account Number';
    if (id === 'bills') return 'Bills Account Number';
    return 'Account Number';
  };

  const getPrimaryBalanceLabel = (id: AccountsVaultAccount['id']) => {
    if (id === 'savings') return 'Total Savings Balance';
    if (id === 'bills') return 'Allocated Balance';
    if (id === 'usd-wallet') return 'USDC Balance';
    return 'Total Balance';
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Header and New Account Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1
            className={`text-xl font-bold tracking-tight font-sans ${
              isLight ? 'text-slate-900' : 'text-neutral-100'
            }`}
          >
            Accounts & Structured Vaults
          </h1>
          <p
            className={`text-xs mt-0.5 ${
              isLight ? 'text-slate-500' : 'text-neutral-400'
            }`}
          >
            NGN accounts and Base Sepolia USDC wallet
          </p>
        </div>

        <button
          onClick={onOpenNewVaultModal}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors ${
            isLight
              ? 'bg-white border border-slate-200 text-slate-800 hover:bg-slate-50 shadow-xs'
              : 'bg-neutral-900 border border-neutral-800 text-neutral-200 hover:bg-neutral-850 hover:text-white'
          }`}
        >
          <Plus className="w-3.5 h-3.5 text-emerald-500" />
          <span>Open Structured Vault</span>
        </button>
      </div>

      {loadError && !isLoading && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            isLight
              ? 'border-amber-200 bg-amber-50 text-amber-800'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
          }`}
        >
          Unable to refresh account data from backend ({loadError}).
        </div>
      )}

      {/* Account Selector Tabs / Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {vaultAccounts.map((acc) => {
          const isSelected = acc.id === selectedAccountId;
          return (
            <button
              key={acc.id}
              onClick={() => setSelectedAccountId(acc.id)}
              className={`p-4 rounded-xl border text-left transition-all relative ${
                isSelected
                  ? isLight
                    ? 'border-emerald-600 bg-emerald-50/50 shadow-sm ring-1 ring-emerald-500/20'
                    : 'border-emerald-500/50 bg-neutral-900/90 shadow-md ring-1 ring-emerald-500/20'
                  : isLight
                  ? 'border-slate-200 bg-white hover:bg-slate-50/60 hover:border-slate-300 shadow-xs'
                  : 'border-neutral-800/80 bg-neutral-900/40 hover:bg-neutral-900/70 hover:border-neutral-700'
              }`}
            >
              <div
                className={`flex items-center justify-between text-xs mb-2 ${
                  isLight ? 'text-slate-500' : 'text-neutral-400'
                }`}
              >
                <span className="font-mono uppercase text-[10px]">
                  {acc.typeLabel}
                </span>
                {acc.isWallet && acc.isTestnet !== false && (
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                      isLight
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                    }`}
                  >
                    Testnet
                  </span>
                )}
              </div>
              <div
                className={`text-xs font-semibold truncate ${
                  isLight ? 'text-slate-800' : 'text-neutral-200'
                }`}
              >
                {acc.name} ({acc.currency})
              </div>
              <div
                className={`mt-2 text-lg font-bold font-sans tabular-nums ${
                  isLight ? 'text-slate-900' : 'text-neutral-100'
                }`}
              >
                {isLoading && !acc.hasBalance
                  ? '...'
                  : formatAmount(acc.balance, acc.currency, acc.hasBalance)}
              </div>
              <div className="flex items-center justify-between mt-2 gap-2">
                <span
                  className={`text-[10px] font-mono truncate ${
                    isLight ? 'text-slate-400' : 'text-neutral-500'
                  }`}
                >
                  {formatCardIdentifier(acc)}
                </span>
                {acc.isWallet ? (
                  <span className="text-[9px] font-mono text-emerald-600 dark:text-emerald-400 px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 shrink-0">
                    {acc.network || 'Base Sepolia'}
                  </span>
                ) : (
                  acc.status && (
                    <span
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${
                        isLight
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-neutral-800/80 text-neutral-300 border-neutral-700'
                      }`}
                    >
                      {acc.status}
                    </span>
                  )
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Detailed Account / Wallet Inspection */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Account Specification & Activity */}
        <div
          className={`lg:col-span-2 rounded-2xl border p-6 space-y-6 ${
            isLight
              ? 'border-slate-200 bg-white shadow-xs'
              : 'border-neutral-800 bg-neutral-900/50'
          }`}
        >
          <div
            className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b ${
              isLight ? 'border-slate-100' : 'border-neutral-800'
            }`}
          >
            <div>
              <div className="text-xs font-mono text-emerald-600 dark:text-emerald-400 uppercase tracking-wider font-semibold">
                {selectedAccount.isWallet
                  ? 'Active Wallet Inspection'
                  : 'Active Account Inspection'}
              </div>
              <h2
                className={`text-lg font-bold mt-1 ${
                  isLight ? 'text-slate-900' : 'text-neutral-100'
                }`}
              >
                {selectedAccount.name} ({selectedAccount.currency})
              </h2>
              <p
                className={`text-xs mt-1 ${
                  isLight ? 'text-slate-500' : 'text-neutral-400'
                }`}
              >
                {selectedAccount.description}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => onOpenTransfer(selectedAccount.id)}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-500 text-neutral-950 font-medium text-xs hover:bg-emerald-400 transition-colors shadow-sm"
              >
                {selectedAccount.isWallet
                  ? 'Transfer from this Wallet'
                  : 'Transfer from this Account'}
              </button>
            </div>
          </div>

          {/* Account / Wallet Coordinates Grid */}
          {!selectedAccount.isWallet ? (
            <div>
              <div
                className={`text-xs font-semibold mb-3 ${
                  isLight ? 'text-slate-700' : 'text-neutral-300'
                }`}
              >
                Account Details
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div
                  className={`p-3 rounded-xl border flex items-center justify-between ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950/70 border-neutral-800/80'
                  }`}
                >
                  <div className="min-w-0">
                    <div
                      className={`text-[10px] font-mono uppercase ${
                        isLight ? 'text-slate-500' : 'text-neutral-500'
                      }`}
                    >
                      Account Holder
                    </div>
                    <div
                      className={`font-mono mt-0.5 truncate ${
                        isLight
                          ? 'text-slate-900 font-semibold'
                          : 'text-neutral-200'
                      }`}
                    >
                      {selectedAccount.accountHolder || '—'}
                    </div>
                  </div>
                </div>

                <div
                  className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950/70 border-neutral-800/80'
                  }`}
                >
                  <div className="min-w-0">
                    <div
                      className={`text-[10px] font-mono uppercase ${
                        isLight ? 'text-slate-500' : 'text-neutral-500'
                      }`}
                    >
                      {getAccountNumberLabel(selectedAccount.id)}
                    </div>
                    <div
                      className={`font-mono mt-0.5 truncate ${
                        isLight
                          ? 'text-slate-900 font-semibold'
                          : 'text-neutral-200'
                      }`}
                    >
                      {selectedAccount.accountNumber || '—'}
                    </div>
                  </div>
                  {selectedAccount.accountNumber && (
                    <button
                      onClick={() =>
                        copyField(selectedAccount.accountNumber, 'acc-num')
                      }
                      aria-label={`Copy ${getAccountNumberLabel(
                        selectedAccount.id
                      )}`}
                      className={`p-1.5 transition-colors shrink-0 ${
                        isLight
                          ? 'text-slate-400 hover:text-slate-700'
                          : 'text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      {copiedKey === 'acc-num' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>

                <div
                  className={`p-3 rounded-xl border flex items-center justify-between ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950/70 border-neutral-800/80'
                  }`}
                >
                  <div>
                    <div
                      className={`text-[10px] font-mono uppercase ${
                        isLight ? 'text-slate-500' : 'text-neutral-500'
                      }`}
                    >
                      Currency
                    </div>
                    <div
                      className={`font-mono mt-0.5 ${
                        isLight
                          ? 'text-slate-900 font-semibold'
                          : 'text-neutral-200'
                      }`}
                    >
                      {selectedAccount.currency}
                    </div>
                  </div>
                </div>

                <div
                  className={`p-3 rounded-xl border flex items-center justify-between ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950/70 border-neutral-800/80'
                  }`}
                >
                  <div>
                    <div
                      className={`text-[10px] font-mono uppercase ${
                        isLight ? 'text-slate-500' : 'text-neutral-500'
                      }`}
                    >
                      Account Status
                    </div>
                    <div
                      className={`font-mono mt-0.5 ${
                        isLight
                          ? 'text-slate-900 font-semibold'
                          : 'text-neutral-200'
                      }`}
                    >
                      {selectedAccount.status || '—'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div
                className={`text-xs font-semibold ${
                  isLight ? 'text-slate-700' : 'text-neutral-300'
                }`}
              >
                Wallet Details
              </div>

              <div
                className={`p-4 rounded-xl border transition-all ${
                  isLight
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-emerald-500/10 border-emerald-500/30'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-[10px] font-mono uppercase font-bold px-2 py-0.5 rounded-full ${
                        isLight
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-emerald-500/20 text-emerald-400'
                      }`}
                    >
                      Wallet Address
                    </span>
                    <span
                      className={`text-[10px] font-mono uppercase font-semibold px-2 py-0.5 rounded-full border ${
                        isLight
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {selectedAccount.isTestnet === false
                        ? 'Mainnet'
                        : 'Testnet'}
                    </span>
                  </div>
                  {selectedAccount.walletAddress && (
                    <button
                      onClick={() =>
                        copyField(selectedAccount.walletAddress, 'usd-wallet')
                      }
                      className={`self-start sm:self-auto flex items-center gap-1.5 text-[11px] font-medium font-mono px-2.5 py-1 rounded-lg transition-colors ${
                        isLight
                          ? 'bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-200 shadow-2xs'
                          : 'bg-neutral-900 hover:bg-neutral-850 text-emerald-400 border border-emerald-500/30 shadow-xs'
                      }`}
                    >
                      {copiedKey === 'usd-wallet' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                          <span>Copied Address</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Wallet Address</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
                <div
                  className={`font-mono text-xs break-all select-all font-semibold ${
                    isLight ? 'text-slate-900' : 'text-neutral-100'
                  }`}
                >
                  {selectedAccount.walletAddress || '—'}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div
                  className={`p-3 rounded-xl border flex items-center justify-between ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950/70 border-neutral-800/80'
                  }`}
                >
                  <div>
                    <div
                      className={`text-[10px] font-mono uppercase ${
                        isLight ? 'text-slate-500' : 'text-neutral-500'
                      }`}
                    >
                      Network
                    </div>
                    <div
                      className={`font-mono mt-0.5 ${
                        isLight
                          ? 'text-slate-900 font-semibold'
                          : 'text-neutral-200'
                      }`}
                    >
                      {selectedAccount.network || 'Base Sepolia'}
                    </div>
                  </div>
                </div>

                <div
                  className={`p-3 rounded-xl border flex items-center justify-between ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950/70 border-neutral-800/80'
                  }`}
                >
                  <div>
                    <div
                      className={`text-[10px] font-mono uppercase ${
                        isLight ? 'text-slate-500' : 'text-neutral-500'
                      }`}
                    >
                      Wallet Status
                    </div>
                    <div
                      className={`font-mono mt-0.5 ${
                        isLight
                          ? 'text-slate-900 font-semibold'
                          : 'text-neutral-200'
                      }`}
                    >
                      {selectedAccount.status || '—'}
                    </div>
                  </div>
                </div>

                <div
                  className={`p-3 rounded-xl border flex items-center justify-between ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950/70 border-neutral-800/80'
                  }`}
                >
                  <div>
                    <div
                      className={`text-[10px] font-mono uppercase ${
                        isLight ? 'text-slate-500' : 'text-neutral-500'
                      }`}
                    >
                      Environment
                    </div>
                    <div
                      className={`font-mono mt-0.5 ${
                        isLight
                          ? 'text-slate-900 font-semibold'
                          : 'text-neutral-200'
                      }`}
                    >
                      {selectedAccount.isTestnet === false
                        ? 'Mainnet'
                        : 'Testnet'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Account Ledger History */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <div
                className={`text-xs font-semibold ${
                  isLight ? 'text-slate-700' : 'text-neutral-300'
                }`}
              >
                Vault Activity
              </div>
              <span
                className={`text-[11px] font-mono ${
                  isLight ? 'text-slate-500' : 'text-neutral-500'
                }`}
              >
                {accountTransactions.length} records
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr
                    className={`border-b font-mono uppercase text-[10px] ${
                      isLight
                        ? 'border-slate-100 text-slate-400'
                        : 'border-neutral-800/80 text-neutral-500'
                    }`}
                  >
                    <th className="pb-2 font-medium">Description</th>
                    <th className="pb-2 font-medium">Date</th>
                    <th className="pb-2 font-medium text-right">Amount</th>
                    <th className="pb-2 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody
                  className={`divide-y ${
                    isLight ? 'divide-slate-100' : 'divide-neutral-800/40'
                  }`}
                >
                  {accountTransactions.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className={`py-6 text-center ${
                          isLight ? 'text-slate-400' : 'text-neutral-500'
                        }`}
                      >
                        No transactions recorded for this account yet.
                      </td>
                    </tr>
                  ) : (
                    accountTransactions.map((tx) => (
                      <tr
                        key={tx.id}
                        onClick={() => onSelectTransaction(toReceiptTransaction(tx))}
                        className={`cursor-pointer transition-colors ${
                          isLight ? 'hover:bg-slate-50' : 'hover:bg-neutral-850/50'
                        }`}
                      >
                        <td
                          className={`py-2.5 pr-3 font-medium ${
                            isLight ? 'text-slate-800' : 'text-neutral-200'
                          }`}
                        >
                          {tx.description}
                        </td>
                        <td
                          className={`py-2.5 pr-3 font-mono text-[11px] ${
                            isLight ? 'text-slate-500' : 'text-neutral-400'
                          }`}
                        >
                          {tx.date}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono font-medium tabular-nums">
                          <span
                            className={
                              tx.signedAmount > 0
                                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                : isLight
                                ? 'text-slate-900 font-medium'
                                : 'text-neutral-200'
                            }
                          >
                            {tx.signedAmount > 0 ? '+' : ''}
                            {formatAmount(tx.signedAmount, tx.currency as any)}
                          </span>
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono text-[10px] capitalize ${
                            isLight ? 'text-slate-500' : 'text-neutral-400'
                          }`}
                        >
                          {tx.status}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right Col: Balance Breakdown & Summary */}
        <div className="space-y-6">
          <div
            className={`p-5 rounded-2xl border space-y-4 ${
              isLight
                ? 'border-slate-200 bg-white shadow-xs text-slate-900'
                : 'border-neutral-800 bg-neutral-900/80 text-neutral-100'
            }`}
          >
            <div
              className={`text-xs font-semibold ${
                isLight ? 'text-slate-900' : 'text-neutral-200'
              }`}
            >
              Balance Breakdown
            </div>

            {!selectedAccount.isWallet ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={isLight ? 'text-slate-500' : 'text-neutral-400'}
                  >
                    {getPrimaryBalanceLabel(selectedAccount.id)}
                  </span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      isLight ? 'text-slate-900' : 'text-neutral-100'
                    }`}
                  >
                    {formatAmount(
                      selectedAccount.balance,
                      selectedAccount.currency,
                      selectedAccount.hasBalance
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={isLight ? 'text-slate-500' : 'text-neutral-400'}
                  >
                    Available Balance
                  </span>
                  <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold tabular-nums">
                    {formatAmount(
                      selectedAccount.availableBalance,
                      selectedAccount.currency,
                      selectedAccount.hasBalance
                    )}
                  </span>
                </div>
                <div
                  className={`flex items-center justify-between text-xs pt-2 border-t ${
                    isLight ? 'border-slate-100' : 'border-neutral-800'
                  }`}
                >
                  <span
                    className={isLight ? 'text-slate-500' : 'text-neutral-400'}
                  >
                    Currency
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      isLight ? 'text-slate-800' : 'text-neutral-200'
                    }`}
                  >
                    {selectedAccount.currency}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={isLight ? 'text-slate-500' : 'text-neutral-400'}
                  >
                    Account Status
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      isLight ? 'text-slate-800' : 'text-neutral-200'
                    }`}
                  >
                    {selectedAccount.status || '—'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={isLight ? 'text-slate-500' : 'text-neutral-400'}
                  >
                    USDC Balance
                  </span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      isLight ? 'text-slate-900' : 'text-neutral-100'
                    }`}
                  >
                    {formatAmount(
                      selectedAccount.balance,
                      'USDC',
                      selectedAccount.hasBalance
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={isLight ? 'text-slate-500' : 'text-neutral-400'}
                  >
                    Network
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      isLight ? 'text-slate-800' : 'text-neutral-200'
                    }`}
                  >
                    {selectedAccount.network || 'Base Sepolia'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={isLight ? 'text-slate-500' : 'text-neutral-400'}
                  >
                    Network Environment
                  </span>
                  <span className="font-mono text-amber-600 dark:text-amber-400 font-semibold">
                    {selectedAccount.isTestnet === false
                      ? 'Mainnet'
                      : 'Testnet'}
                  </span>
                </div>
                <div
                  className={`flex items-center justify-between text-xs pt-2 border-t ${
                    isLight ? 'border-slate-100' : 'border-neutral-800'
                  }`}
                >
                  <span
                    className={isLight ? 'text-slate-500' : 'text-neutral-400'}
                  >
                    Wallet Status
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      isLight ? 'text-slate-800' : 'text-neutral-200'
                    }`}
                  >
                    {selectedAccount.status || '—'}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div
            className={`p-5 rounded-2xl border space-y-3 text-xs ${
              isLight
                ? 'border-slate-200 bg-white shadow-xs text-slate-700'
                : 'border-neutral-800 bg-neutral-900/50 text-neutral-200'
            }`}
          >
            <div
              className={`flex items-center gap-2 font-semibold ${
                isLight ? 'text-slate-900' : 'text-neutral-200'
              }`}
            >
              {selectedAccount.isWallet ? (
                <Wallet className="w-4 h-4 text-emerald-500" />
              ) : (
                <Landmark className="w-4 h-4 text-emerald-500" />
              )}
              <span>
                {selectedAccount.isWallet ? 'Wallet Overview' : 'Account Overview'}
              </span>
            </div>
            <p
              className={`leading-relaxed text-[11px] ${
                isLight ? 'text-slate-500' : 'text-neutral-400'
              }`}
            >
              {selectedAccount.description}
            </p>
            <div
              className={`pt-2 text-[10px] font-mono ${
                isLight ? 'text-slate-400' : 'text-neutral-500'
              }`}
            >
              {selectedAccount.isWallet
                ? `${selectedAccount.network || 'Base Sepolia'} · ${
                    selectedAccount.isTestnet === false ? 'Mainnet' : 'Testnet'
                  } · ${selectedAccount.currency}`
                : `${selectedAccount.typeLabel}${
                    selectedAccount.status ? ` · ${selectedAccount.status}` : ''
                  }`}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
