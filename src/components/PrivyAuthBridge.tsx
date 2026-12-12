import { useCallback, useEffect, useRef, useState } from 'react';
import {
  usePrivy,
  useCreateWallet,
  useSubscribeToJwtAuthWithFlag,
} from '@privy-io/react-auth';

export interface PrivyBridgeState {
  ready: boolean;
  authenticated: boolean;
  privyUserId: string | null;
  identityVerified: boolean;
  walletConfirmed: boolean;
  walletAddress: string | null;
  errorStep: 'privy' | 'wallet' | null;
  errorMessage: string | null;
}

interface Props {
  customerId: string | null;
  authReady: boolean;
  retryTrigger?: number;
  onStateChange?: (state: PrivyBridgeState) => void;
}

interface ApiResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

interface PrivyIdentityResponse {
  connected: boolean;
  privyUserId: string | null;
}

interface RegisteredWallet {
  id: string;
  userId: string;
  privyUserId: string;
  address: string;
  chainId: number;
}

const API_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:5000'
)
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

async function apiRequest(
  path: string,
  init?: RequestInit
): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
  });
}

async function readApiResponse<T>(
  response: Response
): Promise<T> {
  const result = (await response.json().catch(() => null)) as
    | ApiResult<T>
    | null;

  if (!response.ok || !result?.success || !result.data) {
    throw new Error(
      result?.error ||
      `Request failed: HTTP ${response.status}`
    );
  }

  return result.data;
}

async function connectPrivyIdentity(
  privyAccessToken: string
): Promise<void> {
  const response = await apiRequest(
    '/api/wallet/identity/connect',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ privyAccessToken }),
    }
  );

  if (!response.ok) {
    const result = await response.json().catch(() => null);

    throw new Error(
      result?.error ||
      `Identity connection failed: HTTP ${response.status}`
    );
  }
}

async function verifyPrivyIdentity(
  expectedPrivyUserId: string
): Promise<void> {
  const response = await apiRequest(
    '/api/wallet/identity'
  );

  const identity =
    await readApiResponse<PrivyIdentityResponse>(response);

  if (
    !identity.connected ||
    identity.privyUserId !== expectedPrivyUserId
  ) {
    throw new Error(
      'WhalesVault and Privy identities do not match'
    );
  }
}

async function registerWallet(
  privyAccessToken: string
): Promise<RegisteredWallet> {
  const response = await apiRequest(
    '/api/wallet/register',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ privyAccessToken }),
    }
  );

  return readApiResponse<RegisteredWallet>(response);
}

async function registerWithRetry(
  token: string,
  isCancelled: () => boolean
): Promise<RegisteredWallet | null> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    if (isCancelled()) return null;

    try {
      return await registerWallet(token);
    } catch (error) {
      const syncPending =
        error instanceof Error &&
        error.message.includes(
          'No verified Privy Ethereum wallet found'
        );

      if (!syncPending || attempt === 4) {
        throw error;
      }

      console.warn(
        `[WALLET] Waiting for wallet synchronization (${attempt}/4)`
      );

      await sleep(1500 * attempt);
    }
  }

  return null;
}

