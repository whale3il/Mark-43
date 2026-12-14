import { useEffect, useRef, useState } from 'react';
import {
  usePrivy,
  useWallets,
  useSendTransaction,
  useSignMessage,
} from '@privy-io/react-auth';
import {
  parseUnits,
  createPublicClient,
  getAddress,
  http,
  verifyMessage,
} from 'viem';
import { baseSepolia } from 'viem/chains';

interface Props {
  customerId: string;
}

export interface PreparedTransfer {
  network: string;
  chainId: number;
  from: string;
  recipient: string;
  amount: string;
  amountRaw: string;
  gasEstimate: string;
  token: {
    symbol: string;
    decimals: number;
    contractAddress: string;
  };
  transaction: {
    to: string;
    data: string;
    value: string;
    chainId: number;
  };
  status: string;
}

interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export const CHAIN_ID = 84532;

const USDC_CONTRACT =
  '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

const API_URL =
  typeof import.meta !== 'undefined' &&
  import.meta.env &&
  import.meta.env.VITE_STUDIO_SAME_ORIGIN_PROXY === 'true'
    ? ''
    : (import.meta.env.VITE_API_URL || 'http://localhost:5000')
        .replace(/\/+$/, '')
        .replace(/\/api$/, '');

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

export const publicClient = createPublicClient({
  chain: baseSepolia,
  transport: http(import.meta.env.VITE_BASE_SEPOLIA_RPC_URL || 'https://sepolia.base.org'),
});

function encodeTransfer(
  recipient: string,
  amountRaw: bigint
): string {
  return (
    '0xa9059cbb' +
    recipient.slice(2).toLowerCase().padStart(64, '0') +
    amountRaw.toString(16).padStart(64, '0')
  );
}

export function validatePreparedTransfer(
  prepared: PreparedTransfer,
  sender: string,
  recipient: string,
  amount: string
) {
  if (
    prepared.chainId !== CHAIN_ID ||
    prepared.transaction.chainId !== CHAIN_ID
  ) {
    throw new Error('Incorrect blockchain network');
  }

  if (
    prepared.from.toLowerCase() !== sender.toLowerCase()
  ) {
    throw new Error('Transaction sender mismatch');
  }

  if (
    prepared.recipient.toLowerCase() !==
    recipient.toLowerCase()
  ) {
    throw new Error('Transaction recipient mismatch');
  }

  if (
    prepared.token.contractAddress.toLowerCase() !==
      USDC_CONTRACT.toLowerCase() ||
    prepared.transaction.to.toLowerCase() !==
      USDC_CONTRACT.toLowerCase()
  ) {
    throw new Error('Unexpected token contract');
  }

  if (
    prepared.token.symbol !== 'USDC' ||
    prepared.token.decimals !== 6
  ) {
    throw new Error('Unexpected token configuration');
  }

  if (prepared.transaction.value !== '0') {
    throw new Error('Unexpected ETH transfer value');
  }

  const expectedAmount = parseUnits(amount, 6);

  if (
    BigInt(prepared.amountRaw) !== expectedAmount ||
    expectedAmount <= 0n ||
    expectedAmount > 1_000_000n
  ) {
    throw new Error('Transfer amount mismatch');
  }

  const expectedData = encodeTransfer(
    recipient,
    expectedAmount
  );

  if (
    prepared.transaction.data.toLowerCase() !==
    expectedData.toLowerCase()
  ) {
    throw new Error('Transaction calldata mismatch');
  }

  if (
    prepared.status !==
    'READY_FOR_CUSTOMER_AUTHORIZATION'
  ) {
    throw new Error('Transaction is not ready');
  }
}

// ---------------------------------------------------------------------------
// Authorization flow
// ---------------------------------------------------------------------------

export type PrivyWallet = ReturnType<typeof useWallets>['wallets'][number];

type Phase =
  | 'IDLE'
  | 'PREPARING'
  | 'READY'
  | 'VERIFYING'
  | 'CONNECTING'
  | 'AWAITING_APPROVAL'
  | 'SUBMITTED'
  | 'CONFIRMED'
  | 'PENDING_UNVERIFIED'
  | 'REJECTED'
  | 'FAILED';

