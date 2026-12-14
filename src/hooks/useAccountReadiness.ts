import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthService } from '../services/authService';
import { BankingService, OverviewAccountCard } from '../services/bankingService';
import { PrivyBridgeState } from '../components/PrivyAuthBridge';
import { ReadinessMilestonePercent, ReadinessStepId } from '../types/onboarding';

export interface FailedReadinessStep {
  id: ReadinessStepId;
  name: string;
  message: string;
  timedOut: boolean;
}

export interface ReadinessTimeouts {
  sessionMs?: number;
  privyMs?: number;
  walletMs?: number;
  overviewMs?: number;
}

export interface AccountReadinessResult {
  percent: ReadinessMilestonePercent;
  statusMessage: string;
  sessionConfirmed: boolean;
  privyConfirmed: boolean;
  walletConfirmed: boolean;
  overviewConfirmed: boolean;
  failedStep: FailedReadinessStep | null;
  overviewCards: OverviewAccountCard[] | null;
  walletData: any | null;
  retryStep: (stepId: ReadinessStepId) => void;
}

const DEFAULT_TIMEOUTS: Required<ReadinessTimeouts> = {
  sessionMs: 15_000,
  privyMs: 20_000,
  walletMs: 25_000,
  overviewMs: 15_000,
};

export const MILESTONE_MESSAGES: Record<ReadinessMilestonePercent, string> = {
  0: 'Checking your sign-in',
  25: 'WhalesVault session confirmed by GET /api/auth/me',
  50: 'Privy authenticated',
  75: 'Wallet registration confirmed. Loading the account overview.',
  100: 'Account overview loaded. Open the dashboard.',
};

