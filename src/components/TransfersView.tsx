import React, { useState, useEffect, useRef } from 'react';
import { clearPendingTransfer, loadPendingTransfer, savePendingTransfer } from '../utils/pendingTransfer';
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
import { getAddress } from 'viem';
import { usePrivy, useWallets, useSendTransaction } from '@privy-io/react-auth';
import {
  BankingService,
  OverviewAccountCard,
  TransactionIntent,
  UsdcTransferStatus,
  toApiError,
} from '../services/bankingService';
import {
  CHAIN_ID,
  HASH_REGEX,
  ensureWalletConnected,
  isEmbeddedEthereumWallet,
  isUserRejection,
  publicClient,
  validatePreparedTransfer,
} from './wallet/UsdcTransfer';

type AccountId = 'current' | 'savings' | 'bills' | 'usd-wallet';

interface TransfersViewProps {
  /** Signed-in WhalesVault customer id; used to verify the Privy wallet belongs to this customer. */
  customerId?: string;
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

// Amounts are validated and sent as exact decimal strings (never floats).
const NGN_AMOUNT_PATTERN = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
const USDC_AMOUNT_PATTERN = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/;
// Sandbox safety limit already enforced by the wallet signing validation.
const MAX_USDC_PER_TRANSFER = 1;

function isValidEvmAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address.trim());
}