export default function PrivyAuthBridge({
  customerId,
  authReady,
  retryTrigger = 0,
  onStateChange,
}: Props) {
  const {
    ready,
    authenticated,
    user,
    getAccessToken,
  } = usePrivy();

  const { createWallet } = useCreateWallet();

  const processingRef = useRef<string | null>(null);
  const completedRef = useRef<string | null>(null);
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  const [bridgeStatus, setBridgeStatus] = useState<{
    identityVerified: boolean;
    walletConfirmed: boolean;
    walletAddress: string | null;
    errorStep: 'privy' | 'wallet' | null;
    errorMessage: string | null;
  }>({
    identityVerified: false,
    walletConfirmed: false,
    walletAddress: null,
    errorStep: null,
    errorMessage: null,
  });

  // Keep the latest SDK methods accessible without
  // restarting provisioning whenever function references change.
  const sdkRef = useRef({
    getAccessToken,
    createWallet,
    user,
  });

  sdkRef.current = {
    getAccessToken,
    createWallet,
    user,
  };

  // Cache a short-lived JWT per customer. This deduplicates simultaneous
  // requests from the Privy auth subscription without persisting tokens.
  const jwtCacheRef = useRef<{
    customerId: string;
    token: string;
    validUntil: number;
  } | null>(null);
  const jwtRequestRef = useRef<Promise<string | undefined> | null>(null);

  // 1. Authenticate Privy using WhalesVault's customer JWT.
  //
  // Privy's contract for getExternalJwt: resolve with the JWT, or with
  // `undefined` when the customer is not authenticated. It must NOT throw:
  // a thrown error is treated by Privy as an invalid session and logs the user
  // out, which tears down the embedded-wallet connection (the iframe needs a
  // valid access token to reconstruct the wallet). Transient failures are
  // retried, then reported as `undefined`.
  const getExternalJwt = useCallback(async (): Promise<string | undefined> => {
    if (!authReady || !customerId) return undefined;

    const cached = jwtCacheRef.current;
    if (
      cached?.customerId === customerId &&
      Date.now() < cached.validUntil
    ) {
      return cached.token;
    }

    // Share an in-flight request if the SDK asks more than once at a time.
    if (jwtRequestRef.current) return jwtRequestRef.current;

    const request = (async (): Promise<string | undefined> => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          console.log('[PRIVY] Requesting customer JWT');
          const response = await apiRequest('/api/wallet/identity/auth-token');
          console.log('[PRIVY] JWT endpoint status:', response.status);

          if (response.status === 401 || response.status === 403) {
            // The WhalesVault session is genuinely gone: report "unauthenticated".
            console.warn('[PRIVY] Customer session rejected by backend');
            jwtCacheRef.current = null;
            return undefined;
          }

          const result = await readApiResponse<{
            token: string;
            expiresIn: number;
          }>(response);

          if (!result.token) throw new Error('Missing Privy authentication JWT');

          // Backend tokens expire after approximately five minutes. Cache
          // for at most 45 seconds, with a safety margin before expiry.
          const ttlMs = Math.max(0, Math.min(45_000, (result.expiresIn - 30) * 1000));
          jwtCacheRef.current = {
            customerId,
            token: result.token,
            validUntil: Date.now() + ttlMs,
          };
          console.log('[PRIVY] Customer JWT received');
          setBridgeStatus((prev) =>
            prev.errorStep === 'privy'
              ? { ...prev, errorStep: null, errorMessage: null }
              : prev
          );
          return result.token;
        } catch (error) {
          console.warn(`[PRIVY] JWT request failed (${attempt}/3):`, error);
          if (attempt < 3) await sleep(500 * attempt);
        }
      }

      jwtCacheRef.current = null;
      setBridgeStatus((prev) => ({
        ...prev,
        errorStep: 'privy',
        errorMessage: 'Unable to obtain a Privy authentication token.',
      }));
      return undefined;
    })();

    jwtRequestRef.current = request;
    try {
      return await request;
    } finally {
      if (jwtRequestRef.current === request) jwtRequestRef.current = null;
    }
  }, [authReady, customerId, retryTrigger]);

  useSubscribeToJwtAuthWithFlag({
    isAuthenticated: authReady && Boolean(customerId),
    isLoading: !authReady,
    getExternalJwt,
  });

  // Emit real-time Privy & wallet lifecycle state to onboarding readiness tracker.
  useEffect(() => {
    onStateChangeRef.current?.({
      ready,
      authenticated,
      privyUserId: user?.id ?? null,
      identityVerified: bridgeStatus.identityVerified,
      walletConfirmed: bridgeStatus.walletConfirmed,
      walletAddress: bridgeStatus.walletAddress,
      errorStep: bridgeStatus.errorStep,
      errorMessage: bridgeStatus.errorMessage,
    });
  }, [
    ready,
    authenticated,
    user?.id,
    bridgeStatus.identityVerified,
    bridgeStatus.walletConfirmed,
    bridgeStatus.walletAddress,
    bridgeStatus.errorStep,
    bridgeStatus.errorMessage,
  ]);

  // Clear cached JWT when parent triggers a retry.
  useEffect(() => {
    if (retryTrigger > 0) {
      jwtCacheRef.current = null;
      setBridgeStatus((prev) => ({
        ...prev,
        errorStep: null,
        errorMessage: null,
      }));
    }
  }, [retryTrigger]);

  // 2. Display authentication status for troubleshooting.
  useEffect(() => {
    console.log('[PRIVY] Authentication state:', {
      customerReady: authReady,
      hasCustomer: Boolean(customerId),
      privyReady: ready,
      privyAuthenticated: authenticated,
      hasPrivyUser: Boolean(user?.id),
    });
  }, [
    authReady,
    customerId,
    ready,
    authenticated,
    user?.id,
  ]);

  // 3. Provision a wallet only after authentication.
  useEffect(() => {
    if (!authReady || !customerId) {
      return;
    }

    if (!ready) {
      console.log('[PRIVY] SDK initializing');
      return;
    }

    if (!authenticated || !user?.id) {
      console.log(
        '[PRIVY] Waiting for JWT authentication'
      );
      return;
    }

    const privyUserId = user.id;
    const identityKey = `${customerId}:${privyUserId}`;

    if (completedRef.current === identityKey) {
      return;
    }

    if (processingRef.current === identityKey) {
      return;
    }

    let cancelled = false;

    async function provisionWallet() {
      processingRef.current = identityKey;

      try {
        console.log(
          '[PRIVY] Authentication successful:',
          privyUserId
        );

        console.log('[PRIVY] Retrieving Privy access token...');
        const token =
          await sdkRef.current.getAccessToken();

        if (!token || cancelled) {
          if (!token) {
            throw new Error(
              'Privy did not return an access token'
            );
          }
          return;
        }

        // 4. Verify the Privy identity against
        // the authenticated WhalesVault customer.
        console.log('[PRIVY] Connecting verified identity...');
        await connectPrivyIdentity(token);

        if (cancelled) return;

        console.log('[PRIVY] Checking identity mapping...');
        await verifyPrivyIdentity(privyUserId);

        if (cancelled) return;

        console.log(
          '[PRIVY] Customer identity verified'
        );
        setBridgeStatus((prev) => ({
          ...prev,
          identityVerified: true,
          errorStep: null,
          errorMessage: null,
        }));

        // 5. Retrieve an existing embedded Ethereum wallet.
        const existingWallet =
          sdkRef.current.user?.linkedAccounts.find(
            (account) =>
              account.type === 'wallet' &&
              account.chainType === 'ethereum' &&
              account.walletClientType === 'privy'
          );

        if (existingWallet?.type === 'wallet') {
          console.log(
            '[WALLET] Existing wallet:',
            existingWallet.address
          );
        } else {
          // Recheck the registered wallet before creating.
          // This helps avoid unnecessary creation after
          // a refresh or delayed Privy user-data update.
          const existingResponse = await apiRequest(
            '/api/wallet'
          );

          if (existingResponse.ok) {
            const result =
              (await existingResponse.json()) as
                ApiResult<RegisteredWallet>;

            if (result.success && result.data?.address) {
              if (
                result.data.userId !== customerId ||
                result.data.privyUserId !== privyUserId
              ) {
                throw new Error(
                  'Existing wallet identity mismatch'
                );
              }

              console.log(
                '[WALLET] Previously registered:',
                result.data.address
              );

              completedRef.current = identityKey;
              setBridgeStatus({
                identityVerified: true,
                walletConfirmed: true,
                walletAddress: result.data.address,
                errorStep: null,
                errorMessage: null,
              });
              return;
            }
          } else {
            throw new Error(
              `Wallet lookup failed: HTTP ${existingResponse.status}`
            );
          }

          if (cancelled) return;

          console.log(
            '[WALLET] Creating Ethereum wallet...'
          );

          const wallet =
            await sdkRef.current.createWallet();

          if (!wallet?.address) {
            throw new Error(
              'Wallet creation returned no address'
            );
          }

          console.log(
            '[WALLET] Created:',
            wallet.address
          );
        }

        if (cancelled) return;

        // 6. Register the wallet after backend verification.
        const registered = await registerWithRetry(
          token,
          () => cancelled
        );

        if (!registered || cancelled) return;

        if (
          registered.userId !== customerId ||
          registered.privyUserId !== privyUserId ||
          registered.chainId !== 84532
        ) {
          throw new Error(
            'Wallet registration verification failed'
          );
        }

        completedRef.current = identityKey;
        setBridgeStatus({
          identityVerified: true,
          walletConfirmed: true,
          walletAddress: registered.address,
          errorStep: null,
          errorMessage: null,
        });

        console.log(
          '[WALLET] Successfully registered:',
          registered.address
        );

        console.log(
          '[WALLET] Network: Base Sepolia (84532)'
        );
      } catch (error) {
        if (!cancelled) {
          console.error(
            '[WALLET] Provisioning failed:',
            error
          );
          setBridgeStatus((prev) => ({
            ...prev,
            errorStep: 'wallet',
            errorMessage:
              error instanceof Error
                ? error.message
                : 'Wallet registration failed.',
          }));
        }
      } finally {
        if (processingRef.current === identityKey) {
          processingRef.current = null;
        }
      }
    }

    // Defer startup until after React StrictMode's development-only
    // setup/cleanup replay. Otherwise the first run can be cancelled
    // while getAccessToken() is pending and block the second run.
    const startTimer = window.setTimeout(() => {
      if (!cancelled) void provisionWallet();
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [
    authReady,
    customerId,
    ready,
    authenticated,
    user?.id,
    retryTrigger,
  ]);

  return null;
}