interface RegisteredWallet {
  userId: string;
  privyUserId: string;
  address: string;
  chainId: number;
}

export const HASH_REGEX = /^0x[a-fA-F0-9]{64}$/;
const CONNECT_TIMEOUT_MS = 20_000;
const RECEIPT_TIMEOUT_MS = 90_000;

// false (default): WhalesVault shows its own approval step and Privy's
//   confirmation modal is suppressed for these calls (documented Privy
//   "whitelabel" option). The customer must still click "Approve & Sign".
// true: skip the in-app approval step and let Privy present its own
//   confirmation modal as the approval.
const USE_PRIVY_CONFIRMATION_MODAL = false;

const STEP_ORDER: Phase[] = [
  'VERIFYING',
  'CONNECTING',
  'AWAITING_APPROVAL',
  'SUBMITTED',
  'CONFIRMED',
];

const STEP_LABELS: Record<string, string> = {
  VERIFYING: 'Verifying',
  CONNECTING: 'Connecting',
  AWAITING_APPROVAL: 'Approval',
  SUBMITTED: 'Submitted',
  CONFIRMED: 'Confirmed',
};

export function isEmbeddedEthereumWallet(wallet: PrivyWallet): boolean {
  // 'privy-v2' is Privy's TEE-backed embedded wallet stack.
  return (
    wallet.walletClientType === 'privy' ||
    wallet.walletClientType === 'privy-v2'
  );
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function isUserRejection(err: unknown): boolean {
  const e = err as { code?: number | string; message?: string } | null;
  if (e?.code === 4001 || e?.code === 'ACTION_REJECTED') return true;
  return /reject|denied|declin|cancel|user (exited|closed)|exited the/i.test(
    e?.message ?? ''
  );
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Proves the Privy embedded-wallet iframe is connected and controls the
// expected address, using read-only requests. No signature is requested and
// no transaction is created.
export async function ensureWalletConnected(wallet: PrivyWallet): Promise<void> {
  const timeoutMessage =
    'The Privy wallet did not finish connecting. No transaction was requested. ' +
    'Check the browser console for [PRIVY] JWT errors, confirm this origin is ' +
    'allowed in the Privy dashboard, and make sure third-party storage is not blocked.';

  const provider = await withTimeout(
    wallet.getEthereumProvider(),
    CONNECT_TIMEOUT_MS,
    timeoutMessage
  );

  const accounts = await withTimeout(
    provider.request({ method: 'eth_accounts' }),
    CONNECT_TIMEOUT_MS,
    timeoutMessage
  );

  if (
    !Array.isArray(accounts) ||
    !accounts.some(
      (account) =>
        typeof account === 'string' &&
        account.toLowerCase() === wallet.address.toLowerCase()
    )
  ) {
    throw new Error(
      'The Privy wallet is not connected to the expected customer account.'
    );
  }
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent"
    />
  );
}

function stepState(
  step: Phase,
  phase: Phase
): 'done' | 'active' | 'todo' {
  const current = phase === 'PENDING_UNVERIFIED' ? 'SUBMITTED' : phase;
  const currentIndex = STEP_ORDER.indexOf(current);
  const stepIndex = STEP_ORDER.indexOf(step);
  if (currentIndex === -1) return 'todo';
  if (phase === 'CONFIRMED') return 'done';
  if (stepIndex < currentIndex) return 'done';
  return stepIndex === currentIndex ? 'active' : 'todo';
}

export default function UsdcTransfer({ customerId }: Props) {
  const { ready: privyReady, authenticated, user } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { sendTransaction } = useSendTransaction();
  const { signMessage } = useSignMessage();

  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('1');
  const [prepared, setPrepared] = useState<PreparedTransfer | null>(null);

  const [phase, setPhase] = useState<Phase>('IDLE');
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);
  // True when a failure left open the possibility that a transaction was
  // broadcast. Retrying is disabled until the customer checks the explorer.
  const [unknownOutcome, setUnknownOutcome] = useState(false);

  const [diag, setDiag] = useState<string[]>([]);
  const [diagBusy, setDiagBusy] = useState(false);

  // Synchronous guards: state updates are async, refs are not.
  const busyRef = useRef(false); // prepare / verify / connect in progress
  const sendLockRef = useRef(false); // signing or broadcast has begun
  const flowRef = useRef(0); // invalidates abandoned async flows
  const verifiedAddressRef = useRef<string | null>(null);

  const embeddedWallet = wallets.find(isEmbeddedEthereumWallet);
  const walletAddress = embeddedWallet?.address ?? null;

  const locked = Boolean(txHash) || unknownOutcome;
  const flowActive =
    phase === 'PREPARING' ||
    phase === 'VERIFYING' ||
    phase === 'CONNECTING' ||
    phase === 'AWAITING_APPROVAL' ||
    phase === 'SUBMITTED' ||
    signing;
  const sdkReady = privyReady && authenticated && walletsReady;

  // If the Privy session ends while the customer is authorizing, stop the
  // flow instead of leaving it hanging. A pending signing request is left
  // alone: it resolves or rejects on its own and is handled there.
  useEffect(() => {
    const inFlight =
      phase === 'VERIFYING' ||
      phase === 'CONNECTING' ||
      phase === 'AWAITING_APPROVAL';
    if (!inFlight || signing) return;
    if (!authenticated || !user?.id) {
      flowRef.current += 1;
      busyRef.current = false;
      setPhase('FAILED');
      setError(
        'Your Privy session changed while authorizing. Nothing was sent. Please try again.'
      );
    }
  }, [authenticated, user?.id, phase, signing]);

  // Confirms the wallet Privy exposes is the registered wallet of the
  // customer signed in to WhalesVault, and returns that exact wallet.
  async function verifyRegisteredWallet(): Promise<PrivyWallet> {
    if (!privyReady || !authenticated || !user?.id) {
      throw new Error('Privy authentication required');
    }

    const response = await fetch(`${API_URL}/api/wallet`, {
      credentials: 'include',
      cache: 'no-store',
    });
    const body = (await response
      .json()
      .catch(() => null)) as ApiResponse<RegisteredWallet> | null;

    if (!response.ok || !body?.success || !body.data) {
      throw new Error(body?.error || 'Unable to verify wallet');
    }

    const registered = body.data;
    if (
      registered.userId !== customerId ||
      registered.privyUserId !== user.id ||
      registered.chainId !== CHAIN_ID
    ) {
      throw new Error(
        'Wallet verification failed. Sign in to the correct customer account.'
      );
    }

    const wallet = wallets.find(
      (candidate) =>
        isEmbeddedEthereumWallet(candidate) &&
        candidate.address.toLowerCase() === registered.address.toLowerCase()
    );
    if (!wallet) {
      throw new Error(
        'Your registered wallet is not available in this Privy session.'
      );
    }
    return wallet;
  }

  function resetTransfer() {
    flowRef.current += 1;
    busyRef.current = false;
    sendLockRef.current = false;
    verifiedAddressRef.current = null;
    setPrepared(null);
    setPhase('IDLE');
    setSigning(false);
    setError('');
    setMessage('');
    setTxHash(null);
    setUnknownOutcome(false);
  }

  async function prepareTransfer() {
    if (busyRef.current || locked) return;

    busyRef.current = true;
    setPhase('PREPARING');
    setError('');
    setMessage('');
    setPrepared(null);

    try {
      if (!walletAddress) {
        throw new Error('No Privy wallet available');
      }
      if (!ADDRESS_REGEX.test(recipient)) {
        throw new Error('Enter a valid Ethereum address');
      }
      if (
        !/^\d+(?:\.\d{1,6})?$/.test(amount) ||
        Number(amount) <= 0 ||
        Number(amount) > 1
      ) {
        throw new Error('Enter an amount between 0.000001 and 1 USDC');
      }

      const wallet = await verifyRegisteredWallet();

      if (recipient.toLowerCase() === wallet.address.toLowerCase()) {
        throw new Error('Cannot send to your own wallet');
      }

      const response = await fetch(`${API_URL}/api/wallet/transfer/prepare`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient, amount }),
      });
      const result = (await response
        .json()
        .catch(() => null)) as ApiResponse<PreparedTransfer> | null;

      if (!response.ok || !result?.success || !result.data) {
        throw new Error(result?.error || 'Unable to prepare transfer');
      }

      validatePreparedTransfer(result.data, wallet.address, recipient, amount);

      setPrepared(result.data);
      setPhase('READY');
      setMessage('Transaction prepared. Review the details, then authorize.');
    } catch (err) {
      setPhase('IDLE');
      setError(errorMessage(err, 'Transfer preparation failed'));
    } finally {
      busyRef.current = false;
    }
  }

  // Step 1 (customer clicks "Authorize & Send"): verify the wallet and prove
  // the Privy connection works. Nothing is signed or sent here.
  async function beginAuthorization() {
    if (!prepared || busyRef.current || sendLockRef.current || locked) return;

    busyRef.current = true;
    const flow = (flowRef.current += 1);
    const alive = () => flow === flowRef.current;
    setError('');
    setMessage('');

    try {
      if (!privyReady || !authenticated || !user?.id) {
        throw new Error(
          'Your Privy session is not active. Wait a moment or sign in again.'
        );
      }
      if (!walletsReady) {
        throw new Error(
          'Your wallet is still initializing. Try again in a moment.'
        );
      }

      setPhase('VERIFYING');
      const wallet = await verifyRegisteredWallet();
      if (!alive()) return;
      validatePreparedTransfer(prepared, wallet.address, recipient, amount);
      verifiedAddressRef.current = wallet.address;

      setPhase('CONNECTING');
      await ensureWalletConnected(wallet);
      if (!alive()) return;

      setPhase('AWAITING_APPROVAL');
      if (USE_PRIVY_CONFIRMATION_MODAL) {
        await signAndSend(wallet);
      }
    } catch (err) {
      if (!alive()) return;
      setPhase('FAILED');
      setError(errorMessage(err, 'Authorization could not start'));
    } finally {
      if (alive()) busyRef.current = false;
    }
  }

  function cancelAuthorization() {
    if (signing) return; // a signing request is already pending in Privy
    flowRef.current += 1;
    busyRef.current = false;
    setPhase('REJECTED');
    setMessage('Authorization cancelled. Nothing was sent.');
  }

  // Step 2 (customer approves): sign and broadcast on Base Sepolia only.
  async function signAndSend(wallet: PrivyWallet) {
    if (sendLockRef.current || !prepared) return;

    sendLockRef.current = true;
    setSigning(true);
    setError('');
    setMessage('');

    let nonceBefore: number | null = null;
    let hash: `0x${string}` | null = null;

    try {
      if (!authenticated || !user?.id) {
        throw new Error('Privy authentication required');
      }
      if (verifiedAddressRef.current?.toLowerCase() !== wallet.address.toLowerCase()) {
        throw new Error('Wallet was not verified for this transfer');
      }

      // Hard network guard. This flow never targets anything but Base Sepolia.
      if (
        CHAIN_ID !== 84532 ||
        prepared.chainId !== 84532 ||
        prepared.transaction.chainId !== 84532
      ) {
        throw new Error('Incorrect blockchain network. Transfer NOT sent.');
      }
      validatePreparedTransfer(prepared, wallet.address, recipient, amount);

      nonceBefore = await publicClient.getTransactionCount({
        address: getAddress(wallet.address),
        blockTag: 'pending',
      });

      // The chain is passed explicitly, so the result does not depend on
      // which network the embedded provider currently reports.
      const result = await sendTransaction(
        {
          to: getAddress(prepared.transaction.to),
          data: prepared.transaction.data as `0x${string}`,
          chainId: CHAIN_ID,
        },
        {
          address: wallet.address,
          uiOptions: { showWalletUIs: USE_PRIVY_CONFIRMATION_MODAL },
        }
      );

      if (typeof result.hash !== 'string' || !HASH_REGEX.test(result.hash)) {
        throw new Error('Wallet did not return a valid transaction hash');
      }
      hash = result.hash as `0x${string}`;
    } catch (err) {
      console.error('[USDC TRANSFER]', err);
      await handleSigningFailure(err, wallet.address, nonceBefore);
      setSigning(false);
      return;
    }

    setSigning(false);
    if (!hash) return;

    // From here on the transfer is locked: no second submission is possible.
    setTxHash(hash);
    setPhase('SUBMITTED');
    setMessage('Transaction submitted. Waiting for Base Sepolia confirmation…');
    await confirmOnChain(hash, wallet.address, prepared.amount);
  }

  async function handleSigningFailure(
    err: unknown,
    sender: string,
    nonceBefore: number | null
  ) {
    if (isUserRejection(err)) {
      sendLockRef.current = false;
      setPhase('REJECTED');
      setMessage('Authorization was declined. Nothing was sent.');
      return;
    }

    // Unknown failure: check whether a transaction might have been broadcast
    // anyway before allowing the customer to try again.
    let maybeSent = false;
    if (nonceBefore !== null) {
      try {
        const after = await publicClient.getTransactionCount({
          address: getAddress(sender),
          blockTag: 'pending',
        });
        maybeSent = after > nonceBefore;
      } catch {
        maybeSent = true; // cannot tell: be conservative
      }
    }

    setPhase('FAILED');
    setError(errorMessage(err, 'Transaction failed'));
    if (maybeSent) {
      setUnknownOutcome(true);
      setMessage(
        'A transaction may have been broadcast. Check your wallet on BaseScan before trying again. Retry is disabled.'
      );
    } else {
      sendLockRef.current = false;
    }
  }

  async function confirmOnChain(
    hash: `0x${string}`,
    sender: string,
    amountLabel: string
  ) {
    try {
      const receipt = await publicClient.waitForTransactionReceipt({
        hash,
        timeout: RECEIPT_TIMEOUT_MS,
      });

      if (receipt.status !== 'success') {
        setPhase('FAILED');
        setError(
          'The transaction was mined but reverted on Base Sepolia. No USDC moved; gas was spent.'
        );
        setMessage('');
        return;
      }

      if (
        receipt.from.toLowerCase() !== sender.toLowerCase() ||
        receipt.to?.toLowerCase() !== USDC_CONTRACT.toLowerCase()
      ) {
        setPhase('FAILED');
        setError(
          'The confirmed transaction does not match the prepared transfer. Contact support with the transaction hash.'
        );
        setMessage('');
        return;
      }

      setPhase('CONFIRMED');
      setMessage(`${amountLabel} test USDC transfer confirmed on Base Sepolia.`);
    } catch {
      setPhase('PENDING_UNVERIFIED');
      setMessage(
        'Transaction submitted, but Base Sepolia confirmation has not been seen yet. Check BaseScan. Do not send again.'
      );
    }
  }

  // Read-only connection check, plus an optional harmless message signature.
  // Neither creates or broadcasts a transaction.
  async function runDiagnostics(includeSignature: boolean) {
    if (diagBusy || flowActive) return;

    setDiagBusy(true);
    setDiag([]);
    const log = (line: string) => setDiag((previous) => [...previous, line]);

    try {
      log(
        `Privy ready: ${privyReady} · authenticated: ${authenticated} · wallets ready: ${walletsReady}`
      );
      const wallet = await verifyRegisteredWallet();
      log(`✓ Registered customer wallet found in Privy: ${wallet.address}`);

      await ensureWalletConnected(wallet);
      log('✓ Embedded wallet connected and controls this address');

      const provider = await withTimeout(
        wallet.getEthereumProvider(),
        CONNECT_TIMEOUT_MS,
        'Provider unavailable'
      );
      const chain = await withTimeout(
        provider.request({ method: 'eth_chainId' }),
        CONNECT_TIMEOUT_MS,
        'Provider did not report a chain'
      );
      log(
        `ℹ Provider reports chain ${String(chain)}. Informational only: transfers always specify Base Sepolia (84532).`
      );

      if (includeSignature) {
        const text =
          'WhalesVault wallet check\n' +
          `Customer: ${customerId}\n` +
          'This is NOT a transaction. No funds move.\n' +
          `Time: ${new Date().toISOString()}`;

        const { signature } = await signMessage(
          { message: text },
          {
            address: wallet.address,
            uiOptions: { showWalletUIs: USE_PRIVY_CONFIRMATION_MODAL },
          }
        );

        const valid = await verifyMessage({
          address: getAddress(wallet.address),
          message: text,
          signature: signature as `0x${string}`,
        });
        if (!valid) throw new Error('Signature did not verify for this wallet');
        log('✓ Message signed and verified for this wallet. No transaction was created.');
      }
    } catch (err) {
      log(`✗ ${errorMessage(err, 'Wallet check failed')}`);
    } finally {
      setDiagBusy(false);
    }
  }

  const showStepper =
    STEP_ORDER.includes(phase) || phase === 'PENDING_UNVERIFIED';
  const showReview =
    Boolean(prepared) &&
    !locked &&
    phase !== 'IDLE' &&
    phase !== 'PREPARING';
  const showApproval =
    Boolean(prepared) &&
    phase === 'AWAITING_APPROVAL' &&
    !USE_PRIVY_CONFIRMATION_MODAL;
  const inputsDisabled = flowActive || diagBusy || locked;

  return (
    <div className="rounded-2xl border border-neutral-800 bg-neutral-900 p-6 text-white space-y-5">
      <div>
        <h2 className="text-xl font-semibold">Send Test USDC</h2>
        <p className="text-sm text-neutral-400 mt-1">Base Sepolia Testnet</p>
      </div>

      <div className="text-xs text-neutral-400 break-all">
        <span className="font-semibold text-neutral-200">Sender:</span>{' '}
        {walletAddress || 'Wallet unavailable'}
      </div>

      <div>
        <label className="block text-sm mb-2">Recipient Wallet Address</label>
        <input
          value={recipient}
          onChange={(event) => {
            setRecipient(event.target.value.trim());
            setPrepared(null);
            setPhase('IDLE');
          }}
          disabled={inputsDisabled}
          placeholder="0x..."
          className="w-full rounded-lg bg-neutral-950 border border-neutral-700 p-3 text-sm outline-none focus:border-emerald-500"
        />
      </div>

      <div>
        <label className="block text-sm mb-2">Amount (USDC)</label>
        <input
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
            setPrepared(null);
            setPhase('IDLE');
          }}
          disabled={inputsDisabled}
          inputMode="decimal"
          className="w-full rounded-lg bg-neutral-950 border border-neutral-700 p-3 text-sm outline-none focus:border-emerald-500"
        />
        <p className="text-xs text-neutral-500 mt-2">
          Development limit: 1 test USDC per transfer.
        </p>
      </div>

      {!prepared && !locked && (
        <button
          type="button"
          onClick={prepareTransfer}
          disabled={flowActive || diagBusy || !sdkReady || !walletAddress}
          className="w-full rounded-lg bg-emerald-500 text-neutral-950 p-3 font-semibold disabled:opacity-50"
        >
          {phase === 'PREPARING'
            ? 'Preparing...'
            : sdkReady
              ? 'Prepare Transfer'
              : 'Preparing wallet...'}
        </button>
      )}

      {showReview && prepared && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
          <h3 className="font-semibold">Review Transaction</h3>

          <div className="text-sm space-y-2">
            <p>
              Amount: <strong>{prepared.amount} USDC</strong>
            </p>
            <p className="break-all">Recipient: {prepared.recipient}</p>
            <p>Network: {prepared.network} (chain {CHAIN_ID})</p>
            <p className="break-all text-xs text-neutral-400">
              Token contract: {prepared.transaction.to}
            </p>
            <p>
              Estimated gas units: {prepared.gasEstimate} (not the ETH fee)
            </p>
            <p className="text-xs text-amber-300">
              Base Sepolia testnet only. Confirmed transfers cannot be
              reversed. Authorizing first verifies your wallet connection;
              nothing is sent until you approve.
            </p>
          </div>

          {phase !== 'AWAITING_APPROVAL' && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={beginAuthorization}
                disabled={flowActive || diagBusy || !sdkReady}
                className="flex-1 rounded-lg bg-emerald-500 text-neutral-950 p-3 font-semibold disabled:opacity-50"
              >
                {phase === 'VERIFYING' || phase === 'CONNECTING'
                  ? 'Working...'
                  : 'Authorize & Send'}
              </button>
              {(phase === 'VERIFYING' || phase === 'CONNECTING') && (
                <button
                  type="button"
                  onClick={cancelAuthorization}
                  className="rounded-lg border border-neutral-600 px-4 text-sm"
                >
                  Cancel
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {showApproval && prepared && (
        <div
          role="group"
          aria-label="Approve transaction"
          className="rounded-xl border border-amber-400/40 bg-amber-400/5 p-4 space-y-3"
        >
          <h3 className="font-semibold">Approve &amp; sign</h3>
          <p className="text-sm text-neutral-300">
            Your Privy wallet is connected. Approving will sign and broadcast
            exactly this transfer of{' '}
            <strong>{prepared.amount} USDC</strong> to{' '}
            <span className="break-all">{prepared.recipient}</span> on Base
            Sepolia.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                const wallet = wallets.find(
                  (candidate) =>
                    isEmbeddedEthereumWallet(candidate) &&
                    candidate.address.toLowerCase() ===
                      verifiedAddressRef.current?.toLowerCase()
                );
                if (!wallet) {
                  setPhase('FAILED');
                  setError('Wallet is no longer available. Nothing was sent.');
                  return;
                }
                void signAndSend(wallet);
              }}
              disabled={signing}
              className="flex-1 rounded-lg bg-emerald-500 text-neutral-950 p-3 font-semibold disabled:opacity-50"
            >
              {signing ? 'Signing...' : 'Approve & Sign'}
            </button>
            <button
              type="button"
              onClick={cancelAuthorization}
              disabled={signing}
              className="rounded-lg border border-neutral-600 px-4 text-sm disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {showStepper && (
        <ol
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs"
        >
          {STEP_ORDER.map((step) => {
            const state = stepState(step, phase);
            const spinning =
              state === 'active' &&
              (step === 'VERIFYING' ||
                step === 'CONNECTING' ||
                (step === 'SUBMITTED' && phase === 'SUBMITTED') ||
                (step === 'AWAITING_APPROVAL' && signing));
            return (
              <li
                key={step}
                className={
                  state === 'done'
                    ? 'flex items-center gap-1.5 text-emerald-400'
                    : state === 'active'
                      ? 'flex items-center gap-1.5 text-amber-300'
                      : 'flex items-center gap-1.5 text-neutral-500'
                }
              >
                {state === 'done' ? (
                  <span aria-hidden="true">✓</span>
                ) : spinning ? (
                  <Spinner />
                ) : (
                  <span aria-hidden="true">●</span>
                )}
                {STEP_LABELS[step]}
              </li>
            );
          })}
        </ol>
      )}

      {message && (
        <p
          className={
            phase === 'REJECTED' || phase === 'PENDING_UNVERIFIED' || unknownOutcome
              ? 'text-sm text-amber-300'
              : 'text-sm text-emerald-400'
          }
        >
          {message}
        </p>
      )}

      {error && (
        <p className="text-sm text-red-400" role="alert">
          {error}
        </p>
      )}

      {txHash && (
        <div className="space-y-2 text-sm">
          <p className="text-neutral-300">
            Status:{' '}
            {phase === 'CONFIRMED'
              ? 'Confirmed'
              : phase === 'FAILED'
                ? 'Failed on-chain'
                : 'Pending / Check Explorer'}
          </p>
          <a
            href={`https://sepolia.basescan.org/tx/${txHash}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-emerald-400 underline break-all"
          >
            View Transaction on BaseScan
          </a>
        </div>
      )}

      {locked && !flowActive && (
        <button
          type="button"
          onClick={resetTransfer}
          className="w-full rounded-lg border border-neutral-600 p-3 text-sm"
        >
          {phase === 'CONFIRMED'
            ? 'Start a new transfer'
            : 'I have checked BaseScan: start over'}
        </button>
      )}

      <details className="text-xs text-neutral-400">
        <summary className="cursor-pointer select-none">
          Wallet diagnostics (no transaction)
        </summary>
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void runDiagnostics(false)}
              disabled={diagBusy || flowActive || !sdkReady}
              className="rounded-lg border border-neutral-600 px-3 py-2 disabled:opacity-50"
            >
              Check wallet connection
            </button>
            <button
              type="button"
              onClick={() => void runDiagnostics(true)}
              disabled={diagBusy || flowActive || !sdkReady}
              className="rounded-lg border border-neutral-600 px-3 py-2 disabled:opacity-50"
            >
              Check + sign test message
            </button>
            {diagBusy && <Spinner />}
          </div>
          {diag.length > 0 && (
            <ul className="space-y-1 break-all font-mono" role="status">
              {diag.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </div>
  );
}