export const TransfersView: React.FC<TransfersViewProps> = ({
  customerId,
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
  const [pinMode, setPinMode] = useState<'verify' | 'setup'>('verify');
  const [confirmPinInput, setConfirmPinInput] = useState<string>('');
  const [isAuthorizing, setIsAuthorizing] = useState<boolean>(false);

  // Recipient verification (NGN, other customers) and uncertain-outcome handling
  const [resolvedRecipient, setResolvedRecipient] = useState<{
    displayName: string;
    isOwnAccount: boolean;
  } | null>(null);
  const [isVerifyingRecipient, setIsVerifyingRecipient] = useState<boolean>(false);
  const [uncertainMessage, setUncertainMessage] = useState<string | null>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);

  // Privy wallet (USDC signing)
  const { ready: privyReady, authenticated, user: privyUser } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { sendTransaction } = useSendTransaction();
  const signLockRef = useRef<boolean>(false);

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
        // hasBalance comes from the backend mapping: true only for a verified balance.
        setOverviewAccounts(res.data);
        setOverviewLoaded(true);
      } else {
        setOverviewError(
          toApiError(res.error).message || 'Unable to retrieve account balances from backend.'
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

  const clearTransferOutcome = () => {
    setTransferError(null);
    setNgnSuccessData(null);
    setPreparedWalletData(null);
    setCompletedAt(null);
    setUncertainMessage(null);
    setResolvedRecipient(null);
    signLockRef.current = false;
  };

  // A definitive failure means nothing was processed, so a fresh requestId is safe.
  const issueFreshRequestId = () => {
    setRequestId(generateRequestId());
    lastAttemptKeyRef.current = '';
  };

  const handleProceedToConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isVerifyingRecipient) return;
    setValidationError(null);
    setTransferError(null);
    setResolvedRecipient(null);

    const amountText = amountInput.trim();
    const amountPattern = isWalletSource ? USDC_AMOUNT_PATTERN : NGN_AMOUNT_PATTERN;

    if (!amountPattern.test(amountText) || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setValidationError(
        `Enter a valid amount greater than 0 ${selectedAccount.currency} (up to ${
          isWalletSource ? 6 : 2
        } decimal places).`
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
      if (parsedAmount > MAX_USDC_PER_TRANSFER) {
        setValidationError(
          `Testnet limit: up to ${MAX_USDC_PER_TRANSFER} USDC per transfer.`
        );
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

    // Transfers to another customer must be verified before the customer authorizes.
    if (!(isBillsSource || destinationMode === 'internal')) {
      setIsVerifyingRecipient(true);
      try {
        const lookup = await BankingService.resolveRecipient(
          resolvedDestinationAccountNumber,
          selectedAccount.purpose
        );
        if (!lookup.success || !lookup.data) {
          setValidationError(toApiError(lookup.error).message);
          return;
        }
        setResolvedRecipient({
          displayName: lookup.data.displayName,
          isOwnAccount: lookup.data.isOwnAccount,
        });
      } finally {
        setIsVerifyingRecipient(false);
      }
    }

    // Generate a new requestId only when the transfer parameters change (reuse on retry)
    const sig = getAttemptSignature();
    if (lastAttemptKeyRef.current !== sig) {
      setRequestId(generateRequestId());
      lastAttemptKeyRef.current = sig;
    }

    setStep('confirm');
  };

  // The PIN is verified for THIS exact transaction; the backend returns a short-lived
  // authorization that only this transfer (recipient, amount, source, requestId) can use.
  const buildIntent = (): TransactionIntent =>
    isWalletSource
      ? {
          type: 'USDC_TRANSFER',
          recipient: recipientWalletAddress.trim(),
          amount: amountInput.trim(),
        }
      : {
          type: 'NGN_TRANSFER',
          requestId,
          sourcePurpose: selectedAccount.purpose || selectedAccount.id.toUpperCase(),
          destinationAccountNumber: resolvedDestinationAccountNumber,
          amount: amountInput.trim(),
        };

  const openPinModal = async () => {
    setPin('');
    setConfirmPinInput('');
    setPinError(null);
    setPinMode('verify');
    setShowPinModal(true);

    const status = await BankingService.getTransactionPinStatus();
    if (!status.success || !status.data) {
      setPinError(toApiError(status.error).message);
      return;
    }
    if (!status.data.hasTransactionPin) {
      setPinMode('setup');
    } else if (status.data.locked) {
      setPinError(
        `PIN entry is temporarily locked${
          status.data.lockedUntil
            ? ` until ${new Date(status.data.lockedUntil).toLocaleTimeString()}`
            : ''
        }.`
      );
    }
  };

  const reportUncertainNgn = (message: string) => {
    setNgnSuccessData({ status: 'UNCERTAIN', reference: requestId });
    setUncertainMessage(message);
    setCompletedAt(new Date());
    setStep('pending');
  };

  const executeNgnWithToken = async (authorizationToken: string) => {
    if (submitLockRef.current || isSubmitting) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setTransferError(null);
    setUncertainMessage(null);
    setPinError(null);
    setStep('processing');

    const uncertainText =
      'We could not confirm whether this transfer was processed. Do not repeat it. Use "Check Status" to find out.';

    try {
      if (isBillsSource && destinationMode !== 'internal') {
        setTransferError(
          'Bills Account transfers are restricted to permitted internal account movements.'
        );
        setStep('failed');
        return;
      }

      const res = await BankingService.executeNgnTransfer({
        sourcePurpose: selectedAccount.purpose || selectedAccount.id.toUpperCase(),
        destinationAccountNumber: resolvedDestinationAccountNumber,
        amount: amountInput.trim(),
        requestId,
        authorizationToken,
      });

      if (!res.success) {
        const err = toApiError(res.error);
        const definitive = typeof err.status === 'number' && err.status >= 400 && err.status < 500;
        if (definitive) {
          // Rejected before anything was processed.
          setTransferError(err.message);
          issueFreshRequestId();
          setStep('failed');
        } else {
          // 5xx / network: the outcome is unknown. Never shown as failure, never retried automatically.
          reportUncertainNgn(uncertainText);
        }
        return;
      }

      const payload = res.data || {};
      setNgnSuccessData(payload);
      setCompletedAt(new Date());

      const status = String(payload?.status ?? '').trim().toUpperCase();

      if (status === 'CONFIRMED' || status === 'ALREADY_CONFIRMED') {
        await loadOverview();
        setStep('success');
        onShowToast?.(
          `Transaction successful: ${formatAmount(parsedAmount, 'NGN')} from ${selectedAccount.name}.`
        );
        return;
      }

      if (status === 'FAILED') {
        setTransferError(payload?.error || 'Transaction failed.');
        issueFreshRequestId();
        setStep('failed');
        return;
      }

      // IN_PROGRESS or any unrecognised status is never reported as success.
      setStep('pending');
      onShowToast?.(`Transfer in progress for ${formatAmount(parsedAmount, 'NGN')}.`);
    } catch (err: any) {
      reportUncertainNgn(uncertainText);
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  // ---- USDC: prepare (backend) -> approve & sign (customer's Privy wallet) -> record -> confirm ----

  const resolveSigningWallet = async () => {
    if (!privyReady || !authenticated || !privyUser?.id) {
      throw new Error('Your Privy session is not active. Wait a moment or sign in again.');
    }
    if (!walletsReady) {
      throw new Error('Your wallet is still initializing. Try again in a moment.');
    }

    const res = await BankingService.getWallet();
    const registered = res.success ? res.data : null;
    if (!registered) {
      throw new Error('No registered USD Wallet was found for this account.');
    }
    if (
      (customerId && registered.userId !== customerId) ||
      registered.privyUserId !== privyUser.id ||
      registered.chainId !== CHAIN_ID
    ) {
      throw new Error('Wallet verification failed. Sign in to the correct customer account.');
    }

    const wallet = wallets.find(
      (candidate) =>
        isEmbeddedEthereumWallet(candidate) &&
        candidate.address.toLowerCase() === String(registered.address).toLowerCase()
    );
    if (!wallet) {
      throw new Error('Your registered wallet is not available in this Privy session.');
    }
    return wallet;
  };

  const executeWalletPrepare = async (authorizationToken: string) => {
    if (submitLockRef.current || isSubmitting) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setTransferError(null);
    setUncertainMessage(null);
    setStep('processing');

    try {
      const recipient = recipientWalletAddress.trim();
      const res = await BankingService.prepareWalletTransfer({
        recipient,
        amount: amountInput.trim(),
        authorizationToken,
      });

      if (!res.success || !res.data) {
        // Nothing has been signed or sent at this point.
        setTransferError(
          toApiError(res.error).message ||
            'Unable to prepare USDC wallet transfer. Please review details and retry.'
        );
        setStep('failed');
        return;
      }

      const prepared = res.data;

      // Independent client-side validation of the backend's instructions before anything is signed.
      const wallet = await resolveSigningWallet();
      validatePreparedTransfer(prepared, wallet.address, recipient, amountInput.trim());

      setPreparedWalletData(prepared);
      setCompletedAt(new Date());
      setStep('wallet_prepared');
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

  const applyWalletStatus = async (status: UsdcTransferStatus) => {
    setPreparedWalletData((prev: any) => ({
      ...(prev || {}),
      ...status,
      txHash: status.transactionHash ?? prev?.txHash,
    }));

    if (status.status === 'CONFIRMED') {
      await loadOverview();
      setUncertainMessage(null);
      setStep('success');
      onShowToast?.(`Transaction successful: ${formatAmount(parsedAmount, 'USDC')}.`);
      return;
    }

    if (status.status === 'FAILED') {
      setTransferError(
        status.errorCode === 'TX_REVERTED'
          ? 'The transaction was reverted on Base Sepolia. No USDC was moved.'
          : 'The USDC transfer failed.'
      );
      setStep('failed');
      return;
    }

    setUncertainMessage(
      status.status === 'NEEDS_RECONCILIATION'
        ? 'This transaction needs verification and has been flagged for review. Do not send it again.'
        : null
    );
    setStep('pending');
  };

  // Records the broadcast hash with the backend. Safe to repeat: the backend is idempotent per hash.
  const recordWalletHash = async (operationId: string, hash: string) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const res = await BankingService.submitWalletTransfer(operationId, hash);
      if (res.success && res.data) {
        await applyWalletStatus(res.data);
        return true;
      }
      const err = toApiError(res.error);
      if (typeof err.status === 'number' && err.status >= 400 && err.status < 500) {
        setUncertainMessage(err.message);
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    setUncertainMessage(
      'Your transaction was broadcast but could not be recorded yet. Do not send it again; use "Check Status".'
    );
    return false;
  };

  const signAndSubmitWallet = async () => {
    const prepared = preparedWalletData;
    if (signLockRef.current || !prepared?.operationId) return;
    signLockRef.current = true;
    setIsSubmitting(true);
    setTransferError(null);

    const recipient = recipientWalletAddress.trim();
    let nonceBefore: number | null = null;
    let hash: `0x${string}` | null = null;
    let walletAddress = '';

    try {
      const wallet = await resolveSigningWallet();
      walletAddress = wallet.address;
      validatePreparedTransfer(prepared, wallet.address, recipient, amountInput.trim());
      await ensureWalletConnected(wallet);

      nonceBefore = await publicClient.getTransactionCount({
        address: getAddress(wallet.address),
        blockTag: 'pending',
      });

      const result = await sendTransaction(
        {
          to: getAddress(prepared.transaction.to),
          data: prepared.transaction.data as `0x${string}`,
          chainId: CHAIN_ID,
        },
        { address: wallet.address, uiOptions: { showWalletUIs: false } }
      );

      if (typeof result.hash !== 'string' || !HASH_REGEX.test(result.hash)) {
        throw new Error('Wallet did not return a valid transaction hash');
      }
      hash = result.hash as `0x${string}`;
    } catch (err: any) {
      if (isUserRejection(err)) {
        signLockRef.current = false;
        setTransferError('Authorization was declined. Nothing was sent.');
        setIsSubmitting(false);
        return;
      }

      // Unknown failure: find out whether a transaction might have been broadcast anyway.
      let maybeSent = false;
      if (nonceBefore !== null && walletAddress) {
        try {
          const after = await publicClient.getTransactionCount({
            address: getAddress(walletAddress),
            blockTag: 'pending',
          });
          maybeSent = after > nonceBefore;
        } catch {
          maybeSent = true; // cannot tell: be conservative
        }
      }

      if (maybeSent) {
        // Retry stays locked: the customer must check BaseScan before anything else.
        setUncertainMessage(
          'A transaction may have been broadcast from your wallet. Check your wallet on BaseScan before trying again. Retry is disabled.'
        );
        setCompletedAt(new Date());
        setStep('pending');
      } else {
        signLockRef.current = false;
        setTransferError(err?.message || 'The wallet could not sign this transaction.');
      }
      setIsSubmitting(false);
      return;
    }

    // From here the transfer is locked: no second broadcast is possible from this screen.
    setPreparedWalletData((prev: any) => ({ ...(prev || {}), txHash: hash, transactionHash: hash }));
    setCompletedAt(new Date());
    setStep('pending');
    await recordWalletHash(prepared.operationId, hash);
    setIsSubmitting(false);
  };

  // Read-only status check (never resubmits or re-broadcasts).
  const refreshPendingStatus = async (silent = false) => {
    if (isCheckingStatus) return;
    setIsCheckingStatus(true);
    try {
      if (isWalletSource) {
        const operationId = preparedWalletData?.operationId;
        const hash = preparedWalletData?.transactionHash || preparedWalletData?.txHash;
        if (!operationId) return;

        if (hash && preparedWalletData?.chainChecked === undefined) {
          // Hash known locally but never recorded: record it (idempotent), which also checks the chain.
          await recordWalletHash(operationId, hash);
          return;
        }

        const res = await BankingService.getWalletTransferStatus(operationId);
        if (res.success && res.data) {
          await applyWalletStatus(res.data);
        } else if (!silent) {
          onShowToast?.('Unable to check status right now. Please try again shortly.');
        }
        return;
      }

      const res = await BankingService.getNgnTransferStatus(requestId);
      if (!res.success || !res.data) {
        const err = toApiError(res.error);
        if (err.status === 404) {
          setTransferError(
            'This transfer was never received by WhalesVault. No money was moved. You can safely try again.'
          );
          issueFreshRequestId();
          setStep('failed');
        } else if (!silent) {
          onShowToast?.('Unable to check status right now. Please try again shortly.');
        }
        return;
      }

      const status = res.data.status;
      setNgnSuccessData((prev: any) => ({ ...(prev || {}), status, reference: res.data!.reference }));

      if (status === 'CONFIRMED') {
        await loadOverview();
        setUncertainMessage(null);
        setStep('success');
        onShowToast?.(`Transaction successful: ${formatAmount(parsedAmount, 'NGN')}.`);
      } else if (status === 'FAILED') {
        setTransferError(
          res.data.errorCode === 'INSUFFICIENT_FUNDS'
            ? 'Insufficient balance in the source account. No money was moved.'
            : 'The transfer failed. No money was moved.'
        );
        issueFreshRequestId();
        setStep('failed');
      } else if (status === 'NEEDS_RECONCILIATION') {
        setUncertainMessage(
          'This transfer needs verification and has been flagged for review. Do not repeat it.'
        );
      }
    } finally {
      setIsCheckingStatus(false);
    }
  };

  // Refresh recovery. While a transfer is awaiting settlement its (non-secret) identifiers are kept for this tab, and on
  // load they restore the "pending" screen. That screen only CHECKS STATUS by the existing requestId / operationId; it
  // never resubmits, and no PIN, token or signature is ever stored.
  const restoredPendingRef = useRef<boolean>(false);
  useEffect(() => {
    if (restoredPendingRef.current || typeof window === 'undefined') return;
    restoredPendingRef.current = true;
    const saved = loadPendingTransfer(window.sessionStorage, customerId);
    if (!saved) return;
    setRequestId(saved.requestId);
    setSourceAccountId(saved.sourceAccountId as AccountId);
    setDestinationMode(saved.destinationMode);
    if (saved.internalDestId) setSelectedInternalDestId(saved.internalDestId as 'current' | 'savings' | 'bills');
    setExternalAccountNumber(saved.externalAccountNumber);
    setRecipientWalletAddress(saved.recipientWalletAddress);
    setAmountInput(saved.amount);
    if (saved.kind === 'USDC') {
      setPreparedWalletData({ operationId: saved.operationId, transactionHash: saved.transactionHash, requestId: saved.requestId });
    } else {
      setNgnSuccessData({ status: 'UNCERTAIN', reference: saved.requestId });
    }
    setStep('pending');
  }, [customerId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !restoredPendingRef.current) return;
    if (step === 'pending') {
      savePendingTransfer(window.sessionStorage, customerId, {
        kind: isWalletSource ? 'USDC' : 'NGN',
        requestId,
        sourceAccountId,
        destinationMode,
        internalDestId: selectedInternalDestId,
        externalAccountNumber,
        recipientWalletAddress,
        amount: amountInput.trim(),
        operationId: preparedWalletData?.operationId ? String(preparedWalletData.operationId) : undefined,
        transactionHash: preparedWalletData?.transactionHash ? String(preparedWalletData.transactionHash) : undefined,
      });
    } else if (step === 'success' || step === 'failed') {
      clearPendingTransfer(window.sessionStorage, customerId);
    }
  }, [step, requestId, preparedWalletData?.operationId, preparedWalletData?.transactionHash]);

  // Keep the latest closure available to the polling timer.
  const refreshStatusRef = useRef(refreshPendingStatus);
  refreshStatusRef.current = refreshPendingStatus;

  useEffect(() => {
    if (step !== 'pending') return;
    // USDC can only be polled once a hash exists; NGN is polled by requestId.
    if (isWalletSource && !(preparedWalletData?.operationId && preparedWalletData?.transactionHash)) return;

    const timer = setInterval(() => {
      void refreshStatusRef.current(true);
    }, 6000);
    const stop = setTimeout(() => clearInterval(timer), 5 * 60 * 1000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [step, isWalletSource, preparedWalletData?.operationId, preparedWalletData?.transactionHash]);

  const handleConfirmTransfer = async () => {
    if (submitLockRef.current || isSubmitting) return;
    await openPinModal();
  };

  const handlePinModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || isSubmitting || isAuthorizing) return;
    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setPinError('Enter your 4-digit transaction PIN.');
      return;
    }

    setIsAuthorizing(true);
    setPinError(null);

    try {
      if (pinMode === 'setup') {
        if (cleanPin !== confirmPinInput.trim()) {
          setPinError('The two PIN entries do not match.');
          return;
        }
        const setup = await BankingService.setupTransactionPin(cleanPin);
        if (!setup.success) {
          setPinError(toApiError(setup.error).message);
          return;
        }
        setPinMode('verify');
      }

      const verified = await BankingService.verifyTransactionPin(cleanPin, buildIntent());
      if (!verified.success || !verified.data?.authorizationToken) {
        setPinError(toApiError(verified.error).message);
        setPin('');
        return;
      }

      // The PIN is never kept or sent again; only the transaction-bound authorization is used.
      setShowPinModal(false);
      setPin('');
      setConfirmPinInput('');

      if (isWalletSource) {
        await executeWalletPrepare(verified.data.authorizationToken);
      } else {
        await executeNgnWithToken(verified.data.authorizationToken);
      }
    } finally {
      setIsAuthorizing(false);
    }
  };

  const handleReset = () => {
    clearTransferOutcome();
    setConfirmPinInput('');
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
    resolvedRecipient?.displayName ||
    ngnSuccessData?.recipientName ||
    ngnSuccessData?.recipient?.name ||
    ngnSuccessData?.beneficiaryName ||
    ngnSuccessData?.accountName ||
    (destinationMode === 'internal' || isBillsSource
      ? selectedInternalDest?.name
      : undefined);

  // NGN transfers post exactly the entered amount to the ledger: there is no fee component.
  const ngnTransactionFee: number | string =
    ngnSuccessData?.fee ??
    ngnSuccessData?.transactionFee ??
    ngnSuccessData?.charges ??
    0;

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
    (preparedWalletData?.estimatedNetworkFeeEth
      ? `~${Number(preparedWalletData.estimatedNetworkFeeEth).toFixed(8)} ETH (gas, paid from wallet)`
      : undefined) ??
    preparedWalletData?.networkFee ??
    preparedWalletData?.gasFee ??
    preparedWalletData?.fee ??
    preparedWalletData?.estimatedFee;

  const preparedReference =
    preparedWalletData?.operationId ||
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
                    isVerifyingRecipient ||
                    isInsufficientBalance ||
                    !Number.isFinite(parsedAmount) ||
                    parsedAmount <= 0
                  }
                  className="w-full py-3 rounded-xl bg-emerald-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-neutral-950 font-semibold text-xs hover:bg-emerald-400 transition-colors flex items-center justify-center gap-2"
                >
                  <span>
                    {isVerifyingRecipient
                      ? 'Verifying recipient…'
                      : isWalletSource
                      ? 'Review USDC Transfer'
                      : 'Review & Verify Transfer'}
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
                      Approve USDC Transfer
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
                    Review the details above. Approving signs this transfer with your WhalesVault
                    wallet and broadcasts it on Base Sepolia. Gas is paid in ETH from the same wallet
                    {selectedAccount.gasBalanceEth !== undefined
                      ? ` (balance: ${Number(selectedAccount.gasBalanceEth).toFixed(6)} ETH)`
                      : ''}
                    . Nothing is sent until you approve.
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
                    onClick={() => void signAndSubmitWallet()}
                    disabled={isSubmitting}
                    className="px-4 py-2 rounded-xl bg-emerald-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-xs font-semibold text-neutral-950 hover:bg-emerald-400 inline-flex items-center gap-1.5"
                  >
                    {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{isSubmitting ? 'Waiting for wallet…' : 'Approve & Sign'}</span>
                  </button>
                </div>
                {transferError && (
                  <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-400 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{transferError}</span>
                  </div>
                )}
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
                  {uncertainMessage ? `${uncertainMessage} ` : 'Your transfer is still awaiting final confirmation from the backend. '}Current status:{' '}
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
                    onClick={() => void refreshPendingStatus()}
                    disabled={isCheckingStatus}
                    className={`px-4 py-2 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 ${
                      isLight
                        ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                        : 'bg-neutral-900 border-neutral-800 text-neutral-300 hover:bg-neutral-800'
                    }`}
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isCheckingStatus ? 'animate-spin' : ''}`}
                    />
                    <span>Check Status</span>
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
                      void openPinModal();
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
              disabled={isSubmitting || isAuthorizing}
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
                <h3 className="text-sm font-bold">
                  {pinMode === 'setup' ? 'Create Transaction PIN' : 'Transaction PIN Authorization'}
                </h3>
                <p
                  className={`text-xs ${
                    isLight ? 'text-slate-500' : 'text-neutral-400'
                  }`}
                >
                  {pinMode === 'setup'
                    ? 'Create a 4-digit PIN to secure your transfers'
                    : `Enter your 4-digit PIN to authorize this ${isWalletSource ? 'USDC' : 'NGN'} transfer`}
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
                  {formatAmount(parsedAmount, selectedAccount.currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className={isLight ? 'text-slate-500' : 'text-neutral-500'}>
                  Destination:
                </span>
                <span className="break-all text-right">
                  {isWalletSource
                    ? recipientWalletAddress.trim()
                    : `${verifiedNgnRecipientName ? `${verifiedNgnRecipientName} · ` : ''}${resolvedDestinationAccountNumber}`}
                </span>
              </div>
            </div>

            <form onSubmit={handlePinModalSubmit} className="space-y-4">
              <div>
                <label
                  className={`block text-xs font-semibold mb-1.5 ${
                    isLight ? 'text-slate-700' : 'text-neutral-300'
                  }`}
                >
                  {pinMode === 'setup' ? 'New 4-Digit PIN' : '4-Digit Transaction PIN'}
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

              {pinMode === 'setup' && (
                <div>
                  <label
                    className={`block text-xs font-semibold mb-1.5 ${
                      isLight ? 'text-slate-700' : 'text-neutral-300'
                    }`}
                  >
                    Confirm PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={confirmPinInput}
                    onChange={(e) => {
                      setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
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
              )}

              {pinError && (
                <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-400 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{pinError}</span>
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isSubmitting || isAuthorizing}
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
                  disabled={isSubmitting || isAuthorizing || pin.length !== 4 || (pinMode === 'setup' && confirmPinInput.length !== 4)}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-neutral-950 text-xs font-semibold hover:bg-emerald-400 transition-colors"
                >
                  {isAuthorizing ? 'Verifying…' : pinMode === 'setup' ? 'Set PIN & Continue' : isWalletSource ? 'Authorize' : 'Authorize & Submit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