export function useAccountReadiness(params: {
  customerId: string | null;
  sessionConfirmedInitially: boolean;
  isReadinessVisible: boolean;
  privyState: PrivyBridgeState | null;
  onTriggerPrivyRetry: () => void;
  timeouts?: ReadinessTimeouts;
}): AccountReadinessResult {
  const {
    customerId,
    sessionConfirmedInitially,
    isReadinessVisible,
    privyState,
    onTriggerPrivyRetry,
    timeouts,
  } = params;

  const sessionMs = timeouts?.sessionMs ?? DEFAULT_TIMEOUTS.sessionMs;
  const privyMs = timeouts?.privyMs ?? DEFAULT_TIMEOUTS.privyMs;
  const walletMs = timeouts?.walletMs ?? DEFAULT_TIMEOUTS.walletMs;
  const overviewMs = timeouts?.overviewMs ?? DEFAULT_TIMEOUTS.overviewMs;

  const [sessionConfirmed, setSessionConfirmed] = useState(false);
  const [privyConfirmed, setPrivyConfirmed] = useState(false);
  const [walletConfirmed, setWalletConfirmed] = useState(false);
  const [overviewConfirmed, setOverviewConfirmed] = useState(false);

  const [failedStep, setFailedStep] = useState<FailedReadinessStep | null>(null);
  const [overviewCards, setOverviewCards] = useState<OverviewAccountCard[] | null>(null);
  const [walletData, setWalletData] = useState<any | null>(null);

  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [privyAttempt, setPrivyAttempt] = useState(0);
  const [walletAttempt, setWalletAttempt] = useState(0);
  const [overviewAttempt, setOverviewAttempt] = useState(0);

  const walletLookupInFlight = useRef(false);
  const overviewInFlight = useRef(false);

  // Reset all readiness milestones when the signed-in customer changes or signs out.
  useEffect(() => {
    setSessionConfirmed(Boolean(customerId && sessionConfirmedInitially));
    setPrivyConfirmed(false);
    setWalletConfirmed(false);
    setOverviewConfirmed(false);
    setFailedStep(null);
    setOverviewCards(null);
    setWalletData(null);
    setSessionAttempt(0);
    setPrivyAttempt(0);
    setWalletAttempt(0);
    setOverviewAttempt(0);
    walletLookupInFlight.current = false;
    overviewInFlight.current = false;
  }, [customerId, sessionConfirmedInitially]);

  // Milestone 1 (0% -> 25%): Confirm WhalesVault session via GET /api/auth/me
  useEffect(() => {
    if (!customerId || sessionConfirmed) return;
    let active = true;

    const timeoutId = isReadinessVisible
      ? window.setTimeout(() => {
          if (!active) return;
          setFailedStep({
            id: 'session',
            name: 'Session confirmation',
            message: 'Checking your sign-in via GET /api/auth/me timed out.',
            timedOut: true,
          });
        }, sessionMs)
      : null;

    AuthService.restoreCustomerSession()
      .then((res) => {
        if (!active) return;
        if (timeoutId !== null) window.clearTimeout(timeoutId);
        if (res.success && res.data?.id) {
          setFailedStep((prev) => (prev?.id === 'session' ? null : prev));
          setSessionConfirmed(true);
        } else {
          const msg =
            typeof res.error === 'string'
              ? res.error
              : res.error?.message || 'Unable to confirm your WhalesVault session.';
          setFailedStep({
            id: 'session',
            name: 'Session confirmation',
            message: msg,
            timedOut: false,
          });
        }
      })
      .catch(() => {
        if (!active) return;
        if (timeoutId !== null) window.clearTimeout(timeoutId);
        setFailedStep({
          id: 'session',
          name: 'Session confirmation',
          message: 'Network error while confirming your session.',
          timedOut: false,
        });
      });

    return () => {
      active = false;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [customerId, sessionConfirmed, sessionAttempt, isReadinessVisible, sessionMs]);

  // Milestone 2 (25% -> 50%): Privy authentication
  useEffect(() => {
    if (!customerId || !sessionConfirmed || privyConfirmed) return;

    // 50% needs the WhalesVault backend to have verified the Privy identity for this customer
    // (POST /api/wallet/identity/connect). Holding a Privy token/session alone is not enough.
    if (privyState?.authenticated && privyState.privyUserId && privyState.identityVerified) {
      setFailedStep((prev) => (prev?.id === 'privy' ? null : prev));
      setPrivyConfirmed(true);
      return;
    }

    if (privyState?.errorStep === 'privy') {
      setFailedStep({
        id: 'privy',
        name: 'Privy authentication',
        message: privyState.errorMessage || 'Privy authentication could not be completed.',
        timedOut: false,
      });
      return;
    }

    if (!isReadinessVisible || failedStep?.id === 'privy') return;

    const timeoutId = window.setTimeout(() => {
      setFailedStep({
        id: 'privy',
        name: 'Privy authentication',
        message: 'Privy authentication took longer than expected.',
        timedOut: true,
      });
    }, privyMs);

    return () => window.clearTimeout(timeoutId);
  }, [
    customerId,
    sessionConfirmed,
    privyConfirmed,
    privyState?.authenticated,
    privyState?.privyUserId,
    privyState?.identityVerified,
    privyState?.errorStep,
    privyState?.errorMessage,
    privyAttempt,
    isReadinessVisible,
    failedStep?.id,
    privyMs,
  ]);

  // Milestone 3 (50% -> 75%): Wallet registration confirmed (PrivyAuthBridge + GET /api/wallet)
  useEffect(() => {
    if (!customerId || !sessionConfirmed || !privyConfirmed || walletConfirmed) return;

    if (privyState?.errorStep === 'wallet') {
      setFailedStep({
        id: 'wallet',
        name: 'Wallet registration',
        message: privyState.errorMessage || 'Wallet registration failed.',
        timedOut: false,
      });
      return;
    }

    if (privyState?.walletConfirmed) {
      if (walletLookupInFlight.current) return;
      walletLookupInFlight.current = true;
      let active = true;

      BankingService.getWallet()
        .then((res) => {
          if (!active) return;
          if (res.success && res.data) {
            setWalletData(res.data);
            setFailedStep((prev) => (prev?.id === 'wallet' ? null : prev));
            setWalletConfirmed(true);
          } else {
            const msg =
              typeof res.error === 'string'
                ? res.error
                : (res.error as any)?.message || 'Unable to verify registered wallet details.';
            setFailedStep({
              id: 'wallet',
              name: 'Wallet registration',
              message: msg,
              timedOut: false,
            });
          }
        })
        .catch(() => {
          if (!active) return;
          setFailedStep({
            id: 'wallet',
            name: 'Wallet registration',
            message: 'Network error while verifying wallet registration.',
            timedOut: false,
          });
        })
        .finally(() => {
          walletLookupInFlight.current = false;
        });

      return () => {
        active = false;
      };
    }

    if (!isReadinessVisible || failedStep?.id === 'wallet') return;

    const timeoutId = window.setTimeout(() => {
      setFailedStep({
        id: 'wallet',
        name: 'Wallet registration',
        message: 'Confirming wallet registration timed out.',
        timedOut: true,
      });
    }, walletMs);

    return () => window.clearTimeout(timeoutId);
  }, [
    customerId,
    sessionConfirmed,
    privyConfirmed,
    walletConfirmed,
    privyState?.walletConfirmed,
    privyState?.errorStep,
    privyState?.errorMessage,
    walletAttempt,
    isReadinessVisible,
    failedStep?.id,
    walletMs,
  ]);

  // Milestone 4 (75% -> 100%): Account overview loaded via GET /api/banking/overview
  useEffect(() => {
    if (!customerId || !sessionConfirmed || !privyConfirmed || !walletConfirmed || overviewConfirmed) {
      return;
    }
    if (failedStep?.id === 'overview') return;
    if (overviewInFlight.current) return;

    let active = true;
    overviewInFlight.current = true;

    const timeoutId = isReadinessVisible
      ? window.setTimeout(() => {
          if (!active) return;
          overviewInFlight.current = false;
          setFailedStep({
            id: 'overview',
            name: 'Account overview',
            message: 'Loading your account overview timed out.',
            timedOut: true,
          });
        }, overviewMs)
      : null;

    BankingService.getReadyOverview()
      .then((res) => {
        if (!active) return;
        if (timeoutId !== null) window.clearTimeout(timeoutId);
        if (res.success && res.data) {
          setOverviewCards(res.data);
          setFailedStep((prev) => (prev?.id === 'overview' ? null : prev));
          setOverviewConfirmed(true);
        } else {
          setFailedStep({
            id: 'overview',
            name: 'Account overview',
            message: res.error?.message || 'Unable to load your account overview.',
            timedOut: false,
          });
          // A placeholder overview usually means provisioning has not finished: re-run it (idempotent, server-side).
          if (res.error?.code === 'OVERVIEW_NOT_READY') {
            void BankingService.retryOverviewProvisioning();
          }
        }
      })
      .catch(() => {
        if (!active) return;
        if (timeoutId !== null) window.clearTimeout(timeoutId);
        setFailedStep({
          id: 'overview',
          name: 'Account overview',
          message: 'Network error while loading your account overview.',
          timedOut: false,
        });
      })
      .finally(() => {
        overviewInFlight.current = false;
      });

    return () => {
      active = false;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      overviewInFlight.current = false;
    };
  }, [
    customerId,
    sessionConfirmed,
    privyConfirmed,
    walletConfirmed,
    overviewConfirmed,
    overviewAttempt,
    isReadinessVisible,
    failedStep?.id,
    overviewMs,
  ]);

  const retryStep = useCallback(
    (stepId: ReadinessStepId) => {
      setFailedStep(null);
      if (stepId === 'session') {
        setSessionConfirmed(false);
        setSessionAttempt((n) => n + 1);
      } else if (stepId === 'privy') {
        setPrivyConfirmed(false);
        onTriggerPrivyRetry();
        setPrivyAttempt((n) => n + 1);
      } else if (stepId === 'wallet') {
        setWalletConfirmed(false);
        walletLookupInFlight.current = false;
        if (!privyState?.walletConfirmed) {
          onTriggerPrivyRetry();
        }
        setWalletAttempt((n) => n + 1);
      } else if (stepId === 'overview') {
        setOverviewConfirmed(false);
        overviewInFlight.current = false;
        setOverviewAttempt((n) => n + 1);
      }
    },
    [onTriggerPrivyRetry, privyState?.walletConfirmed]
  );

  const percent: ReadinessMilestonePercent = !sessionConfirmed
    ? 0
    : !privyConfirmed
    ? 25
    : !walletConfirmed
    ? 50
    : !overviewConfirmed
    ? 75
    : 100;

  return {
    percent,
    statusMessage: MILESTONE_MESSAGES[percent],
    sessionConfirmed,
    privyConfirmed,
    walletConfirmed,
    overviewConfirmed,
    failedStep,
    overviewCards,
    walletData,
    retryStep,
  };
}
