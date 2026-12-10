import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Lock,
  Loader2,
  RefreshCw,
  Wallet,
  Landmark,
  Info,
  Copy,
  Check,
  Clock,
  X
} from 'lucide-react';
import { BankAccount, Beneficiary, CurrencyCode } from '../types/banking';
import { BankingService, OverviewAccountCard } from '../services/bankingService';

type AccountId = 'current' | 'savings' | 'bills' | 'usd-wallet';

interface TransfersViewProps {
  accounts: BankAccount[];
  beneficiaries: Beneficiary[];
  currency: CurrencyCode;
  initialSourceAccountId?: AccountId;
  onExecuteTransfer: (transfer: {
    sourceAccountId: string;
    beneficiaryId: string;
    amount: number;
    memo: string;
    speed: string;
  }) => void;
  onAddBeneficiary: (ben: Omit<Beneficiary, 'id'>) => void;
  onDeleteBeneficiary: (id: string) => void;
  onShowToast?: (message: string) => void;
  theme?: 'dark' | 'light';
}

const DEFAULT_OVERVIEW_ACCOUNTS: OverviewAccountCard[] = [
  {
    id: 'current',
    name: 'Current Account',
    currency: 'NGN',
    balance: 0,
    availableBalance: 0,
    hasBalance: false,
    accountNumber: '',
    purpose: 'CURRENT',
  },
  {
    id: 'savings',
    name: 'Savings Account',
    currency: 'NGN',
    balance: 0,
    availableBalance: 0,
    hasBalance: false,
    accountNumber: '',
    purpose: 'SAVINGS',
  },
  {
    id: 'bills',
    name: 'Bills Account',
    currency: 'NGN',
    balance: 0,
    availableBalance: 0,
    hasBalance: false,
    accountNumber: '',
    purpose: 'BILLS',
  },
  {
    id: 'usd-wallet',
    name: 'USD Wallet',
    currency: 'USDC',
    balance: 0,
    availableBalance: 0,
    hasBalance: false,
    walletAddress: '',
    network: 'Base Sepolia',
    isTestnet: true,
    isWallet: true,
  },
];

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `wv-ngn-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isValidEvmAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address.trim());
}

export const TransfersView: React.FC<TransfersViewProps> = ({
  initialSourceAccountId,
  onShowToast,
  theme = 'dark',
}) => {
  const isLight = theme === 'light';
  const [activeTab, setActiveTab] = useState<'send' | 'accounts'>('send');

  // Accounts hydrated from GET /api/banking/overview
  const [overviewAccounts, setOverviewAccounts] = useState<OverviewAccountCard[]>(
    DEFAULT_OVERVIEW_ACCOUNTS
  );
  const [isLoadingOverview, setIsLoadingOverview] = useState<boolean>(true);
  const [overviewLoaded, setOverviewLoaded] = useState<boolean>(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Source account selection
  const [sourceAccountId, setSourceAccountId] = useState<AccountId>(
    initialSourceAccountId || 'current'
  );

  // NGN transfer state
  const [destinationMode, setDestinationMode] = useState<'internal' | 'external'>('internal');
  const [selectedInternalDestId, setSelectedInternalDestId] = useState<'current' | 'savings' | 'bills'>('savings');
  const [externalAccountNumber, setExternalAccountNumber] = useState<string>('');
  const [pin, setPin] = useState<string>('');

  // USD Wallet (USDC) transfer state
  const [recipientWalletAddress, setRecipientWalletAddress] = useState<string>('');

  // Shared amount & step state
  const [amountInput, setAmountInput] = useState<string>('');
  const [step, setStep] = useState<
    'form' | 'confirm' | 'processing' | 'success' | 'failed' | 'pending' | 'wallet_prepared'
  >('form');

  // PIN authorization modal state (shown after confirming NGN transfer)
  const [showPinModal, setShowPinModal] = useState<boolean>(false);
  const [pinError, setPinError] = useState<string | null>(null);

  // Idempotent requestId and synchronous submit lock to prevent duplicate submissions
  const [requestId, setRequestId] = useState<string>(() => generateRequestId());
  const lastAttemptKeyRef = useRef<string>('');
  const submitLockRef = useRef<boolean>(false);

  // Submission, error, and result state
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [ngnSuccessData, setNgnSuccessData] = useState<any>(null);
  const [preparedWalletData, setPreparedWalletData] = useState<any>(null);
  const [completedAt, setCompletedAt] = useState<Date | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadOverview = async () => {
    setIsLoadingOverview(true);
    setOverviewError(null);
    try {
      const res = await BankingService.getOverview();
      if (res.success && Array.isArray(res.data) && res.data.length > 0) {
        setOverviewAccounts(
          res.data.map((item) => ({
            ...item,
            hasBalance: true,
          }))
        );
        setOverviewLoaded(true);
      } else {
        setOverviewError(
          res.error?.message || 'Unable to retrieve account balances from backend.'
        );
      }
    } catch (err: any) {
      setOverviewError(err?.message || 'Unable to retrieve account balances.');
    } finally {
      setIsLoadingOverview(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  // Sync source account when initiated from Accounts & Vaults
  useEffect(() => {
    if (initialSourceAccountId) {
      setSourceAccountId(initialSourceAccountId);
      setActiveTab('send');
      setStep('form');
      setShowPinModal(false);
      setPinError(null);
      setValidationError(null);
      setTransferError(null);
      setNgnSuccessData(null);
      setPreparedWalletData(null);
      setCompletedAt(null);
      setPin('');
      setRequestId(generateRequestId());
      lastAttemptKeyRef.current = '';
    }
  }, [initialSourceAccountId]);

  const selectedAccount =
    overviewAccounts.find((a) => a.id === sourceAccountId) || overviewAccounts[0];
  const isWalletSource = selectedAccount.id === 'usd-wallet';
  const isBillsSource = selectedAccount.id === 'bills';

  // Eligible internal destination NGN accounts (excluding selected source account)
  const internalDestinationCandidates = overviewAccounts.filter(
    (a): a is OverviewAccountCard & { id: 'current' | 'savings' | 'bills' } =>
      !a.isWallet && a.id !== selectedAccount.id
  );

  // Enforce Bills Account restriction & keep selected internal destination valid
  useEffect(() => {
    if (isBillsSource && destinationMode !== 'internal') {
      setDestinationMode('internal');
    }
    if (!isWalletSource) {
      const stillValid = internalDestinationCandidates.some(
        (c) => c.id === selectedInternalDestId
      );
      if (!stillValid && internalDestinationCandidates.length > 0) {
        setSelectedInternalDestId(internalDestinationCandidates[0].id);
      }
    }
  }, [sourceAccountId, isBillsSource, isWalletSource, destinationMode]);

  const selectedInternalDest =
    internalDestinationCandidates.find((a) => a.id === selectedInternalDestId) ||
    internalDestinationCandidates[0];

  const resolvedDestinationAccountNumber =
    isBillsSource || destinationMode === 'internal'
      ? (selectedInternalDest?.accountNumber || '').trim()
      : externalAccountNumber.trim();

  const parsedAmount = Number(amountInput);
  const availableBalance =
    typeof selectedAccount.availableBalance === 'number'
      ? selectedAccount.availableBalance
      : selectedAccount.balance;

  const isInsufficientBalance =
    overviewLoaded &&
    selectedAccount.hasBalance &&
    Number.isFinite(parsedAmount) &&
    parsedAmount > availableBalance;

  const formatAmount = (
    num: number,
    cur: CurrencyCode | 'USDC' = 'NGN',
    hasBalance = true
  ) => {
    if (!hasBalance && !overviewLoaded) return '—';
    if (cur === 'USDC') {
      return `${num.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} USDC`;
    }
    return `₦${num.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const handleSourceAccountChange = (nextId: AccountId) => {
    setSourceAccountId(nextId);
    setStep('form');
    setShowPinModal(false);
    setPinError(null);
    setValidationError(null);
    setTransferError(null);
    setNgnSuccessData(null);
    setPreparedWalletData(null);
    setCompletedAt(null);
    setPin('');
    setRequestId(generateRequestId());
    lastAttemptKeyRef.current = '';
    if (nextId === 'bills') {
      setDestinationMode('internal');
    }
  };

  const getAttemptSignature = () => {
    if (isWalletSource) {
      return `wallet|${recipientWalletAddress.trim()}|${amountInput.trim()}`;
    }
    return `ngn|${selectedAccount.id}|${resolvedDestinationAccountNumber}|${amountInput.trim()}`;
  };

  const handleProceedToConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    setTransferError(null);

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setValidationError(
        `Enter a valid transfer amount greater than 0 ${selectedAccount.currency}.`
      );
      return;
    }

    if (isInsufficientBalance) {
      setValidationError(
        `Insufficient available balance in ${selectedAccount.name}.`
      );
      return;
    }

    if (isWalletSource) {
      const trimmedRecipient = recipientWalletAddress.trim();
      if (!trimmedRecipient) {
        setValidationError('Enter the recipient wallet address.');
        return;
      }
      if (!isValidEvmAddress(trimmedRecipient)) {
        setValidationError(
          'Enter a valid EVM wallet address (0x followed by 40 hexadecimal characters).'
        );
        return;
      }
      if (
        selectedAccount.walletAddress &&
        trimmedRecipient.toLowerCase() === selectedAccount.walletAddress.toLowerCase()
      ) {
        setValidationError('Recipient wallet address cannot match your own USD Wallet address.');
        return;
      }
      setStep('confirm');
      return;
    }

    // NGN validation
    if (isBillsSource && destinationMode !== 'internal') {
      setValidationError(
        'Bills Account transfers are restricted to your permitted internal NGN accounts.'
      );
      return;
    }

    if (!resolvedDestinationAccountNumber) {
      setValidationError(
        destinationMode === 'internal' || isBillsSource
          ? `Destination account number for ${selectedInternalDest?.name || 'selected account'} is unavailable from overview.`
          : 'Enter the destination WhalesVault account number.'
      );
      return;
    }

    if (
      selectedAccount.accountNumber &&
      resolvedDestinationAccountNumber === selectedAccount.accountNumber.trim()
    ) {
      setValidationError('Source and destination account numbers cannot be the same.');
      return;
    }

    // Generate a new requestId only when the transfer parameters change (reuse on retry)
    const sig = getAttemptSignature();
    if (lastAttemptKeyRef.current !== sig) {
      setRequestId(generateRequestId());
      lastAttemptKeyRef.current = sig;
    }

    setStep('confirm');
  };

  const executeNgnWithPin = async (enteredPin: string) => {
    if (submitLockRef.current || isSubmitting) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setTransferError(null);
    setPinError(null);
    setShowPinModal(false);
    setStep('processing');

    try {
      if (isBillsSource && destinationMode !== 'internal') {
        setTransferError(
          'Bills Account transfers are restricted to permitted internal account movements.'
        );
        setStep('failed');
        return;
      }

      // Provisional PIN verification endpoint: POST /api/banking/transactions/verify-pin
      const verifyRes = await BankingService.verifyTransactionPin(enteredPin);
      if (!verifyRes.success && !verifyRes.error?.unimplemented) {
        setTransferError(
          verifyRes.error?.message || 'Transaction PIN verification failed.'
        );
        setStep('failed');
        return;
      }

      const sourcePurpose =
        selectedAccount.purpose || selectedAccount.id.toUpperCase();

      const res = await BankingService.executeNgnTransfer({
        sourcePurpose,
        destinationAccountNumber: resolvedDestinationAccountNumber,
        amount: parsedAmount,
        requestId,
        pin: enteredPin,
      });

      if (!res.success) {
        setTransferError(
          res.error?.message ||
            'NGN transfer could not be completed. You can retry with the same request ID or edit details.'
        );
        setStep('failed');
        return;
      }

      const payload = res.data || {};
      setNgnSuccessData(payload);
      setCompletedAt(new Date());

      const rawStatus = String(
        payload?.status ?? payload?.transaction?.status ?? payload?.transfer?.status ?? ''
      )
        .trim()
        .toUpperCase();

      if (['FAILED', 'REJECTED', 'DECLINED', 'REVERSED', 'CANCELLED', 'ERROR'].includes(rawStatus)) {
        setTransferError(
          payload?.error || payload?.message || res.message || `Transaction ${rawStatus.toLowerCase()}.`
        );
        setStep('failed');
        return;
      }

      await loadOverview();

      if (
        ['PENDING', 'PROCESSING', 'QUEUED', 'INITIATED', 'IN_PROGRESS', 'AWAITING_CONFIRMATION', 'CONFIRMING', 'SUBMITTED'].includes(
          rawStatus
        )
      ) {
        setStep('pending');
        onShowToast?.(
          `Transfer ${rawStatus.toLowerCase()} for ${formatAmount(parsedAmount, 'NGN')}.`
        );
        return;
      }

      setStep('success');
      onShowToast?.(
        `Transaction successful: ${formatAmount(parsedAmount, 'NGN')} from ${selectedAccount.name}.`
      );
    } catch (err: any) {
      setTransferError(
        err?.message || 'An unexpected error occurred while processing the transfer.'
      );
      setStep('failed');
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const executeWalletPrepare = async () => {
    if (submitLockRef.current || isSubmitting) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setTransferError(null);
    setStep('processing');

    try {
      const res = await BankingService.prepareWalletTransfer({
        recipient: recipientWalletAddress.trim(),
        amount: parsedAmount,
      });

      if (!res.success) {
        setTransferError(
          res.error?.message ||
            'Unable to prepare USDC wallet transfer. Please review details and retry.'
        );
        setStep('failed');
        return;
      }

      const prepared = res.data || {};
      setPreparedWalletData(prepared);
      setCompletedAt(new Date());

      const rawStatus = String(
        prepared?.status ?? prepared?.transaction?.status ?? ''
      )
        .trim()
        .toUpperCase();

      if (['FAILED', 'REJECTED', 'DECLINED', 'ERROR'].includes(rawStatus)) {
        setTransferError(
          prepared?.error || prepared?.message || res.message || 'Wallet transfer authorization failed.'
        );
        setStep('failed');
        return;
      }

      // Check whether a runtime Privy authorization redirect URL was provided.
      // Never treat preparation alone as a completed transfer.
      const authUrl =
        prepared?.authorizationUrl ||
        prepared?.authorization_url ||
        prepared?.privyAuthorizationUrl;
      if (typeof authUrl === 'string' && authUrl.startsWith('http')) {
        window.location.assign(authUrl);
        return;
      }

      if (['COMPLETED', 'SETTLED', 'CONFIRMED', 'SUCCESS', 'SUCCEEDED'].includes(rawStatus) && (prepared?.txHash || prepared?.transactionHash || prepared?.hash)) {
        await loadOverview();
        setStep('success');
        onShowToast?.(`Transaction successful: ${formatAmount(parsedAmount, 'USDC')}.`);
        return;
      }

      if (['PENDING', 'PROCESSING', 'CONFIRMING', 'SUBMITTED'].includes(rawStatus) && (prepared?.txHash || prepared?.transactionHash || prepared?.hash)) {
        await loadOverview();
        setStep('pending');
        return;
      }

      setStep('wallet_prepared');
      onShowToast?.(
        'USDC transfer prepared. Customer Privy authorization is required before broadcast.'
      );
    } catch (err: any) {
      setTransferError(
        err?.message || 'An unexpected error occurred while preparing the wallet transfer.'
      );
      setStep('failed');
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleConfirmTransfer = async () => {
    if (submitLockRef.current || isSubmitting) return;

    if (isWalletSource) {
      await executeWalletPrepare();
      return;
    }

    // For NGN transfers, display the secure transaction PIN modal after confirmation
    setPin('');
    setPinError(null);
    setShowPinModal(true);
  };

  const handlePinModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || isSubmitting) return;
    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setPinError('Enter your 4-digit transaction PIN.');
      return;
    }
    await executeNgnWithPin(cleanPin);
  };

  const handleReset = () => {
    setStep('form');
    setShowPinModal(false);
    setPinError(null);
    setAmountInput('');
    setPin('');
    setExternalAccountNumber('');
    setRecipientWalletAddress('');
    setValidationError(null);
    setTransferError(null);
    setNgnSuccessData(null);
    setPreparedWalletData(null);
    setCompletedAt(null);
    setRequestId(generateRequestId());
    lastAttemptKeyRef.current = '';
  };

  const copyValue = (val: string | undefined, key: string) => {
    if (!val) return;
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const verifiedNgnRecipientName =
    ngnSuccessData?.recipientName ||
    ngnSuccessData?.recipient?.name ||
    ngnSuccessData?.beneficiaryName ||
    ngnSuccessData?.accountName ||
    (destinationMode === 'internal' || isBillsSource
      ? selectedInternalDest?.name
      : undefined);

  const ngnTransactionFee =
    ngnSuccessData?.fee ??
    ngnSuccessData?.transactionFee ??
    ngnSuccessData?.charges;

  const ngnBackendStatus =
    ngnSuccessData?.status ??
    ngnSuccessData?.transaction?.status ??
    ngnSuccessData?.transfer?.status;

  const ngnReference =
    ngnSuccessData?.reference ||
    ngnSuccessData?.referenceNumber ||
    ngnSuccessData?.transactionId ||
    ngnSuccessData?.id ||
    requestId;

  const walletTxHash =
    preparedWalletData?.txHash ||
    preparedWalletData?.transactionHash ||
    preparedWalletData?.hash;

  const activeReferenceOrHash = isWalletSource
    ? walletTxHash ||
      preparedWalletData?.prepareId ||
      preparedWalletData?.preparationId ||
      preparedWalletData?.requestId ||
      preparedWalletData?.id ||
      '—'
    : String(ngnReference);

  const rawBackendTimestamp = isWalletSource
    ? preparedWalletData?.createdAt ??
      preparedWalletData?.timestamp ??
      preparedWalletData?.updatedAt
    : ngnSuccessData?.createdAt ??
      ngnSuccessData?.timestamp ??
      ngnSuccessData?.completedAt ??
      ngnSuccessData?.date;

  const formattedTransactionDateTime = (() => {
    const dt = rawBackendTimestamp
      ? new Date(rawBackendTimestamp)
      : completedAt;
    if (!dt || Number.isNaN(dt.getTime())) {
      return rawBackendTimestamp ? String(rawBackendTimestamp) : new Date().toLocaleString();
    }
    return dt.toLocaleString();
  })();

  const preparedStatus =
    preparedWalletData?.status ||
    preparedWalletData?.transaction?.status ||
    'Awaiting Privy Authorization';

  const preparedNetworkFee =
    preparedWalletData?.networkFee ??
    preparedWalletData?.gasFee ??
    preparedWalletData?.fee ??
    preparedWalletData?.estimatedFee;

  const preparedReference =
    preparedWalletData?.prepareId ||
    preparedWalletData?.preparationId ||
    preparedWalletData?.requestId ||
    preparedWalletData?.id;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Top Header & Tab Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1
            className={`text-xl font-bold tracking-tight font-sans ${
              isLight ? 'text-slate-900' : 'text-neutral-100'
            }`}
          >
            Transfers & Payees
          </h1>
          <p
            className={`text-xs mt-0.5 ${
              isLight ? 'text-slate-500' : 'text-neutral-400'
            }`}
          >
            NGN account transfers and Base Sepolia USDC wallet transfers
          </p>
        </div>

        {/* Tab Switcher */}
        <div
          className={`flex items-center p-1 rounded-xl border text-xs ${
            isLight
              ? 'bg-slate-100 border-slate-200'
              : 'bg-neutral-900 border-neutral-800'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setActiveTab('send');
            }}
            className={`px-4 py-1.5 rounded-lg font-medium transition-colors ${
              activeTab === 'send'
                ? isLight
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'bg-neutral-800 text-neutral-100 shadow-sm'
                : isLight
                ? 'text-slate-500 hover:text-slate-800'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            New Transfer
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('accounts')}
            className={`px-4 py-1.5 rounded-lg font-medium transition-colors ${
              activeTab === 'accounts'
                ? isLight
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'bg-neutral-800 text-neutral-100 shadow-sm'
                : isLight
                ? 'text-slate-500 hover:text-slate-800'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            WhalesVault Accounts ({overviewAccounts.length})
          </button>
        </div>
      </div>

      {overviewError && !isLoadingOverview && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            isLight
              ? 'border-amber-200 bg-amber-50 text-amber-800'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
          }`}
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{overviewError}</span>
          </div>
          <button
            type="button"
            onClick={loadOverview}
            className="inline-flex items-center gap-1 font-medium underline underline-offset-2 shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            Retry
          </button>
        </div>
      )}

      {activeTab === 'send' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left 2 Cols: Transfer Form / Confirmation / Prepared / Success */}
          <div
            className={`lg:col-span-2 rounded-2xl border p-6 md:p-8 ${
              isLight
                ? 'border-slate-200 bg-white shadow-xs'
                : 'border-neutral-800 bg-neutral-900/50'
            }`}
          >
            {step === 'form' && (
              <form onSubmit={handleProceedToConfirm} className="space-y-6">
                {/* Source Account Dropdown */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label
                      className={`block text-xs font-semibold ${
                        isLight ? 'text-slate-700' : 'text-neutral-300'
                      }`}
                    >
                      Source Account
                    </label>
                    <button
                      type="button"
                      onClick={loadOverview}
                      disabled={isLoadingOverview}
                      className={`text-[11px] font-mono inline-flex items-center gap-1 transition-colors ${
                        isLight
                          ? 'text-slate-500 hover:text-emerald-600'
                          : 'text-neutral-400 hover:text-emerald-400'
                      }`}
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${
                          isLoadingOverview ? 'animate-spin' : ''
                        }`}
                      />
                      <span>Refresh Balances</span>
                    </button>
                  </div>
                  <select
                    value={sourceAccountId}
                    onChange={(e) =>
                      handleSourceAccountChange(e.target.value as AccountId)
                    }
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-xs focus:outline-none ${
                      isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-600'
                        : 'bg-neutral-950 border-neutral-800 text-neutral-200 focus:border-neutral-700'
                    }`}
                  >
                    {overviewAccounts.map((acc) => {
                      const avail =
                        typeof acc.availableBalance === 'number'
                          ? acc.availableBalance
                          : acc.balance;
                      const balText =
                        isLoadingOverview && !overviewLoaded
                          ? 'Loading balance...'
                          : formatAmount(avail, acc.currency, acc.hasBalance);
                      const idText = acc.isWallet
                        ? acc.walletAddress
                          ? `${acc.walletAddress.slice(0, 6)}...${acc.walletAddress.slice(-4)}`
                          : 'Base Sepolia'
                        : acc.accountNumber
                        ? `•••• ${acc.accountNumber.slice(-4)}`
                        : acc.currency;
                      return (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} ({acc.currency}) — {balText} available ({idText})
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Dynamic Destination Section */}
                {!isWalletSource ? (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <label
                        className={`text-xs font-semibold ${
                          isLight ? 'text-slate-700' : 'text-neutral-300'
                        }`}
                      >
                        Destination Account
                      </label>

                      {!isBillsSource ? (
                        <div
                          className={`inline-flex p-0.5 rounded-lg border text-[11px] ${
                            isLight
                              ? 'bg-slate-100 border-slate-200'
                              : 'bg-neutral-950 border-neutral-800'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setDestinationMode('internal');
                              setValidationError(null);
                            }}
                            className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                              destinationMode === 'internal'
                                ? isLight
                                  ? 'bg-white text-slate-900 shadow-2xs'
                                  : 'bg-neutral-800 text-neutral-100'
                                : isLight
                                ? 'text-slate-500 hover:text-slate-800'
                                : 'text-neutral-400 hover:text-neutral-200'
                            }`}
                          >
                            My Accounts
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDestinationMode('external');
                              setValidationError(null);
                            }}
                            className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                              destinationMode === 'external'
                                ? isLight
                                  ? 'bg-white text-slate-900 shadow-2xs'
                                  : 'bg-neutral-800 text-neutral-100'
                                : isLight
                                ? 'text-slate-500 hover:text-slate-800'
                                : 'text-neutral-400 hover:text-neutral-200'
                            }`}
                          >
                            Other WhalesVault Customer
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] font-mono text-amber-500">
                          Internal account movements only
                        </span>
                      )}
                    </div>

                    {destinationMode === 'internal' || isBillsSource ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {internalDestinationCandidates.map((dest) => {
                          const isSelected = dest.id === selectedInternalDest?.id;
                          return (
                            <button
                              key={dest.id}
                              type="button"
                              onClick={() => {
                                setSelectedInternalDestId(dest.id);
                                setValidationError(null);
                              }}
                              className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all flex items-center gap-3 ${
                                isSelected
                                  ? isLight
                                    ? 'border-emerald-600 bg-emerald-50/50 ring-1 ring-emerald-500/20'
                                    : 'border-emerald-500/50 bg-neutral-900/90 ring-1 ring-emerald-500/20'
                                  : isLight
                                  ? 'border-slate-200 bg-slate-50/60 hover:bg-slate-100/70'
                                  : 'border-neutral-800 bg-neutral-950/60 hover:bg-neutral-900/50'
                              }`}
                            >
                              <div
                                className={`w-9 h-9 rounded-full border flex items-center justify-center shrink-0 ${
                                  isLight
                                    ? 'bg-white border-slate-200 text-emerald-600'
                                    : 'bg-neutral-800 border-neutral-700 text-emerald-400'
                                }`}
                              >
                                <Landmark className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <div
                                  className={`text-xs font-medium truncate ${
                                    isLight ? 'text-slate-900' : 'text-neutral-200'
                                  }`}
                                >
                                  {dest.name} (NGN)
                                </div>
                                <div
                                  className={`text-[10px] font-mono truncate ${
                                    isLight ? 'text-slate-500' : 'text-neutral-400'
                                  }`}
                                >
                                  {dest.accountNumber
                                    ? dest.accountNumber
                                    : 'Account number pending'}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div>
                        <label
                          className={`block text-[11px] font-mono uppercase mb-1.5 ${
                            isLight ? 'text-slate-500' : 'text-neutral-400'
                          }`}
                        >
                          Destination WhalesVault Account Number
                        </label>
                        <input
                          type="text"
                          value={externalAccountNumber}
                          onChange={(e) => {
                            setExternalAccountNumber(e.target.value);
                            setValidationError(null);
                          }}
                          placeholder="Enter recipient WhalesVault account number"
                          className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                            isLight
                              ? 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:border-emerald-600'
                              : 'bg-neutral-950 border-neutral-800 text-neutral-100 placeholder-neutral-600 focus:border-neutral-700'
                          }`}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <label
                        className={`text-xs font-semibold ${
                          isLight ? 'text-slate-700' : 'text-neutral-300'
                        }`}
                      >
                        Recipient Wallet Address
                      </label>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                          isLight
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {selectedAccount.network || 'Base Sepolia'} · Testnet
                      </span>
                    </div>
                    <input
                      type="text"
                      value={recipientWalletAddress}
                      onChange={(e) => {
                        setRecipientWalletAddress(e.target.value);
                        setValidationError(null);
                      }}
                      placeholder="0x..."
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-mono focus:outline-none ${
                        isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:border-emerald-600'
                          : 'bg-neutral-950 border-neutral-800 text-neutral-100 placeholder-neutral-600 focus:border-neutral-700'
                      }`}
                    />
                    <div
                      className={`p-3 rounded-xl border flex items-center justify-between text-xs ${
                        isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-700'
                          : 'bg-neutral-950/70 border-neutral-800 text-neutral-300'
                      }`}
                    >
                      <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                        Settlement Network
                      </span>
                      <span className="font-mono font-semibold text-emerald-500">
                        {selectedAccount.network || 'Base Sepolia'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Transfer Amount */}
                <div>
                  <label
                    className={`block text-xs font-semibold mb-2 ${
                      isLight ? 'text-slate-700' : 'text-neutral-300'
                    }`}
                  >
                    Transfer Amount ({selectedAccount.currency})
                  </label>
                  <div className="relative">
                    {!isWalletSource ? (
                      <span
                        className={`absolute left-4 top-1/2 -translate-y-1/2 text-lg font-mono ${
                          isLight ? 'text-slate-500' : 'text-neutral-400'
                        }`}
                      >
                        ₦
                      </span>
                    ) : (
                      <span
                        className={`absolute right-4 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold ${
                          isLight ? 'text-slate-500' : 'text-neutral-400'
                        }`}
                      >
                        USDC
                      </span>
                    )}
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={amountInput}
                      onChange={(e) => {
                        setAmountInput(e.target.value);
                        setValidationError(null);
                      }}
                      placeholder="0.00"
                      className={`w-full py-3 rounded-xl border text-lg font-mono tabular-nums focus:outline-none ${
                        !isWalletSource ? 'pl-9 pr-4' : 'pl-4 pr-16'
                      } ${
                        isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:border-emerald-600'
                          : 'bg-neutral-950 border-neutral-800 text-neutral-100 placeholder-neutral-600 focus:border-neutral-700'
                      }`}
                      required
                    />
                  </div>
                  {isInsufficientBalance && (
                    <div className="mt-2 text-xs text-rose-500 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Insufficient available balance in {selectedAccount.name}.</span>
                    </div>
                  )}
                </div>

                {validationError && (
                  <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-400 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{validationError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={
                    isInsufficientBalance ||
                    !Number.isFinite(parsedAmount) ||
                    parsedAmount <= 0
                  }
                  className="w-full py-3 rounded-xl bg-emerald-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-neutral-950 font-semibold text-xs hover:bg-emerald-400 transition-colors flex items-center justify-center gap-2"
                >
                  <span>
                    {isWalletSource ? 'Review USDC Transfer' : 'Review & Verify Transfer'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}

            {step === 'confirm' && (
              <div className="space-y-6">
                <div
                  className={`flex items-center gap-3 pb-4 border-b ${
                    isLight ? 'border-slate-100' : 'border-neutral-800'
                  }`}
                >
                  <div className="w-10 h-10 rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <h3
                      className={`text-sm font-semibold ${
                        isLight ? 'text-slate-900' : 'text-neutral-100'
                      }`}
                    >
                      Transaction Review & Authorization
                    </h3>
                    <p
                      className={`text-xs ${
                        isLight ? 'text-slate-500' : 'text-neutral-400'
                      }`}
                    >
                      {isWalletSource
                        ? 'Review wallet transfer details before Privy authorization'
                        : 'Review transfer details before confirming authorization'}
                    </p>
                  </div>
                </div>

                <div
                  className={`p-4 rounded-xl border space-y-3 text-xs ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950/80 border-neutral-800'
                  }`}
                >
                  {!isWalletSource ? (
                    <>
                      <div
                        className={`flex justify-between py-1 border-b ${
                          isLight ? 'border-slate-200/70' : 'border-neutral-800/60'
                        }`}
                      >
                        <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                          Source Account
                        </span>
                        <span
                          className={`font-mono font-medium ${
                            isLight ? 'text-slate-900' : 'text-neutral-200'
                          }`}
                        >
                          {selectedAccount.name} ({selectedAccount.currency})
                        </span>
                      </div>

                      {verifiedNgnRecipientName && (
                        <div
                          className={`flex justify-between py-1 border-b ${
                            isLight ? 'border-slate-200/70' : 'border-neutral-800/60'
                          }`}
                        >
                          <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                            Recipient Name
                          </span>
                          <span
                            className={`font-medium ${
                              isLight ? 'text-slate-900' : 'text-neutral-200'
                            }`}
                          >
                            {verifiedNgnRecipientName}
                          </span>
                        </div>
                      )}

                      <div
                        className={`flex justify-between py-1 border-b ${
                          isLight ? 'border-slate-200/70' : 'border-neutral-800/60'
                        }`}
                      >
                        <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                          Destination Account Number
                        </span>
                        <span
                          className={`font-mono ${
                            isLight ? 'text-slate-900' : 'text-neutral-200'
                          }`}
                        >
                          {resolvedDestinationAccountNumber}
                        </span>
                      </div>

                      <div
                        className={`flex justify-between py-1 ${
                          ngnTransactionFee !== undefined && ngnTransactionFee !== null
                            ? `border-b ${
                                isLight ? 'border-slate-200/70' : 'border-neutral-800/60'
                              }`
                            : ''
                        }`}
                      >
                        <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                          Transfer Amount
                        </span>
                        <span className="font-mono font-bold text-base text-emerald-500">
                          {formatAmount(parsedAmount, 'NGN')}
                        </span>
                      </div>

                      {ngnTransactionFee !== undefined && ngnTransactionFee !== null && (
                        <div className="flex justify-between py-1">
                          <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                            Transaction Fee
                          </span>
                          <span
                            className={`font-mono ${
                              isLight ? 'text-slate-900' : 'text-neutral-200'
                            }`}
                          >
                            {typeof ngnTransactionFee === 'number'
                              ? formatAmount(ngnTransactionFee, 'NGN')
                              : String(ngnTransactionFee)}
                          </span>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div
                        className={`flex justify-between gap-4 py-1 border-b ${
                          isLight ? 'border-slate-200/70' : 'border-neutral-800/60'
                        }`}
                      >
                        <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                          Source Wallet
                        </span>
                        <span
                          className={`font-mono text-right ${
                            isLight ? 'text-slate-900' : 'text-neutral-200'
                          }`}
                        >
                          {selectedAccount.name}
                          {selectedAccount.walletAddress
                            ? ` (${selectedAccount.walletAddress.slice(0, 6)}...${selectedAccount.walletAddress.slice(-4)})`
                            : ''}
                        </span>
                      </div>

                      <div
                        className={`flex justify-between gap-4 py-1 border-b ${
                          isLight ? 'border-slate-200/70' : 'border-neutral-800/60'
                        }`}
                      >
                        <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                          Recipient Wallet Address
                        </span>
                        <span
                          className={`font-mono break-all text-right ${
                            isLight ? 'text-slate-900' : 'text-neutral-200'
                          }`}
                        >
                          {recipientWalletAddress.trim()}
                        </span>
                      </div>

                      <div
                        className={`flex justify-between py-1 border-b ${
                          isLight ? 'border-slate-200/70' : 'border-neutral-800/60'
                        }`}
                      >
                        <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                          Transfer Amount
                        </span>
                        <span className="font-mono font-bold text-base text-emerald-500">
                          {formatAmount(parsedAmount, 'USDC')}
                        </span>
                      </div>

                      <div
                        className={`flex justify-between py-1 border-b ${
                          isLight ? 'border-slate-200/70' : 'border-neutral-800/60'
                        }`}
                      >
                        <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                          Network
                        </span>
                        <span className="font-mono text-emerald-500">
                          {selectedAccount.network || 'Base Sepolia'}
                        </span>
                      </div>

                      {preparedNetworkFee !== undefined && preparedNetworkFee !== null && (
                        <div
                          className={`flex justify-between py-1 border-b ${
                            isLight ? 'border-slate-200/70' : 'border-neutral-800/60'
                          }`}
                        >
                          <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                            Network Fee
                          </span>
                          <span
                            className={`font-mono ${
                              isLight ? 'text-slate-900' : 'text-neutral-200'
                            }`}
                          >
                            {typeof preparedNetworkFee === 'number'
                              ? formatAmount(preparedNetworkFee, 'USDC')
                              : String(preparedNetworkFee)}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-between py-1">
                        <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                          Authorization
                        </span>
                        <span
                          className={`font-mono ${
                            isLight ? 'text-slate-800' : 'text-neutral-200'
                          }`}
                        >
                          Privy Customer Authorization
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {transferError && (
                  <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-400 flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-semibold">Transfer Failed</div>
                      <div>{transferError}</div>
                      {!isWalletSource && (
                        <div className="text-[11px] font-mono opacity-80">
                          Retrying will reuse requestId: {requestId}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      setStep('form');
                      setTransferError(null);
                    }}
                    className={`flex-1 py-2.5 rounded-xl border text-xs font-medium disabled:opacity-50 ${
                      isLight
                        ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                        : 'bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800'
                    }`}
                  >
                    Back to Edit
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleConfirmTransfer}
                    className="flex-1 py-2.5 rounded-xl bg-emerald-500 text-xs font-semibold text-neutral-950 hover:bg-emerald-400 flex items-center justify-center gap-2 shadow-sm disabled:opacity-60"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>
                          {isWalletSource ? 'Preparing Transfer...' : 'Processing Transfer...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {transferError ? 'Retry Transfer' : 'Confirm Transfer'}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {step === 'processing' && (
              <div className="py-14 text-center space-y-4">
                <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto">
                  <Loader2 className="w-8 h-8 text-emerald-500 animate-spin" />
                </div>
                <h3
                  className={`text-lg font-bold ${
                    isLight ? 'text-slate-900' : 'text-neutral-100'
                  }`}
                >
                  Processing Transaction
                </h3>
                <p
                  className={`text-xs max-w-md mx-auto ${
                    isLight ? 'text-slate-500' : 'text-neutral-400'
                  }`}
                >
                  {isWalletSource
                    ? `Preparing ${formatAmount(parsedAmount, 'USDC')} transfer on ${
                        selectedAccount.network || 'Base Sepolia'
                      } and awaiting backend response...`
                    : `Verifying authorization and submitting ${formatAmount(
                        parsedAmount,
                        'NGN'
                      )} from ${selectedAccount.name}...`}
                </p>
              </div>
            )}

            {step === 'wallet_prepared' && (
              <div className="py-6 space-y-5">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
                    <Wallet className="w-5 h-5 text-amber-400" />
                  </div>
                  <div>
                    <div className="text-[11px] font-mono uppercase text-amber-500 font-semibold">
                      {String(preparedStatus)}
                    </div>
                    <h3
                      className={`text-base font-bold mt-0.5 ${
                        isLight ? 'text-slate-900' : 'text-neutral-100'
                      }`}
                    >
                      USDC Transfer Prepared (Authorization Required)
                    </h3>
                    <p
                      className={`text-xs mt-1 ${
                        isLight ? 'text-slate-500' : 'text-neutral-400'
                      }`}
                    >
                      Your Base Sepolia USDC transfer has been prepared by the backend and requires customer authorization via Privy to sign and broadcast.
                    </p>
                  </div>
                </div>

                <div
                  className={`p-4 rounded-xl border text-xs space-y-2.5 font-mono ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950 border-neutral-800'
                  }`}
                >
                  <div className="flex justify-between">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Backend Status:
                    </span>
                    <span className="text-amber-500 font-semibold">{String(preparedStatus)}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Source Wallet:
                    </span>
                    <span
                      className={`break-all text-right ${
                        isLight ? 'text-slate-900' : 'text-neutral-200'
                      }`}
                    >
                      {selectedAccount.name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Recipient Wallet:
                    </span>
                    <span
                      className={`break-all text-right ${
                        isLight ? 'text-slate-900' : 'text-neutral-200'
                      }`}
                    >
                      {recipientWalletAddress.trim()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Amount:
                    </span>
                    <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                      {formatAmount(parsedAmount, 'USDC')}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Network:
                    </span>
                    <span className="text-emerald-500">
                      {selectedAccount.network || 'Base Sepolia'}
                    </span>
                  </div>
                  {preparedNetworkFee !== undefined && preparedNetworkFee !== null && (
                    <div className="flex justify-between">
                      <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                        Network Fee:
                      </span>
                      <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                        {typeof preparedNetworkFee === 'number'
                          ? formatAmount(preparedNetworkFee, 'USDC')
                          : String(preparedNetworkFee)}
                      </span>
                    </div>
                  )}
                  {preparedReference && (
                    <div className="flex justify-between">
                      <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                        Preparation Ref:
                      </span>
                      <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                        {String(preparedReference)}
                      </span>
                    </div>
                  )}
                </div>

                <div
                  className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                    isLight
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                  }`}
                >
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Privy customer wallet authorization SDK/provider is not mounted in this frontend build, so client-side transaction signing cannot be completed here.
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setStep('form')}
                    className={`px-4 py-2 rounded-xl border text-xs font-medium ${
                      isLight
                        ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                        : 'bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800'
                    }`}
                  >
                    Back to Edit
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="px-4 py-2 rounded-xl bg-emerald-500 text-xs font-semibold text-neutral-950 hover:bg-emerald-400"
                  >
                    Make Another Transfer
                  </button>
                </div>
              </div>
            )}

            {step === 'pending' && (
              <div className="py-8 text-center space-y-4">
                <div className="w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto">
                  <Clock className="w-8 h-8 text-amber-400" />
                </div>
                <div className="text-[11px] font-mono uppercase text-amber-500 font-semibold">
                  {isWalletSource
                    ? String(preparedStatus)
                    : String(ngnBackendStatus || 'PENDING')}
                </div>
                <h3
                  className={`text-lg font-bold ${
                    isLight ? 'text-slate-900' : 'text-neutral-100'
                  }`}
                >
                  Transaction Pending
                </h3>
                <p
                  className={`text-xs max-w-md mx-auto ${
                    isLight ? 'text-slate-500' : 'text-neutral-400'
                  }`}
                >
                  Your transfer is still awaiting final confirmation from the backend. Current status:{' '}
                  <span className="font-mono font-semibold text-amber-500">
                    {isWalletSource
                      ? String(preparedStatus)
                      : String(ngnBackendStatus || 'PENDING')}
                  </span>
                  .
                </p>

                <div
                  className={`p-4 rounded-xl border max-w-md mx-auto text-xs space-y-2.5 text-left font-mono ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950 border-neutral-800'
                  }`}
                >
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Source Account:
                    </span>
                    <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                      {selectedAccount.name} ({selectedAccount.currency})
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Recipient:
                    </span>
                    <span
                      className={`break-all text-right ${
                        isLight ? 'text-slate-900' : 'text-neutral-200'
                      }`}
                    >
                      {isWalletSource
                        ? recipientWalletAddress.trim()
                        : verifiedNgnRecipientName
                        ? `${verifiedNgnRecipientName} · ${resolvedDestinationAccountNumber}`
                        : resolvedDestinationAccountNumber}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Amount:
                    </span>
                    <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                      {formatAmount(parsedAmount, selectedAccount.currency)} ({selectedAccount.currency})
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      {isWalletSource ? 'Tx Hash / Ref:' : 'Reference:'}
                    </span>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-amber-500 truncate">
                        {activeReferenceOrHash}
                      </span>
                      {activeReferenceOrHash !== '—' && (
                        <button
                          type="button"
                          onClick={() => copyValue(activeReferenceOrHash, 'pending-ref')}
                          className="text-amber-500 shrink-0"
                          aria-label="Copy transaction reference"
                        >
                          {copiedId === 'pending-ref' ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Date & Time:
                    </span>
                    <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                      {formattedTransactionDateTime}
                    </span>
                  </div>
                </div>

                <div className="pt-4 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={loadOverview}
                    disabled={isLoadingOverview}
                    className={`px-4 py-2 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 ${
                      isLight
                        ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                        : 'bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800'
                    }`}
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isLoadingOverview ? 'animate-spin' : ''}`}
                    />
                    <span>Refresh Balances</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="px-4 py-2 rounded-xl bg-emerald-500 text-xs font-semibold text-neutral-950 hover:bg-emerald-400"
                  >
                    Make Another Transfer
                  </button>
                </div>
              </div>
            )}

            {step === 'failed' && (
              <div className="py-8 text-center space-y-4">
                <div className="w-16 h-16 rounded-full bg-rose-500/10 border border-rose-500/30 flex items-center justify-center mx-auto">
                  <AlertCircle className="w-8 h-8 text-rose-400" />
                </div>
                <h3
                  className={`text-lg font-bold ${
                    isLight ? 'text-slate-900' : 'text-neutral-100'
                  }`}
                >
                  Transaction Failed
                </h3>
                <p className="text-xs max-w-md mx-auto text-rose-400">
                  {transferError || 'The transaction could not be completed.'}
                </p>

                <div
                  className={`p-4 rounded-xl border max-w-md mx-auto text-xs space-y-2 text-left font-mono ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950 border-neutral-800'
                  }`}
                >
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Source Account:
                    </span>
                    <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                      {selectedAccount.name} ({selectedAccount.currency})
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Recipient:
                    </span>
                    <span
                      className={`break-all text-right ${
                        isLight ? 'text-slate-900' : 'text-neutral-200'
                      }`}
                    >
                      {isWalletSource
                        ? recipientWalletAddress.trim()
                        : resolvedDestinationAccountNumber}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Amount:
                    </span>
                    <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                      {formatAmount(parsedAmount, selectedAccount.currency)} ({selectedAccount.currency})
                    </span>
                  </div>
                  {!isWalletSource && (
                    <div className="flex justify-between gap-3">
                      <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                        Request ID:
                      </span>
                      <span className="text-neutral-400 truncate">{requestId}</span>
                    </div>
                  )}
                </div>

                <div className="pt-4 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setStep('form');
                      setTransferError(null);
                    }}
                    className={`px-4 py-2 rounded-xl border text-xs font-medium ${
                      isLight
                        ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                        : 'bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800'
                    }`}
                  >
                    Back to Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTransferError(null);
                      if (isWalletSource) {
                        executeWalletPrepare();
                      } else {
                        setPin('');
                        setPinError(null);
                        setShowPinModal(true);
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-500 text-xs font-semibold text-neutral-950 hover:bg-emerald-400 inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Transaction</span>
                  </button>
                </div>
              </div>
            )}

            {step === 'success' && (
              <div className="py-8 text-center space-y-4">
                <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400" />
                </div>
                <h3
                  className={`text-lg font-bold ${
                    isLight ? 'text-slate-900' : 'text-neutral-100'
                  }`}
                >
                  Transaction Successful
                </h3>
                <p
                  className={`text-xs max-w-md mx-auto ${
                    isLight ? 'text-slate-500' : 'text-neutral-400'
                  }`}
                >
                  Your transfer of{' '}
                  <span className="font-mono font-semibold text-emerald-500">
                    {formatAmount(parsedAmount, selectedAccount.currency)}
                  </span>{' '}
                  has been confirmed and balances have been refreshed.
                </p>

                <div
                  className={`p-4 rounded-xl border max-w-md mx-auto text-xs space-y-2.5 text-left font-mono ${
                    isLight
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-neutral-950 border-neutral-800'
                  }`}
                >
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Source Account:
                    </span>
                    <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                      {selectedAccount.name} ({selectedAccount.currency})
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Recipient Details:
                    </span>
                    <span
                      className={`break-all text-right ${
                        isLight ? 'text-slate-900' : 'text-neutral-200'
                      }`}
                    >
                      {isWalletSource
                        ? recipientWalletAddress.trim()
                        : verifiedNgnRecipientName
                        ? `${verifiedNgnRecipientName} · ${resolvedDestinationAccountNumber}`
                        : resolvedDestinationAccountNumber}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Amount & Currency:
                    </span>
                    <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                      {formatAmount(parsedAmount, selectedAccount.currency)} ({selectedAccount.currency})
                    </span>
                  </div>
                  {!isWalletSource &&
                    ngnTransactionFee !== undefined &&
                    ngnTransactionFee !== null && (
                      <div className="flex justify-between gap-3">
                        <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                          Fee:
                        </span>
                        <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                          {typeof ngnTransactionFee === 'number'
                            ? formatAmount(ngnTransactionFee, 'NGN')
                            : String(ngnTransactionFee)}
                        </span>
                      </div>
                    )}
                  {!isWalletSource && ngnBackendStatus && (
                    <div className="flex justify-between gap-3">
                      <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                        Status:
                      </span>
                      <span className="text-emerald-500 font-semibold">
                        {String(ngnBackendStatus)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between items-center gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      {isWalletSource ? 'Blockchain Tx Hash:' : 'Transaction Reference:'}
                    </span>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-emerald-500 truncate">
                        {activeReferenceOrHash}
                      </span>
                      {activeReferenceOrHash !== '—' && (
                        <button
                          type="button"
                          onClick={() => copyValue(activeReferenceOrHash, 'success-ref')}
                          className="text-emerald-500 shrink-0"
                          aria-label="Copy transaction reference"
                        >
                          {copiedId === 'success-ref' ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                      Date & Time:
                    </span>
                    <span className={isLight ? 'text-slate-900' : 'text-neutral-200'}>
                      {formattedTransactionDateTime}
                    </span>
                  </div>
                </div>

                <div className="pt-4 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="px-4 py-2 rounded-xl bg-emerald-500 text-xs font-semibold text-neutral-950 hover:bg-emerald-400"
                  >
                    Make Another Transfer
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Col: Selected Account Summary & Transfer Rules */}
          <div className="space-y-6">
            <div
              className={`p-5 rounded-2xl border space-y-3 ${
                isLight
                  ? 'border-slate-200 bg-white shadow-xs'
                  : 'border-neutral-800 bg-neutral-900/50'
              }`}
            >
              <div
                className={`text-xs font-semibold ${
                  isLight ? 'text-slate-900' : 'text-neutral-200'
                }`}
              >
                Selected Source Account
              </div>
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                    Account
                  </span>
                  <span
                    className={`font-medium ${
                      isLight ? 'text-slate-900' : 'text-neutral-200'
                    }`}
                  >
                    {selectedAccount.name}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                    Currency
                  </span>
                  <span
                    className={`font-mono ${
                      isLight ? 'text-slate-900' : 'text-neutral-200'
                    }`}
                  >
                    {selectedAccount.currency}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                    Available Balance
                  </span>
                  <span className="font-mono font-bold text-emerald-500 tabular-nums">
                    {isLoadingOverview && !overviewLoaded
                      ? '...'
                      : formatAmount(
                          availableBalance,
                          selectedAccount.currency,
                          selectedAccount.hasBalance
                        )}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                    {isWalletSource ? 'Wallet Address' : 'Account Number'}
                  </span>
                  <span
                    className={`font-mono truncate ${
                      isLight ? 'text-slate-900' : 'text-neutral-200'
                    }`}
                  >
                    {isWalletSource
                      ? selectedAccount.walletAddress
                        ? `${selectedAccount.walletAddress.slice(0, 6)}...${selectedAccount.walletAddress.slice(-4)}`
                        : '—'
                      : selectedAccount.accountNumber || '—'}
                  </span>
                </div>
                {isWalletSource && (
                  <div className="flex justify-between">
                    <span className={isLight ? 'text-slate-500' : 'text-neutral-400'}>
                      Network
                    </span>
                    <span
                      className={`font-mono ${
                        isLight ? 'text-slate-900' : 'text-neutral-200'
                      }`}
                    >
                      {selectedAccount.network || 'Base Sepolia'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div
              className={`p-5 rounded-2xl border space-y-3 text-xs ${
                isLight
                  ? 'border-slate-200 bg-white shadow-xs'
                  : 'border-neutral-800 bg-neutral-900/50'
              }`}
            >
              <div
                className={`flex items-center gap-2 font-semibold ${
                  isLight ? 'text-slate-900' : 'text-neutral-200'
                }`}
              >
                <Info className="w-4 h-4 text-emerald-500" />
                <span>Account Transfer Rules</span>
              </div>
              <p
                className={`text-[11px] leading-relaxed ${
                  isLight ? 'text-slate-500' : 'text-neutral-400'
                }`}
              >
                {isWalletSource
                  ? 'USD Wallet transfers use USDC on Base Sepolia. After preparation, customer authorization via Privy is required before broadcast.'
                  : isBillsSource
                  ? 'Bills Account transfers are restricted to your own eligible internal NGN accounts and require your 4-digit transaction PIN.'
                  : 'NGN transfers from this account support eligible internal account movements and transfers to other WhalesVault customers, verified with your 4-digit transaction PIN.'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Real WhalesVault Accounts Directory Tab */}
      {activeTab === 'accounts' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div
              className={`text-xs ${
                isLight ? 'text-slate-500' : 'text-neutral-400'
              }`}
            >
              WhalesVault accounts retrieved from banking overview
            </div>
            <button
              type="button"
              onClick={loadOverview}
              disabled={isLoadingOverview}
              className={`px-3.5 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                isLight
                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-200 hover:bg-neutral-850'
              }`}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingOverview ? 'animate-spin' : ''}`}
              />
              <span>Refresh Accounts</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {overviewAccounts.map((acc) => {
              const identifier = acc.isWallet
                ? acc.walletAddress || ''
                : acc.accountNumber || '';
              return (
                <div
                  key={acc.id}
                  className={`p-5 rounded-2xl border flex flex-col justify-between ${
                    isLight
                      ? 'border-slate-200 bg-white shadow-xs'
                      : 'border-neutral-800 bg-neutral-900/50'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span
                        className={`text-[10px] font-mono uppercase ${
                          isLight ? 'text-slate-500' : 'text-neutral-400'
                        }`}
                      >
                        {acc.currency}
                      </span>
                      {acc.isWallet && (
                        <span className="text-[10px] font-mono text-amber-500">
                          {acc.network || 'Base Sepolia'}
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-sm font-semibold ${
                        isLight ? 'text-slate-900' : 'text-neutral-100'
                      }`}
                    >
                      {acc.name}
                    </div>
                    <div
                      className={`mt-2 text-lg font-bold tabular-nums ${
                        isLight ? 'text-slate-900' : 'text-neutral-100'
                      }`}
                    >
                      {formatAmount(acc.balance, acc.currency, acc.hasBalance)}
                    </div>

                    <div
                      className={`mt-3 p-2.5 rounded-xl border text-[11px] font-mono flex items-center justify-between gap-2 ${
                        isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-700'
                          : 'bg-neutral-950 border-neutral-800 text-neutral-300'
                      }`}
                    >
                      <span className="truncate">
                        {identifier || '—'}
                      </span>
                      {identifier && (
                        <button
                          type="button"
                          onClick={() => copyValue(identifier, acc.id)}
                          className="text-emerald-500 shrink-0"
                          aria-label={`Copy ${acc.name} identifier`}
                        >
                          {copiedId === acc.id ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    className={`mt-4 pt-3 border-t flex items-center justify-between ${
                      isLight ? 'border-slate-100' : 'border-neutral-800/80'
                    }`}
                  >
                    <span
                      className={`text-[10px] font-mono ${
                        isLight ? 'text-slate-500' : 'text-neutral-400'
                      }`}
                    >
                      {acc.status || 'Active'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        handleSourceAccountChange(acc.id);
                        setActiveTab('send');
                      }}
                      className="text-xs text-emerald-500 hover:text-emerald-400 font-medium flex items-center gap-1"
                    >
                      <span>Transfer</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {/* Transaction PIN Authorization Modal for NGN Transfers */}
      {showPinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150">
          <div
            className={`w-full max-w-sm rounded-2xl border p-6 shadow-2xl relative ${
              isLight
                ? 'border-slate-200 bg-white text-slate-900'
                : 'border-neutral-800 bg-neutral-900 text-neutral-100'
            }`}
          >
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                setShowPinModal(false);
                setPinError(null);
              }}
              aria-label="Close PIN authorization modal"
              className={`absolute right-4 top-4 p-1.5 rounded-lg transition-colors ${
                isLight
                  ? 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                  : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800'
              }`}
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4 text-emerald-500" />
              </div>
              <div>
                <h3 className="text-sm font-bold">Transaction PIN Authorization</h3>
                <p
                  className={`text-xs ${
                    isLight ? 'text-slate-500' : 'text-neutral-400'
                  }`}
                >
                  Enter your 4-digit PIN to authorize this NGN transfer
                </p>
              </div>
            </div>

            <div
              className={`p-3 rounded-xl border text-xs space-y-1.5 mb-4 font-mono ${
                isLight
                  ? 'bg-slate-50 border-slate-200'
                  : 'bg-neutral-950 border-neutral-800'
              }`}
            >
              <div className="flex justify-between">
                <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                  Amount:
                </span>
                <span className="font-bold text-emerald-500">
                  {formatAmount(parsedAmount, 'NGN')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                  Destination:
                </span>
                <span>{resolvedDestinationAccountNumber}</span>
              </div>
            </div>

            <form onSubmit={handlePinModalSubmit} className="space-y-4">
              <div>
                <label
                  className={`block text-xs font-semibold mb-1.5 ${
                    isLight ? 'text-slate-700' : 'text-neutral-300'
                  }`}
                >
                  4-Digit Transaction PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoFocus
                  maxLength={4}
                  value={pin}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 4);
                    setPin(digitsOnly);
                    setPinError(null);
                  }}
                  placeholder="••••"
                  className={`w-full px-4 py-3 rounded-xl border text-center text-lg font-mono tracking-[0.5em] focus:outline-none ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:border-emerald-600'
                      : 'bg-neutral-950 border-neutral-800 text-neutral-100 placeholder-neutral-600 focus:border-emerald-500'
                  }`}
                  required
                />
              </div>

              {pinError && (
                <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-400 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{pinError}</span>
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    setShowPinModal(false);
                    setPinError(null);
                  }}
                  className={`flex-1 py-2.5 rounded-xl border text-xs font-medium ${
                    isLight
                      ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                      : 'bg-neutral-800 border-neutral-700 text-neutral-300 hover:bg-neutral-750'
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || pin.length !== 4}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-neutral-950 text-xs font-semibold hover:bg-emerald-400 transition-colors"
                >
                  Authorize & Submit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
