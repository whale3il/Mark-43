import React, { useEffect } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import { AccountReadinessResult } from '../../hooks/useAccountReadiness';
import { ReadinessStepId } from '../../types/onboarding';

interface AccountReadinessViewProps {
  readiness: AccountReadinessResult;
  theme?: 'dark' | 'light';
  toggleTheme?: () => void;
  onOpenDashboard: () => void;
  onLogout: () => void;
}

const READINESS_MILESTONES: Array<{
  id: ReadinessStepId;
  percent: 25 | 50 | 75 | 100;
  label: string;
}> = [
  {
    id: 'session',
    percent: 25,
    label: 'WhalesVault session confirmed by GET /api/auth/me',
  },
  {
    id: 'privy',
    percent: 50,
    label: 'Privy authenticated',
  },
  {
    id: 'wallet',
    percent: 75,
    label: 'Wallet registration confirmed. Loading the account overview.',
  },
  {
    id: 'overview',
    percent: 100,
    label: 'Account overview loaded. Open the dashboard.',
  },
];

export const AccountReadinessView: React.FC<AccountReadinessViewProps> = ({
  readiness,
  theme = 'dark',
  onOpenDashboard,
  onLogout,
}) => {
  const isLight = theme === 'light';
  const { percent, statusMessage, failedStep, retryStep } = readiness;

  // Automatically open dashboard shortly after reaching 100%, while keeping CTA immediately clickable.
  useEffect(() => {
    if (percent !== 100) return;
    const timer = window.setTimeout(() => {
      onOpenDashboard();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [percent, onOpenDashboard]);

  const isStepDone = (id: ReadinessStepId) => {
    if (id === 'session') return readiness.sessionConfirmed;
    if (id === 'privy') return readiness.privyConfirmed;
    if (id === 'wallet') return readiness.walletConfirmed;
    return readiness.overviewConfirmed;
  };

  const isStepActive = (id: ReadinessStepId) => {
    if (failedStep?.id === id) return false;
    if (id === 'session') return !readiness.sessionConfirmed;
    if (id === 'privy') return readiness.sessionConfirmed && !readiness.privyConfirmed;
    if (id === 'wallet') {
      return readiness.sessionConfirmed && readiness.privyConfirmed && !readiness.walletConfirmed;
    }
    return (
      readiness.sessionConfirmed &&
      readiness.privyConfirmed &&
      readiness.walletConfirmed &&
      !readiness.overviewConfirmed
    );
  };

  return (
    <div
      className={`min-h-screen flex flex-col transition-colors duration-200 ${
        isLight ? 'bg-slate-50 text-slate-900' : 'bg-neutral-950 text-neutral-100'
      }`}
    >
      {/* Top Bar without sidebar */}
      <header className="w-full max-w-4xl mx-auto px-5 sm:px-8 pt-5 pb-4 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-xl border ${
              isLight
                ? 'bg-white border-slate-200 text-emerald-600 shadow-2xs'
                : 'bg-neutral-900 border-neutral-800 text-emerald-400'
            }`}
          >
            <span className="text-sm font-bold tracking-wider font-mono">WV</span>
          </div>
          <span
            className={`text-lg font-medium tracking-tight whitespace-nowrap ${
              isLight ? 'text-slate-900' : 'text-neutral-100'
            }`}
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            WhalesVault
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onLogout}
            aria-label="Sign out"
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              isLight
                ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                : 'border-neutral-800 bg-neutral-900 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
            }`}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      {/* Centered Account Readiness Card */}
      <main className="flex-1 w-full max-w-[540px] mx-auto px-5 sm:px-6 py-8 sm:py-12 flex flex-col justify-center">
        <div
          className={`w-full rounded-2xl border p-6 sm:p-8 space-y-6 transition-colors ${
            isLight
              ? 'bg-white border-slate-200 shadow-[0_16px_40px_-16px_rgba(15,23,42,0.08)]'
              : 'bg-neutral-900/90 border-neutral-800 shadow-[0_24px_48px_-16px_rgba(0,0,0,0.65)]'
          }`}
        >
          <div className="space-y-2">
            <h1
              className={`text-3xl font-normal tracking-tight leading-tight ${
                isLight ? 'text-slate-900' : 'text-neutral-100'
              }`}
              style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
            >
              Getting your account ready
            </h1>
            <div className="flex items-baseline justify-between gap-4 pt-1">
              <p className={`text-sm ${isLight ? 'text-slate-600' : 'text-neutral-300'}`} role="status">
                {statusMessage}
              </p>
              <span
                className={`text-sm font-mono font-semibold tabular-nums shrink-0 ${
                  percent === 100
                    ? 'text-emerald-500'
                    : isLight
                    ? 'text-slate-900'
                    : 'text-neutral-100'
                }`}
              >
                {percent}%
              </span>
            </div>

            {/* Progress bar */}
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label="Account readiness progress"
              className={`h-2 w-full rounded-full overflow-hidden ${
                isLight ? 'bg-slate-100' : 'bg-neutral-800'
              }`}
            >
              <div
                className="h-full bg-emerald-500 transition-transform duration-300 ease-out origin-left"
                style={{ transform: `scaleX(${percent / 100})` }}
              />
            </div>
          </div>

          {/* Step-by-step milestone list */}
          <ol className={`divide-y ${isLight ? 'divide-slate-100' : 'divide-neutral-800/80'}`}>
            {READINESS_MILESTONES.map((step) => {
              const done = isStepDone(step.id);
              const active = isStepActive(step.id);
              const failed = failedStep?.id === step.id;

              return (
                <li key={step.id} className="py-3.5 first:pt-1 last:pb-1 flex items-start gap-3">
                  <div
                    className={`mt-0.5 w-6 h-6 rounded-full border flex items-center justify-center shrink-0 ${
                      done
                        ? 'bg-emerald-500 border-emerald-500 text-neutral-950'
                        : failed
                        ? 'bg-red-500/15 border-red-500/40 text-red-500'
                        : active
                        ? isLight
                          ? 'bg-slate-100 border-emerald-600 text-emerald-700'
                          : 'bg-neutral-950 border-emerald-500 text-emerald-400'
                        : isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-400'
                        : 'bg-neutral-950 border-neutral-800 text-neutral-600'
                    }`}
                  >
                    {done ? (
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    ) : failed ? (
                      <AlertCircle className="w-3.5 h-3.5" />
                    ) : active ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <span className="text-[10px] font-mono tabular-nums">{step.percent}</span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs sm:text-sm leading-snug ${
                          done
                            ? isLight
                              ? 'text-slate-900 font-medium'
                              : 'text-neutral-100 font-medium'
                            : failed
                            ? 'text-red-500 font-medium'
                            : active
                            ? isLight
                              ? 'text-slate-800'
                              : 'text-neutral-200'
                            : isLight
                            ? 'text-slate-400'
                            : 'text-neutral-500'
                        }`}
                      >
                        {step.label}
                      </span>
                      <span
                        className={`text-[11px] font-mono tabular-nums shrink-0 ${
                          done
                            ? 'text-emerald-500'
                            : isLight
                            ? 'text-slate-400'
                            : 'text-neutral-500'
                        }`}
                      >
                        {step.percent}%
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>

          {/* Named failure / timeout state with step-specific Retry */}
          {failedStep && (
            <div
              role="alert"
              className="p-4 rounded-xl border border-red-500/30 bg-red-500/10 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-red-600 dark:text-red-300">
                    {failedStep.name} {failedStep.timedOut ? 'timed out' : 'failed'}
                  </div>
                  <p className="text-red-600/90 dark:text-red-300/90 leading-relaxed">
                    {failedStep.message}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => retryStep(failedStep.id)}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry {failedStep.name.toLowerCase()}</span>
              </button>
            </div>
          )}

          {/* Open dashboard CTA when 100% ready */}
          {percent === 100 && (
            <button
              type="button"
              onClick={onOpenDashboard}
              className="w-full min-h-[48px] py-3 px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <span>Open the dashboard</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </main>
    </div>
  );
};
