import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Landmark,
  Loader2,
  Lock,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { getAddress } from 'viem';
import { usePrivy, useSendTransaction, useWallets } from '@privy-io/react-auth';
import {
  BankingService,
  OverviewAccountCard,
  TransactionIntent,
  toApiError,
} from '../../services/bankingService';
import {
  MessagesService,
  formatAccountPurposeLabel,
} from '../../services/messagesService';
import {
  CHAIN_ID,
  HASH_REGEX,
  ensureWalletConnected,
  isEmbeddedEthereumWallet,
  isUserRejection,
  publicClient,
  validatePreparedTransfer,
} from '../wallet/UsdcTransfer';
import {
  DirectAccountPurpose,
  DirectMessage,
  DirectUser,
  PaymentIntentResult,
} from '../../types/messages';

const NGN_AMOUNT_PATTERN = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
const USDC_AMOUNT_PATTERN = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/;
const MAX_USDC_PER_TRANSFER = 1;

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `wv-p2p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface DirectTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  conversationId: string;
  peer: DirectUser;
  customerId: string;
  theme?: 'dark' | 'light';
  onConfirmedMessage?: (message: DirectMessage) => void;
  onRefreshThread?: () => void;
  onShowToast?: (message: string) => void;
}

type ModalStep =
  | 'form'
  | 'review'
  | 'pin'
  | 'wallet_sign'
  | 'submitting'
  | 'pending'
  | 'confirmed'
  | 'failed';

export function getAllowedDestinationsForSource(
  source: DirectAccountPurpose
): DirectAccountPurpose[] {
  if (source === 'USD_WALLET') return ['USD_WALLET'];
  return ['CURRENT', 'SAVINGS'];
}

export const DirectTransferModal: React.FC<DirectTransferModalProps> = ({
  isOpen,
  onClose,
  conversationId,
  peer,
  customerId,
  theme = 'dark',
  onConfirmedMessage,
  onRefreshThread,
  onShowToast,
}) => {
  const isLight = theme === 'light';

  const [overviewAccounts, setOverviewAccounts] = useState<OverviewAccountCard[]>([]);
  const [overviewLoading, setOverviewLoading] = useState<boolean>(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [sourceAccount, setSourceAccount] = useState<DirectAccountPurpose>('CURRENT');
  const [destinationAccount, setDestinationAccount] = useState<DirectAccountPurpose>('CURRENT');
  const [amountInput, setAmountInput] = useState<string>('');
  const [noteInput, setNoteInput] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);

  const [step, setStep] = useState<ModalStep>('form');
  const [requestId, setRequestId] = useState<string>(() => generateRequestId());
  const attemptSigRef = useRef<string>('');
  const submitLockRef = useRef<boolean>(false);

  // PIN authorization state (strictly inside this dedicated transfer flow, never in composer)
  const [pinMode, setPinMode] = useState<'verify' | 'setup'>('verify');
  const [pin, setPin] = useState<string>('');
  const [confirmPin, setConfirmPin] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState<boolean>(false);

  // Result / Privy wallet signing state
  const [intentResult, setIntentResult] = useState<PaymentIntentResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [signingBusy, setSigningBusy] = useState<boolean>(false);
  const [preparing, setPreparing] = useState<boolean>(false);

  const { ready: privyReady, authenticated, user: privyUser } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { sendTransaction } = useSendTransaction();

  // Reset modal when opened for a conversation
  useEffect(() => {
    if (!isOpen) return;
    setStep('form');
    setSourceAccount('CURRENT');
    setDestinationAccount('CURRENT');
    setAmountInput('');
    setNoteInput('');
    setFormError(null);
    setPin('');
    setConfirmPin('');
    setPinError(null);
    setIntentResult(null);
    setErrorMessage(null);
    setRequestId(generateRequestId());
    attemptSigRef.current = '';
    submitLockRef.current = false;

    let active = true;
    setOverviewLoading(true);
    setOverviewError(null);
    void BankingService.getOverview().then((res) => {
      if (!active) return;
      setOverviewLoading(false);
      if (res.success && Array.isArray(res.data)) {
        setOverviewAccounts(res.data);
      } else {
        setOverviewError(toApiError(res.error).message || 'Unable to load account balances.');
      }
    });

    return () => {
      active = false;
    };
  }, [isOpen, conversationId]);

  const isWallet = sourceAccount === 'USD_WALLET';
  const currency: 'NGN' | 'USDC' = isWallet ? 'USDC' : 'NGN';
  const allowedDestinations = useMemo(
    () => getAllowedDestinationsForSource(sourceAccount),
    [sourceAccount]
  );

  // Keep destination valid whenever source changes
  useEffect(() => {
    if (!allowedDestinations.includes(destinationAccount)) {
      setDestinationAccount(allowedDestinations[0]);
    }
  }, [allowedDestinations, destinationAccount]);

  const sourceOverview = useMemo(() => {
    const targetId =
      sourceAccount === 'USD_WALLET'
        ? 'usd-wallet'
        : sourceAccount === 'SAVINGS'
        ? 'savings'
        : 'current';
    return overviewAccounts.find((a) => a.id === targetId);
  }, [overviewAccounts, sourceAccount]);

  const availableBalance =
    typeof sourceOverview?.availableBalance === 'number'
      ? sourceOverview.availableBalance
      : sourceOverview?.balance ?? 0;

  const parsedAmount = Number(amountInput);

  const formatAmountDisplay = (amt: string | number, cur: 'NGN' | 'USDC') => {
    const n = Number(amt);
    if (!Number.isFinite(n)) return cur === 'USDC' ? '0.00 USDC' : '₦0.00';
    return cur === 'USDC'
      ? `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USDC`
      : `₦${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  if (!isOpen) return null;

  const handleContinueToReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (preparing) return;
    setFormError(null);

    if (!allowedDestinations.includes(destinationAccount)) {
      setFormError('Selected source and destination account combination is not permitted.');
      return;
    }

    const trimmedAmount = amountInput.trim();
    const pattern = isWallet ? USDC_AMOUNT_PATTERN : NGN_AMOUNT_PATTERN;
    if (!pattern.test(trimmedAmount) || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError(
        `Enter a valid amount greater than 0 ${currency} (up to ${isWallet ? 6 : 2} decimals).`
      );
      return;
    }

    if (isWallet && parsedAmount > MAX_USDC_PER_TRANSFER) {
      setFormError(`Testnet limit: up to ${MAX_USDC_PER_TRANSFER} USDC per transfer.`);
      return;
    }

    if (sourceOverview?.hasBalance && parsedAmount > availableBalance) {
      setFormError(
        `Insufficient available balance in ${formatAccountPurposeLabel(sourceAccount)}.`
      );
      return;
    }

    let activeRequestId = requestId;
    const sig = `${conversationId}|${sourceAccount}|${destinationAccount}|${trimmedAmount}`;
    if (attemptSigRef.current !== sig) {
      attemptSigRef.current = sig;
      activeRequestId = generateRequestId();
      setRequestId(activeRequestId);
    }

    // Ask the backend to PREPARE the transfer review. Nothing is executed or approved here; the backend resolves the
    // other person's account/wallet and returns the exact intent the PIN will be bound to.
    setPreparing(true);
    try {
      const prepared = await MessagesService.createPaymentIntent(
        conversationId,
        {
          requestId: activeRequestId,
          sourceAccount,
          destinationAccount,
          amount: trimmedAmount,
          currency,
          recipientUserId: peer.id || undefined,
          recipientUsername: peer.username || undefined,
          note: noteInput.trim() || undefined,
        },
        customerId
      );
      if (!prepared.success || !prepared.data) {
        setFormError(prepared.error || 'Could not prepare this transfer.');
        return;
      }
      setIntentResult(prepared.data);
      if (prepared.data.status === 'CONFIRMED') {
        // A refresh/retry of an already confirmed payment: show the result, never send again.
        onRefreshThread?.();
        setStep('confirmed');
        return;
      }
      setStep('review');
    } finally {
      setPreparing(false);
    }
  };



  const openPinStep = async () => {
    setPin('');
    setConfirmPin('');
    setPinError(null);
    setPinMode('verify');
    setStep('pin');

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

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinBusy || submitLockRef.current) return;

    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setPinError('Enter your 4-digit transaction PIN.');
      return;
    }

    // The authorization is bound to the exact intent the backend prepared (resolved recipient account/address).
    const intent = intentResult?.authorization?.intent as TransactionIntent | undefined;
    if (!intent) {
      setPinError('This review has expired. Go back and review the transfer again.');
      return;
    }

    setPinBusy(true);
    setPinError(null);

    try {
      if (pinMode === 'setup') {
        if (cleanPin !== confirmPin.trim()) {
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

      const verified = await BankingService.verifyTransactionPin(cleanPin, intent);
      if (!verified.success || !verified.data?.authorizationToken) {
        setPinError(toApiError(verified.error).message);
        setPin('');
        return;
      }

      // The PIN never leaves this step: it is cleared now and only the short-lived token is used below.
      setPin('');
      setConfirmPin('');
      await executeAuthorizedTransfer(verified.data.authorizationToken, intent);
    } finally {
      setPinBusy(false);
    }
  };

  const applySyncResult = (status: string): boolean => {
    if (status === 'CONFIRMED') {
      onRefreshThread?.();
      onShowToast?.(`Transfer confirmed: ${formatAmountDisplay(amountInput.trim(), currency)} to @${peer.username}.`);
      setIntentResult((prev) => (prev ? { ...prev, status: 'CONFIRMED' } : prev));
      setStep('confirmed');
      return true;
    }
    if (status === 'FAILED') {
      setErrorMessage('The transfer did not go through. No payment card was created.');
      setRequestId(generateRequestId());
      attemptSigRef.current = '';
      setStep('failed');
      return true;
    }
    return false;
  };

  /**
   * Runs the EXISTING transfer routes with the transaction-bound token, then asks the backend to sync. The payment
   * card in the thread appears only after the bank confirms (never from this client).
   */
  const executeAuthorizedTransfer = async (authorizationToken: string, intent: TransactionIntent) => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setStep('submitting');
    setErrorMessage(null);

    try {
      if (intent.type === 'USDC_TRANSFER') {
        const prepared = await BankingService.prepareWalletTransfer({
          recipient: intent.recipient,
          amount: intent.amount,
          authorizationToken,
        });
        if (!prepared.success || !prepared.data) {
          setErrorMessage(toApiError(prepared.error).message || 'Could not prepare the USDC transfer.');
          setStep('failed');
          return;
        }
        setIntentResult((prev) =>
          prev
            ? { ...prev, status: 'REQUIRES_WALLET_SIGNATURE', preparedTransfer: prepared.data, operationId: prepared.data.operationId }
            : prev
        );
        setStep('wallet_sign'); // existing Privy wallet approval
        return;
      }

      const sent = await BankingService.executeNgnTransfer({
        sourcePurpose: intent.sourcePurpose,
        destinationAccountNumber: intent.destinationAccountNumber,
        amount: intent.amount,
        requestId: intent.requestId,
        authorizationToken,
      });
      if (!sent.success) {
        const info = toApiError(sent.error);
        setErrorMessage(info.message || 'Could not initiate transfer.');
        // Same requestId on a retryable (5xx/network) error so the retry cannot create a second transfer.
        if (!info.status || info.status < 500) {
          setRequestId(generateRequestId());
          attemptSigRef.current = '';
        }
        setStep('failed');
        return;
      }

      const synced = await MessagesService.syncPayment(conversationId, intent.requestId);
      if (synced.success && synced.data && applySyncResult(synced.data.status)) return;
      onRefreshThread?.();
      setStep('pending'); // never show a confirmed card prematurely
    } finally {
      submitLockRef.current = false;
    }
  };

  // While pending (also after the transfer was approved elsewhere or after a refresh) keep asking the backend. This is a
  // read-only reconciliation: it can never submit a second transfer.
  useEffect(() => {
    if (!isOpen || step !== 'pending') return;
    let stopped = false;
    let tries = 0;
    const opId = intentResult?.operationId ? String(intentResult.operationId) : undefined;
    const timer = window.setInterval(async () => {
      if (stopped || tries++ > 45) return;
      const res = await MessagesService.syncPayment(conversationId, requestId, opId);
      if (!stopped && res.success && res.data) applySyncResult(res.data.status);
    }, 4000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, step, conversationId, requestId, intentResult?.operationId]);

  const handleApprovePrivySignature = async () => {
    const prepared = intentResult?.preparedTransfer;
    if (signingBusy || !prepared) return;
    setSigningBusy(true);
    setErrorMessage(null);

    try {
      if (!privyReady || !authenticated || !privyUser?.id) {
        throw new Error('Your Privy session is not active. Wait a moment or sign in again.');
      }
      if (!walletsReady) {
        throw new Error('Your wallet is still initializing. Try again shortly.');
      }

      const regRes = await BankingService.getWallet();
      const registered = regRes.success ? regRes.data : null;
      if (!registered) {
        throw new Error('No registered USD Wallet was found for this account.');
      }
      if (
        registered.userId !== customerId ||
        registered.privyUserId !== privyUser.id ||
        registered.chainId !== CHAIN_ID
      ) {
        throw new Error('Wallet verification failed for this customer session.');
      }

      const wallet = wallets.find(
        (candidate) =>
          isEmbeddedEthereumWallet(candidate) &&
          candidate.address.toLowerCase() === String(registered.address).toLowerCase()
      );
      if (!wallet) {
        throw new Error('Your registered wallet is unavailable in this Privy session.');
      }

      validatePreparedTransfer(
        prepared,
        wallet.address,
        String(prepared.recipient),
        amountInput.trim()
      );
      await ensureWalletConnected(wallet);

      const nonceBefore = await publicClient.getTransactionCount({
        address: getAddress(wallet.address),
        blockTag: 'pending',
      });

      let txHash: `0x${string}`;
      try {
        const txRes = await sendTransaction(
          {
            to: getAddress(prepared.transaction.to),
            data: prepared.transaction.data as `0x${string}`,
            chainId: CHAIN_ID,
          },
          { address: wallet.address, uiOptions: { showWalletUIs: false } }
        );
        if (typeof txRes.hash !== 'string' || !HASH_REGEX.test(txRes.hash)) {
          throw new Error('Wallet did not return a valid transaction hash.');
        }
        txHash = txRes.hash as `0x${string}`;
      } catch (err: any) {
        if (isUserRejection(err)) {
          setErrorMessage('Privy authorization was declined. No USDC was sent.');
          setStep('failed');
          return;
        }
        let maybeSent = false;
        try {
          const after = await publicClient.getTransactionCount({
            address: getAddress(wallet.address),
            blockTag: 'pending',
          });
          maybeSent = after > nonceBefore;
        } catch {
          maybeSent = true;
        }
        if (maybeSent) {
          setIntentResult((prev) => (prev ? { ...prev, status: 'PENDING' } : prev));
          setStep('pending');
          return;
        }
        throw err;
      }

      const opId = intentResult?.operationId || prepared.operationId;
      if (opId) {
        const rec = await BankingService.submitWalletTransfer(String(opId), txHash);
        const synced = await MessagesService.syncPayment(conversationId, requestId, String(opId));
        if (rec.success && synced.success && synced.data?.status === 'CONFIRMED') {
          setIntentResult((prev) =>
            prev ? { ...prev, status: 'CONFIRMED', transactionHash: txHash } : prev
          );
          onRefreshThread?.();
          setStep('confirmed');
          return;
        }
      }

      setIntentResult((prev) =>
        prev ? { ...prev, status: 'PENDING', transactionHash: txHash } : prev
      );
      onRefreshThread?.();
      setStep('pending');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to authorize USDC transfer.');
      setStep('failed');
    } finally {
      setSigningBusy(false);
    }
  };

  const cardSurface = isLight
    ? 'border-slate-200 bg-white text-slate-900'
    : 'border-neutral-800 bg-neutral-900 text-neutral-100';
  const subSurface = isLight
    ? 'border-slate-200 bg-slate-50 text-slate-800'
    : 'border-neutral-800 bg-neutral-950/70 text-neutral-200';
  const mutedText = isLight ? 'text-slate-500' : 'text-neutral-400';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Send money to @${peer.username}`}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
    >
      <div className={`w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl border p-5 sm:p-6 shadow-2xl space-y-4 ${cardSurface}`}>
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 border-b border-neutral-800/30 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold tracking-tight truncate">Send Money</h3>
              <p className={`text-[11px] truncate ${mutedText}`}>
                Peer-to-peer transfer in conversation
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={step === 'submitting' || signingBusy || pinBusy}
            onClick={onClose}
            aria-label="Close transfer modal"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800/40 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Locked Recipient Summary */}
        <div className={`p-3 rounded-xl border flex items-center gap-3 ${subSurface}`}>
          {peer.avatarUrl ? (
            <img
              src={peer.avatarUrl}
              alt={peer.displayName}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover border border-neutral-700 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-bold flex items-center justify-center shrink-0">
              {peer.initials}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold truncate">{peer.displayName}</div>
            <div className="text-[11px] font-mono text-emerald-500 truncate">
              @{peer.username}
            </div>
          </div>
          <span className={`text-[10px] font-mono uppercase ${mutedText}`}>Recipient</span>
        </div>

        {/* STEP 1: FORM */}
        {step === 'form' && (
          <form onSubmit={handleContinueToReview} className="space-y-4">
            {overviewError && (
              <div className="p-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{overviewError}</span>
              </div>
            )}

            {/* Source Account */}
            <div>
              <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>
                From Your Account
              </label>
              <div className="grid grid-cols-1 gap-2">
                {(['CURRENT', 'SAVINGS', 'USD_WALLET'] as const).map((acc) => {
                  const isSelected = sourceAccount === acc;
                  const ovId =
                    acc === 'USD_WALLET' ? 'usd-wallet' : acc === 'SAVINGS' ? 'savings' : 'current';
                  const ov = overviewAccounts.find((o) => o.id === ovId);
                  const cur = acc === 'USD_WALLET' ? 'USDC' : 'NGN';
                  const balLabel = overviewLoading
                    ? 'Loading…'
                    : ov?.hasBalance
                    ? formatAmountDisplay(ov.availableBalance ?? ov.balance, cur)
                    : '—';
                  return (
                    <button
                      key={acc}
                      type="button"
                      onClick={() => {
                        setSourceAccount(acc);
                        setFormError(null);
                      }}
                      className={`p-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 cursor-pointer ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : isLight
                          ? 'border-slate-200 hover:bg-slate-50'
                          : 'border-neutral-800 hover:bg-neutral-800/40'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {acc === 'USD_WALLET' ? (
                          <Wallet className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : (
                          <Landmark className="w-4 h-4 text-emerald-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">
                            {formatAccountPurposeLabel(acc)}
                          </div>
                          <div className={`text-[10px] font-mono ${mutedText}`}>
                            {acc === 'USD_WALLET' ? 'USDC · Base Sepolia' : 'NGN Account'}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-mono font-semibold tabular-nums shrink-0">
                        {balLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Recipient Destination Account */}
            <div>
              <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>
                To @{peer.username}&apos;s Account
              </label>
              <div className={`grid gap-2 ${allowedDestinations.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {allowedDestinations.map((dest) => {
                  const selected = destinationAccount === dest;
                  return (
                    <button
                      key={dest}
                      type="button"
                      onClick={() => setDestinationAccount(dest)}
                      className={`p-2.5 rounded-xl border text-xs font-semibold transition-all text-center cursor-pointer ${
                        selected
                          ? 'border-emerald-500 bg-emerald-500/10 text-emerald-400'
                          : isLight
                          ? 'border-slate-200 text-slate-700 hover:bg-slate-50'
                          : 'border-neutral-800 text-neutral-300 hover:bg-neutral-800/40'
                      }`}
                    >
                      <div>{formatAccountPurposeLabel(dest)}</div>
                      <div className={`text-[10px] font-mono font-normal ${mutedText}`}>
                        {dest === 'USD_WALLET' ? 'USDC' : 'NGN'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Amount */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="p2p-amount-input" className={`text-xs font-semibold ${mutedText}`}>
                  Amount ({currency})
                </label>
                {sourceOverview?.hasBalance && (
                  <span className={`text-[11px] font-mono tabular-nums ${mutedText}`}>
                    Avail: {formatAmountDisplay(availableBalance, currency)}
                  </span>
                )}
              </div>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-mono text-neutral-400">
                  {isWallet ? 'USDC' : '₦'}
                </span>
                <input
                  id="p2p-amount-input"
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setFormError(null);
                  }}
                  placeholder={isWallet ? '0.00' : '0.00'}
                  className={`w-full ${isWallet ? 'pl-14' : 'pl-8'} pr-4 py-2.5 rounded-xl border text-sm font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-emerald-500 ${subSurface}`}
                  required
                />
              </div>
            </div>

            {/* Optional Note */}
            <div>
              <label htmlFor="p2p-note-input" className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>
                Note (Optional)
              </label>
              <input
                id="p2p-note-input"
                type="text"
                maxLength={120}
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="What is this transfer for?"
                className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 ${subSurface}`}
              />
            </div>

            {formError && (
              <div role="alert" className="p-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-400 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className={`flex-1 py-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                  isLight
                    ? 'border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                    : 'border-neutral-800 bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
                }`}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Review Transfer</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        )}

        {/* STEP 2: REVIEW */}
        {step === 'review' && (
          <div className="space-y-4">
            <div className={`p-4 rounded-xl border space-y-3 text-xs ${subSurface}`}>
              <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-500">
                Transaction Review
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className={mutedText}>Recipient</span>
                <span className="font-semibold text-right">
                  {peer.displayName} (@{peer.username})
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className={mutedText}>Amount</span>
                <span className="text-base font-bold font-mono text-emerald-400 tabular-nums">
                  {formatAmountDisplay(amountInput.trim(), currency)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className={mutedText}>Source Account</span>
                <span className="font-semibold">
                  {formatAccountPurposeLabel(sourceAccount)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className={mutedText}>Destination Account</span>
                <span className="font-semibold">
                  {peer.username ? `@${peer.username}'s ` : ''}
                  {formatAccountPurposeLabel(destinationAccount)}
                  {intentResult?.review?.destination?.masked ? ` · ${intentResult.review.destination.masked}` : ''}
                </span>
              </div>

              {isWallet && (
                <div className="flex items-center justify-between gap-2">
                  <span className={mutedText}>Network</span>
                  <span className="font-mono text-amber-400">Base Sepolia</span>
                </div>
              )}

              {noteInput.trim() && (
                <div className="pt-2 border-t border-neutral-800/50">
                  <span className={`block text-[10px] font-mono uppercase ${mutedText}`}>Note</span>
                  <span className="text-xs">{noteInput.trim()}</span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setStep('form')}
                className={`flex-1 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  isLight
                    ? 'border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                    : 'border-neutral-800 bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
                }`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Edit</span>
              </button>
              <button
                type="button"
                onClick={() => void openPinStep()}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Confirm Transfer</span>
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: DEDICATED PIN APPROVAL (STRICTLY OUTSIDE CHAT COMPOSER) */}
        {step === 'pin' && (
          <form onSubmit={handlePinSubmit} className="space-y-4">
            <div className={`p-3 rounded-xl border text-xs space-y-1.5 ${subSurface}`}>
              <div className="flex items-center gap-2 font-semibold">
                <Lock className="w-3.5 h-3.5 text-emerald-500" />
                <span>
                  {pinMode === 'setup'
                    ? 'Create 4-Digit Transaction PIN'
                    : 'Authorize Transfer with PIN'}
                </span>
              </div>
              <p className={`text-[11px] ${mutedText}`}>
                {pinMode === 'setup'
                  ? 'Set your 4-digit security PIN before authorizing this transfer.'
                  : `Authorizing ${formatAmountDisplay(amountInput.trim(), currency)} to @${peer.username}.`}
              </p>
            </div>

            <div>
              <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>
                {pinMode === 'setup' ? 'New 4-Digit PIN' : '4-Digit Transaction PIN'}
              </label>
              <input
                type="password"
                inputMode="numeric"
                autoFocus
                maxLength={4}
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  setPinError(null);
                }}
                placeholder="••••"
                className={`w-full px-4 py-3 rounded-xl border text-center text-lg font-mono tracking-[0.5em] focus:outline-none focus:border-emerald-500 ${subSurface}`}
                required
              />
            </div>

            {pinMode === 'setup' && (
              <div>
                <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>
                  Confirm PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={confirmPin}
                  onChange={(e) => {
                    setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                    setPinError(null);
                  }}
                  placeholder="••••"
                  className={`w-full px-4 py-3 rounded-xl border text-center text-lg font-mono tracking-[0.5em] focus:outline-none focus:border-emerald-500 ${subSurface}`}
                  required
                />
              </div>
            )}

            {pinError && (
              <div role="alert" className="p-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-400 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{pinError}</span>
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={pinBusy}
                onClick={() => setStep('review')}
                className={`flex-1 py-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                  isLight
                    ? 'border-slate-200 bg-slate-100 text-slate-700'
                    : 'border-neutral-800 bg-neutral-800 text-neutral-300'
                }`}
              >
                Back
              </button>
              <button
                type="submit"
                disabled={
                  pinBusy ||
                  pin.length !== 4 ||
                  (pinMode === 'setup' && confirmPin.length !== 4)
                }
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-neutral-950 text-xs font-semibold cursor-pointer"
              >
                {pinBusy
                  ? 'Verifying…'
                  : pinMode === 'setup'
                  ? 'Set PIN & Authorize'
                  : 'Authorize & Send'}
              </button>
            </div>
          </form>
        )}

        {/* STEP 4: PRIVY WALLET SIGNING (USDC ONLY) */}
        {step === 'wallet_sign' && (
          <div className="space-y-4">
            <div className={`p-4 rounded-xl border space-y-2 text-xs ${subSurface}`}>
              <div className="font-semibold text-amber-400 flex items-center gap-2">
                <Wallet className="w-4 h-4" />
                <span>Privy Wallet Signature Required</span>
              </div>
              <p className={mutedText}>
                Approve signing {formatAmountDisplay(amountInput.trim(), 'USDC')} on Base Sepolia to @
                {peer.username}&apos;s USD Wallet.
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={signingBusy}
                onClick={onClose}
                className="flex-1 py-2.5 rounded-xl border border-neutral-800 bg-neutral-800 text-neutral-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={signingBusy}
                onClick={() => void handleApprovePrivySignature()}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-neutral-950 text-xs font-semibold cursor-pointer"
              >
                {signingBusy ? 'Signing…' : 'Approve & Sign'}
              </button>
            </div>
          </div>
        )}

        {/* SUBMITTING */}
        {step === 'submitting' && (
          <div className="py-8 flex flex-col items-center justify-center text-center gap-3">
            <Loader2 className="w-7 h-7 text-emerald-500 animate-spin" />
            <div className="text-sm font-semibold">Processing Transfer…</div>
            <p className={`text-xs ${mutedText}`}>
              Waiting for backend settlement confirmation. Do not close or resubmit.
            </p>
          </div>
        )}

        {/* PENDING STATUS (NEVER PREMATURELY CONFIRMED) */}
        {step === 'pending' && (
          <div className="space-y-4 text-center py-2">
            <div className="w-11 h-11 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
              <Clock className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-bold">Transfer Pending Confirmation</h4>
              <p className={`text-xs ${mutedText}`}>
                The payment card will appear in your conversation automatically once the backend confirms settlement.
              </p>
            </div>
            {(intentResult?.reference || intentResult?.transactionHash) && (
              <div className={`p-3 rounded-xl border text-[11px] font-mono break-all ${subSurface}`}>
                {intentResult.transactionHash || intentResult.reference}
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 text-xs font-semibold cursor-pointer"
            >
              Return to Conversation
            </button>
          </div>
        )}

        {/* CONFIRMED */}
        {step === 'confirmed' && (
          <div className="space-y-4 text-center py-2">
            <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-bold">Transfer Confirmed</h4>
              <p className={`text-xs ${mutedText}`}>
                {formatAmountDisplay(amountInput.trim(), currency)} sent from{' '}
                {formatAccountPurposeLabel(sourceAccount)} to @{peer.username}&apos;s{' '}
                {formatAccountPurposeLabel(destinationAccount)}.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 text-xs font-semibold cursor-pointer"
            >
              Back to Conversation
            </button>
          </div>
        )}

        {/* FAILED */}
        {step === 'failed' && (
          <div className="space-y-4 text-center py-2">
            <div className="w-11 h-11 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-bold">Transfer Not Completed</h4>
              <p className="text-xs text-rose-400">
                {errorMessage || 'Unable to complete the transfer.'}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 rounded-xl border border-neutral-800 bg-neutral-800 text-neutral-300 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  setStep('form');
                }}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 text-xs font-semibold cursor-pointer"
              >
                Try Again
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
