import React, { useState, useEffect } from 'react';
import {
  TrendingUp,
  ArrowUpRight,
  ArrowDownLeft,
  Copy,
  Check,
  CreditCard,
  Send,
  Calendar,
  Sparkles,
  Search,
  Filter,
  ArrowRight,
  Shield,
  Plane,
  Coffee,
  Wallet,
  Server,
  Briefcase,
  ShoppingBag,
  Laptop,
  RefreshCw,
  AlertCircle,
  Loader2,
  ArrowLeftRight,
  Coins,
  Receipt
} from 'lucide-react';
import { BankAccount, Transaction, BillPayment, CurrencyCode } from '../types/banking';
import { CASHFLOW_CHART_DATA } from '../data/mockData';
import {
  BankingService,
  OverviewAccountCard,
  WhalesVaultTransaction,
} from '../services/bankingService';

const DEFAULT_OVERVIEW_CARDS: OverviewAccountCard[] = [
  { id: 'current', name: 'Current Account', currency: 'NGN', balance: 0, accountNumber: '' },
  { id: 'savings', name: 'Savings Account', currency: 'NGN', balance: 0, accountNumber: '' },
  { id: 'bills', name: 'Bills Account', currency: 'NGN', balance: 0, accountNumber: '' },
  { id: 'usd-wallet', name: 'USD Wallet', currency: 'USDC', balance: 0, walletAddress: '', isWallet: true },
];

interface DashboardViewProps {
  accounts: BankAccount[];
  transactions: Transaction[];
  bills: BillPayment[];
  maskBalance: boolean;
  currency: CurrencyCode;
  onOpenTransfer: () => void;
  onSelectTransaction: (tx: Transaction) => void;
  onNavigateTab: (tab: any) => void;
  onPayBillQuick: (billId: string) => void;
  theme?: 'dark' | 'light';
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  accounts,
  transactions,
  bills,
  maskBalance,
  currency,
  onOpenTransfer,
  onSelectTransaction,
  onNavigateTab,
  onPayBillQuick,
  theme = 'dark'
}) => {
  const isLight = theme === 'light';
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [txFilter, setTxFilter] = useState<'all' | 'inflow' | 'outflow'>('all');
  const [activeChartMonth, setActiveChartMonth] = useState<number | null>(4); // August index default
  const [overviewCards, setOverviewCards] = useState<OverviewAccountCard[]>(DEFAULT_OVERVIEW_CARDS);
  const [ledgerTransactions, setLedgerTransactions] = useState<WhalesVaultTransaction[]>([]);
  const [isLoadingLedger, setIsLoadingLedger] = useState<boolean>(true);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  const loadLedgerTransactions = async () => {
    setIsLoadingLedger(true);
    setLedgerError(null);
    try {
      const res = await BankingService.getTransactions();
      if (res.success) {
        setLedgerTransactions(res.data);
      } else {
        setLedgerTransactions([]);
        setLedgerError(
          res.error?.message || 'Unable to load WhalesVault transaction history.'
        );
      }
    } catch (err: any) {
      setLedgerTransactions([]);
      setLedgerError(
        err?.message || 'Unable to load WhalesVault transaction history.'
      );
    } finally {
      setIsLoadingLedger(false);
    }
  };

  useEffect(() => {
    let active = true;
    BankingService.getOverview()
      .then((res) => {
        if (active && res.success && Array.isArray(res.data) && res.data.length > 0) {
          setOverviewCards(res.data);
        }
      })
      .catch(() => {});

    loadLedgerTransactions();

    return () => {
      active = false;
    };
  }, []);

  // Calculate Net Worth
  const totalNetWorth = accounts.reduce((acc, a) => acc + a.balance, 0);
  const liquidChecking = accounts.find(a => a.type === 'checking')?.balance || 0;
  const yieldVault = accounts.find(a => a.type === 'savings')?.balance || 0;

  const copyToClipboard = (text: string, id: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const formatAmount = (num: number, cur: CurrencyCode | 'USDC' | string = 'USD') => {
    if (maskBalance) return '••••••';
    const upperCur = String(cur || '').toUpperCase();
    if (upperCur === 'USDC') {
      return `${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`;
    }
    const symbol = upperCur === 'EUR' ? '€' : upperCur === 'GBP' ? '£' : upperCur === 'CHF' ? 'CHF ' : upperCur === 'NGN' ? '₦' : '$';
    return `${symbol}${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // Filter real WhalesVault transactions
  const filteredTransactions = ledgerTransactions.filter((tx) => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      tx.description.toLowerCase().includes(q) ||
      tx.reference.toLowerCase().includes(q) ||
      tx.typeLabel.toLowerCase().includes(q) ||
      tx.accountLabel.toLowerCase().includes(q) ||
      tx.currency.toLowerCase().includes(q) ||
      tx.status.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (txFilter === 'inflow') return tx.direction === 'inflow';
    if (txFilter === 'outflow') return tx.direction === 'outflow';
    return true;
  });

  const getTransactionIconDisplay = (tx: WhalesVaultTransaction) => {
    const context = `${tx.typeLabel} ${tx.description}`.toLowerCase();

    if (tx.txKind === 'welcome_funding') {
      return {
        icon: <Sparkles className="w-4 h-4 text-emerald-500" />,
        boxClass: isLight
          ? 'bg-emerald-50 border-emerald-200/80 group-hover:border-emerald-300'
          : 'bg-emerald-500/10 border-emerald-500/20 group-hover:border-emerald-500/40',
      };
    }
    if (tx.txKind === 'usdc_transfer') {
      return {
        icon:
          tx.direction === 'inflow' ? (
            <Coins className="w-4 h-4 text-sky-400" />
          ) : (
            <Wallet className="w-4 h-4 text-sky-400" />
          ),
        boxClass: isLight
          ? 'bg-sky-50 border-sky-200/80 group-hover:border-sky-300'
          : 'bg-sky-500/10 border-sky-500/20 group-hover:border-sky-500/40',
      };
    }
    if (tx.txKind === 'internal_transfer') {
      return {
        icon: <ArrowLeftRight className="w-4 h-4 text-indigo-400" />,
        boxClass: isLight
          ? 'bg-indigo-50 border-indigo-200/80 group-hover:border-indigo-300'
          : 'bg-indigo-500/10 border-indigo-500/20 group-hover:border-indigo-500/40',
      };
    }
    if (tx.txKind === 'customer_transfer') {
      if (tx.direction === 'inflow') {
        return {
          icon: <ArrowDownLeft className="w-4 h-4 text-emerald-400" />,
          boxClass: isLight
            ? 'bg-emerald-50 border-emerald-200/80 group-hover:border-emerald-300'
            : 'bg-emerald-500/10 border-emerald-500/20 group-hover:border-emerald-500/40',
        };
      }
      return {
        icon: <Send className="w-4 h-4 text-amber-400" />,
        boxClass: isLight
          ? 'bg-amber-50 border-amber-200/80 group-hover:border-amber-300'
          : 'bg-amber-500/10 border-amber-500/20 group-hover:border-amber-500/40',
      };
    }
    if (/\b(bill|utility|invoice|subscription)\b/.test(context)) {
      return {
        icon: <Receipt className="w-4 h-4 text-purple-400" />,
        boxClass: isLight
          ? 'bg-purple-50 border-purple-200/80 group-hover:border-purple-300'
          : 'bg-purple-500/10 border-purple-500/20 group-hover:border-purple-500/40',
      };
    }
    if (/\b(card|pos|merchant|retail)\b/.test(context)) {
      return {
        icon: <CreditCard className="w-4 h-4 text-rose-400" />,
        boxClass: isLight
          ? 'bg-rose-50 border-rose-200/80 group-hover:border-rose-300'
          : 'bg-rose-500/10 border-rose-500/20 group-hover:border-rose-500/40',
      };
    }
    if (tx.direction === 'inflow') {
      return {
        icon: <ArrowDownLeft className="w-4 h-4 text-emerald-400" />,
        boxClass: isLight
          ? 'bg-emerald-50 border-emerald-200/80 group-hover:border-emerald-300'
          : 'bg-emerald-500/10 border-emerald-500/20 group-hover:border-emerald-500/40',
      };
    }
    return {
      icon: <ArrowUpRight className="w-4 h-4 text-rose-400" />,
      boxClass: isLight
        ? 'bg-rose-50 border-rose-200/80 group-hover:border-rose-300'
        : 'bg-rose-500/10 border-rose-500/20 group-hover:border-rose-500/40',
    };
  };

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
    iconType: tx.txKind,
    paymentMethod: `${tx.typeLabel} · ${tx.accountLabel}`,
    referenceNumber: tx.reference,
    notes: tx.notes,
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Top Banner: Total Portfolio Net Worth & Quick KPI strip */}
      <div
        className={`rounded-2xl border p-6 md:p-8 backdrop-blur-md relative overflow-hidden transition-colors ${
          isLight
            ? 'border-slate-200 bg-gradient-to-b from-white to-slate-50/90 shadow-sm'
            : 'border-neutral-800 bg-gradient-to-b from-neutral-900/90 to-neutral-950'
        }`}
      >
        <div
          className={`absolute top-0 right-0 -mt-8 -mr-8 w-64 h-64 rounded-full blur-3xl pointer-events-none ${
            isLight ? 'bg-emerald-500/5' : 'bg-emerald-500/5'
          }`}
        />

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <div
              className={`flex items-center gap-2 text-xs font-mono uppercase tracking-wider ${
                isLight ? 'text-slate-500' : 'text-neutral-400'
              }`}
            >
              <span>Consolidated Private Net Worth</span>
              <span className={isLight ? 'text-slate-300' : 'text-neutral-600'}>·</span>
              <span className="text-emerald-500 flex items-center gap-1 font-sans font-medium">
                <TrendingUp className="w-3.5 h-3.5" /> +2.84% MTD
              </span>
            </div>

            <div
              className={`mt-2 text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight font-sans tabular-nums ${
                isLight ? 'text-slate-900' : 'text-neutral-100'
              }`}
            >
              {formatAmount(totalNetWorth, currency)}
            </div>

            <div
              className={`mt-3 flex flex-wrap items-center gap-4 text-xs ${
                isLight ? 'text-slate-500' : 'text-neutral-400'
              }`}
            >
              <div>
                <span>Liquid Operating: </span>
                <span className={`font-mono tabular-nums font-semibold ${isLight ? 'text-slate-800' : 'text-neutral-200'}`}>
                  {formatAmount(liquidChecking, currency)}
                </span>
              </div>
              <span className={isLight ? 'text-slate-300' : 'text-neutral-700'}>·</span>
              <div>
                <span>High-Yield Treasury Reserve: </span>
                <span className="font-mono text-emerald-500 tabular-nums font-semibold">
                  {formatAmount(yieldVault, currency)} (4.85% APY)
                </span>
              </div>
            </div>
          </div>

          {/* Quick Action Matrix */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={onOpenTransfer}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 text-neutral-950 text-xs font-semibold hover:bg-emerald-400 transition-colors shadow-sm"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Wire Transfer</span>
            </button>
            <button
              onClick={() => onNavigateTab('cards')}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-medium transition-colors ${
                isLight
                  ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 shadow-xs'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-200 hover:bg-neutral-850 hover:text-white'
              }`}
            >
              <CreditCard className={`w-3.5 h-3.5 ${isLight ? 'text-slate-500' : 'text-neutral-400'}`} />
              <span>Card Controls</span>
            </button>
            <button
              onClick={() => onNavigateTab('bills')}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-medium transition-colors ${
                isLight
                  ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 shadow-xs'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-200 hover:bg-neutral-850 hover:text-white'
              }`}
            >
              <Calendar className={`w-3.5 h-3.5 ${isLight ? 'text-slate-500' : 'text-neutral-400'}`} />
              <span>Schedule Bill</span>
            </button>
          </div>
        </div>
      </div>

      {/* Account Cards Carousel Grid - Small boxes displaying money */}
      <div>
        <div className="flex items-center justify-between mb-3 px-1">
          <h2 className={`text-sm font-semibold tracking-tight ${isLight ? 'text-slate-900' : 'text-neutral-200'}`}>
            Active Accounts & Vaults
          </h2>
          <button
            onClick={() => onNavigateTab('accounts')}
            className={`text-xs transition-colors flex items-center gap-1 ${
              isLight ? 'text-slate-500 hover:text-emerald-600' : 'text-neutral-400 hover:text-emerald-400'
            }`}
          >
            Manage All Accounts <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {overviewCards.map((card) => {
            const copyValue = card.isWallet
              ? card.walletAddress || ''
              : card.accountNumber || '';
            const displayIdentifier = !copyValue
              ? '—'
              : card.isWallet && copyValue.length > 12
              ? `${copyValue.slice(0, 6)}...${copyValue.slice(-4)}`
              : `•• ${copyValue.slice(-4)}`;

            return (
              <div
                key={card.id}
                className={`p-4 rounded-xl border transition-all flex flex-col justify-between group ${
                  isLight
                    ? 'border-slate-200 bg-white hover:border-slate-300 shadow-xs'
                    : 'border-neutral-800 bg-neutral-900/60 hover:border-neutral-700/80'
                }`}
              >
                <div>
                  <div className={`flex items-center justify-between text-xs ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                    <span className={`truncate max-w-[150px] font-medium ${isLight ? 'text-slate-700' : 'text-neutral-300'}`}>
                      {card.name}
                    </span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${
                        card.interestRate
                          ? isLight
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          : isLight
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-neutral-800/80 text-neutral-300 border-neutral-700/80'
                      }`}
                    >
                      {card.interestRate ? `${card.interestRate}% APY · ${card.currency}` : card.currency}
                    </span>
                  </div>

                  <div
                    className={`mt-3 text-xl font-bold tracking-tight font-sans tabular-nums ${
                      isLight ? 'text-slate-900' : 'text-neutral-100'
                    }`}
                  >
                    {formatAmount(card.balance, card.currency)}
                  </div>
                </div>

                <div
                  className={`mt-4 pt-3 border-t flex items-center justify-between text-xs font-mono ${
                    isLight ? 'border-slate-100 text-slate-400' : 'border-neutral-800/80 text-neutral-500'
                  }`}
                >
                  <span title={copyValue || undefined}>{displayIdentifier}</span>
                  <button
                    type="button"
                    disabled={!copyValue}
                    onClick={() => copyToClipboard(copyValue, card.id)}
                    className={`flex items-center gap-1 text-[11px] transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      isLight ? 'text-slate-500 hover:text-slate-800' : 'text-neutral-400 hover:text-neutral-200'
                    }`}
                    title={card.isWallet ? 'Copy Wallet Address' : 'Copy Account Number'}
                  >
                    {copiedId === card.id ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-500" />
                        <span className="text-emerald-500 text-[10px]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2-Column Section: Financial Cashflow Chart & Upcoming Bills + Smart Insights */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Cashflow & Net Worth Chart */}
        <div
          className={`lg:col-span-2 rounded-2xl border p-6 flex flex-col justify-between transition-colors ${
            isLight ? 'border-slate-200 bg-white shadow-xs text-slate-900' : 'border-neutral-800 bg-neutral-900/50 text-neutral-100'
          }`}
        >
          <div>
            <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b ${isLight ? 'border-slate-100' : 'border-neutral-800/80'}`}>
              <div>
                <div className={`text-sm font-semibold ${isLight ? 'text-slate-900' : 'text-neutral-100'}`}>
                  Monthly Cash Inflow vs Outflow
                </div>
                <div className={`text-xs mt-0.5 ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                  6-month treasury liquidity movements
                </div>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono">
                <span className="flex items-center gap-1.5 text-emerald-500 font-medium">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Inflow
                </span>
                <span className={`flex items-center gap-1.5 ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                  <span className={`w-2.5 h-2.5 rounded-sm inline-block ${isLight ? 'bg-slate-400' : 'bg-neutral-600'}`} /> Outflow
                </span>
              </div>
            </div>

            {/* Interactive SVG / Bar visualization */}
            <div className="mt-6 h-56 flex items-end justify-between gap-3 pt-4 px-2">
              {CASHFLOW_CHART_DATA.map((item, idx) => {
                const maxVal = 150000;
                const incomeHeight = Math.min(100, Math.round((item.income / maxVal) * 100));
                const spendHeight = Math.min(100, Math.round((item.spend / maxVal) * 100));
                const isSelected = activeChartMonth === idx;

                return (
                  <div
                    key={item.month}
                    onClick={() => setActiveChartMonth(idx)}
                    className="flex-1 flex flex-col items-center gap-2 group cursor-pointer"
                  >
                    {/* Hover Value Badge */}
                    <div
                      className={`text-[10px] font-mono transition-opacity ${
                        isSelected
                          ? 'opacity-100 text-emerald-500 font-semibold'
                          : isLight
                          ? 'opacity-0 group-hover:opacity-100 text-slate-500'
                          : 'opacity-0 group-hover:opacity-100 text-neutral-400'
                      }`}
                    >
                      +${(item.net / 1000).toFixed(0)}k
                    </div>

                    {/* Bars Container */}
                    <div className="w-full flex items-end justify-center gap-1.5 h-40">
                      {/* Inflow Bar */}
                      <div
                        style={{ height: `${incomeHeight}%` }}
                        className={`w-3.5 sm:w-5 rounded-t-md transition-all ${
                          isSelected ? 'bg-emerald-500 shadow-md' : 'bg-emerald-500/80 group-hover:bg-emerald-500'
                        }`}
                        title={`Inflow: $${item.income.toLocaleString()}`}
                      />
                      {/* Outflow Bar */}
                      <div
                        style={{ height: `${spendHeight}%` }}
                        className={`w-3.5 sm:w-5 rounded-t-md transition-all ${
                          isSelected
                            ? isLight ? 'bg-slate-600' : 'bg-neutral-500'
                            : isLight ? 'bg-slate-300 group-hover:bg-slate-400' : 'bg-neutral-700 group-hover:bg-neutral-600'
                        }`}
                        title={`Outflow: $${item.spend.toLocaleString()}`}
                      />
                    </div>

                    <div className={`text-xs font-mono transition-colors ${
                      isSelected
                        ? isLight ? 'text-slate-900 font-bold' : 'text-neutral-100 font-bold'
                        : isLight ? 'text-slate-400' : 'text-neutral-500'
                    }`}>
                      {item.month}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Active Month Detail Strip */}
          {activeChartMonth !== null && (
            <div
              className={`mt-4 p-3 rounded-xl border flex items-center justify-between text-xs ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-neutral-950/70 border-neutral-800'
              }`}
            >
              <span className={isLight ? 'text-slate-600' : 'text-neutral-400'}>
                Selected: <strong className={isLight ? 'text-slate-900' : 'text-neutral-200'}>{CASHFLOW_CHART_DATA[activeChartMonth].month}</strong>
              </span>
              <div className="flex items-center gap-4 font-mono tabular-nums">
                <span className="text-emerald-500 font-semibold">
                  Inflow: ${CASHFLOW_CHART_DATA[activeChartMonth].income.toLocaleString()}
                </span>
                <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                  Outflow: ${CASHFLOW_CHART_DATA[activeChartMonth].spend.toLocaleString()}
                </span>
                <span className={`font-semibold ${isLight ? 'text-slate-800' : 'text-neutral-200'}`}>
                  Net Delta: +${CASHFLOW_CHART_DATA[activeChartMonth].net.toLocaleString()}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Right Col: Upcoming Payments & Private Wealth Insight */}
        <div className="space-y-6">
          {/* Upcoming Payments */}
          <div
            className={`rounded-2xl border p-5 transition-colors ${
              isLight ? 'border-slate-200 bg-white shadow-xs' : 'border-neutral-800 bg-neutral-900/50'
            }`}
          >
            <div className="flex items-center justify-between mb-3">
              <div className={`text-xs font-semibold ${isLight ? 'text-slate-900' : 'text-neutral-200'}`}>Upcoming Payments</div>
              <button
                onClick={() => onNavigateTab('bills')}
                className={`text-[11px] transition-colors ${isLight ? 'text-slate-500 hover:text-emerald-600' : 'text-neutral-400 hover:text-emerald-400'}`}
              >
                View all
              </button>
            </div>

            <div className="space-y-2.5">
              {bills.slice(0, 3).map((bill) => (
                <div
                  key={bill.id}
                  className={`p-2.5 rounded-lg border flex items-center justify-between text-xs transition-colors ${
                    isLight
                      ? 'border-slate-200 bg-slate-50/80 hover:bg-slate-100'
                      : 'border-neutral-800/80 bg-neutral-900/60 hover:bg-neutral-850/80'
                  }`}
                >
                  <div className="truncate mr-2">
                    <div className={`font-medium truncate ${isLight ? 'text-slate-900' : 'text-neutral-200'}`}>{bill.billerName}</div>
                    <div className={`text-[10px] font-mono ${isLight ? 'text-slate-400' : 'text-neutral-500'}`}>Due {bill.dueDate}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`font-mono tabular-nums font-semibold ${isLight ? 'text-slate-900' : 'text-neutral-200'}`}>
                      {formatAmount(bill.amount, currency)}
                    </div>
                    <button
                      onClick={() => onPayBillQuick(bill.id)}
                      className="mt-1 text-[10px] text-emerald-500 hover:text-emerald-600 font-semibold"
                    >
                      Pay Now
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Smart Insights & Yield Optimization Card */}
          <div
            className={`rounded-2xl border p-5 relative overflow-hidden transition-colors ${
              isLight ? 'border-slate-200 bg-white shadow-xs' : 'border-neutral-800 bg-neutral-900/60'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-500 mb-2">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Treasury Yield Optimization</span>
            </div>
            <p className={`text-xs leading-relaxed ${isLight ? 'text-slate-600' : 'text-neutral-300'}`}>
              Your checking account currently holds $284,520. Sweeping $80,000 into the 4.85% APY Treasury Vault will generate approximately{' '}
              <strong className={isLight ? 'text-slate-900' : 'text-white'}>+$323.33/month</strong> in risk-free yield.
            </p>
            <button
              onClick={onOpenTransfer}
              className="mt-3 inline-flex items-center gap-1.5 text-xs text-emerald-500 hover:text-emerald-600 font-semibold"
            >
              <span>Execute Yield Sweep</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Recent Activity Table with Filters & Search */}
      <div
        className={`rounded-2xl border p-6 transition-colors ${
          isLight ? 'border-slate-200 bg-white shadow-xs' : 'border-neutral-800 bg-neutral-900/50'
        }`}
      >
        <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b ${isLight ? 'border-slate-100' : 'border-neutral-800/80'}`}>
          <div>
            <h2 className={`text-sm font-semibold ${isLight ? 'text-slate-900' : 'text-neutral-100'}`}>Recent Transactions & Ledger</h2>
            <p className={`text-xs mt-0.5 ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>WhalesVault funding, NGN transfers, and USDC activity</p>
          </div>

          {/* Search & Filter Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${isLight ? 'text-slate-400' : 'text-neutral-500'}`} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search transactions..."
                className={`pl-8 pr-3 py-1.5 rounded-lg border text-xs focus:outline-none w-44 sm:w-56 ${
                  isLight
                    ? 'border-slate-200 bg-slate-50 text-slate-900 placeholder-slate-400 focus:border-slate-300 focus:bg-white'
                    : 'bg-neutral-950 border-neutral-800 text-neutral-200 placeholder-neutral-600 focus:border-neutral-700'
                }`}
              />
            </div>

            <div className={`flex items-center p-0.5 rounded-lg border text-xs ${isLight ? 'bg-slate-100 border-slate-200' : 'bg-neutral-950 border-neutral-800'}`}>
              <button
                type="button"
                onClick={() => setTxFilter('all')}
                className={`px-2.5 py-1 rounded text-xs transition-colors ${
                  txFilter === 'all'
                    ? isLight ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'bg-neutral-800 text-neutral-100 font-medium'
                    : isLight ? 'text-slate-500 hover:text-slate-800' : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setTxFilter('inflow')}
                className={`px-2.5 py-1 rounded text-xs transition-colors ${
                  txFilter === 'inflow'
                    ? isLight ? 'bg-white text-emerald-600 font-semibold shadow-xs' : 'bg-neutral-800 text-emerald-400 font-medium'
                    : isLight ? 'text-slate-500 hover:text-slate-800' : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                Inflow
              </button>
              <button
                type="button"
                onClick={() => setTxFilter('outflow')}
                className={`px-2.5 py-1 rounded text-xs transition-colors ${
                  txFilter === 'outflow'
                    ? isLight ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'bg-neutral-800 text-neutral-100 font-medium'
                    : isLight ? 'text-slate-500 hover:text-slate-800' : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                Outflow
              </button>
            </div>

            <button
              type="button"
              onClick={loadLedgerTransactions}
              disabled={isLoadingLedger}
              title="Refresh transactions"
              aria-label="Refresh transactions"
              className={`p-1.5 rounded-lg border text-xs transition-colors disabled:opacity-50 ${
                isLight
                  ? 'border-slate-200 bg-slate-50 text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                  : 'border-neutral-800 bg-neutral-950 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLedger ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Transactions Table */}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className={`border-b font-mono uppercase text-[10px] tracking-wider ${isLight ? 'border-slate-100 text-slate-400' : 'border-neutral-800/80 text-neutral-500'}`}>
                <th className="pb-3 font-medium">Description & Reference</th>
                <th className="pb-3 font-medium">Type</th>
                <th className="pb-3 font-medium">Source / Destination</th>
                <th className="pb-3 font-medium">Date & Time</th>
                <th className="pb-3 font-medium text-right">Amount</th>
                <th className="pb-3 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className={`divide-y ${isLight ? 'divide-slate-100' : 'divide-neutral-800/50'}`}>
              {isLoadingLedger ? (
                <tr>
                  <td colSpan={6} className={`py-10 text-center ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                    <div className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
                      <span>Loading WhalesVault transactions...</span>
                    </div>
                  </td>
                </tr>
              ) : ledgerError ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center">
                    <div className="inline-flex flex-col items-center gap-2.5 max-w-md mx-auto">
                      <div className="flex items-center gap-2 text-rose-400 font-medium">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>Unable to load transaction history</span>
                      </div>
                      <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                        {ledgerError}
                      </p>
                      <button
                        type="button"
                        onClick={loadLedgerTransactions}
                        className={`mt-1 px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                          isLight
                            ? 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            : 'border-neutral-800 bg-neutral-950 text-neutral-300 hover:bg-neutral-800'
                        }`}
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Retry</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ) : ledgerTransactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className={`py-10 text-center ${isLight ? 'text-slate-400' : 'text-neutral-500'}`}>
                    No WhalesVault transactions recorded yet.
                  </td>
                </tr>
              ) : filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className={`py-8 text-center ${isLight ? 'text-slate-400' : 'text-neutral-500'}`}>
                    No transactions match the selected filter criteria.
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => {
                  const isInflow = tx.direction === 'inflow';
                  const iconDisplay = getTransactionIconDisplay(tx);
                  return (
                    <tr
                      key={tx.id}
                      onClick={() => onSelectTransaction(toReceiptTransaction(tx))}
                      className={`cursor-pointer transition-colors group ${
                        isLight ? 'hover:bg-slate-50/80' : 'hover:bg-neutral-850/50'
                      }`}
                    >
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-3">
                          <div
                            className={`p-2 rounded-lg border shrink-0 transition-colors ${iconDisplay.boxClass}`}
                          >
                            {iconDisplay.icon}
                          </div>
                          <div className="min-w-0">
                            <div className={`font-medium truncate max-w-[240px] transition-colors ${isLight ? 'text-slate-900 group-hover:text-emerald-600' : 'text-neutral-200 group-hover:text-emerald-400'}`}>
                              {tx.description}
                            </div>
                            <div className={`text-[10px] font-mono truncate max-w-[240px] ${isLight ? 'text-slate-400' : 'text-neutral-500'}`}>
                              {tx.reference}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className={`py-3.5 pr-4 whitespace-nowrap ${isLight ? 'text-slate-600' : 'text-neutral-300'}`}>
                        {tx.typeLabel}
                      </td>
                      <td className={`py-3.5 pr-4 font-mono text-[11px] whitespace-nowrap ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                        {tx.accountLabel}
                      </td>
                      <td className={`py-3.5 pr-4 font-mono text-[11px] whitespace-nowrap ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                        {tx.date} <span className={isLight ? 'text-slate-300' : 'text-neutral-600'}>·</span> {tx.time}
                      </td>
                      <td className="py-3.5 pr-4 text-right font-mono font-medium whitespace-nowrap tabular-nums">
                        <span className={isInflow ? 'text-emerald-500 font-semibold' : isLight ? 'text-slate-900 font-semibold' : 'text-neutral-200'}>
                          {maskBalance
                            ? '••••••'
                            : `${isInflow ? '+' : '-'}${formatAmount(tx.amount, tx.currency)}`}
                        </span>
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded capitalize ${
                            tx.statusTone === 'success'
                              ? isLight
                                ? 'bg-slate-100 text-slate-700 border border-slate-200'
                                : 'bg-neutral-900 text-neutral-300 border border-neutral-800'
                              : tx.statusTone === 'failed'
                              ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                              : 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                          }`}
                        >
                          {tx.status}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
