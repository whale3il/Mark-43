import React from 'react';
import { KeyRound } from 'lucide-react';

interface PinReminderBannerProps {
  theme: 'dark' | 'light';
  busy?: boolean;
  onSetPin: () => void;
  onLater: () => void;
}

export const PinReminderBanner: React.FC<PinReminderBannerProps> = ({
  theme,
  busy = false,
  onSetPin,
  onLater,
}) => {
  const isLight = theme === 'light';

  return (
    <div
      role="region"
      aria-label="Set your transaction PIN"
      className={`max-w-7xl mx-auto mb-5 rounded-2xl border p-4 sm:px-5 sm:py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 transition-colors ${
        isLight
          ? 'bg-white border-slate-200 text-slate-900 shadow-xs'
          : 'bg-neutral-900 border-neutral-800 text-neutral-100'
      }`}
    >
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <div
          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
            isLight
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
          }`}
        >
          <KeyRound className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className={`text-sm font-semibold ${isLight ? 'text-slate-900' : 'text-neutral-100'}`}>
            Set your transaction PIN
          </div>
          <p className={`text-xs mt-0.5 ${isLight ? 'text-slate-600' : 'text-neutral-400'}`}>
            Create a 4-digit PIN to authorize NGN and USDC transfers.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 sm:pl-4">
        <button
          type="button"
          onClick={onLater}
          disabled={busy}
          className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
            isLight
              ? 'border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900'
              : 'border-neutral-800 bg-neutral-950 hover:bg-neutral-800 text-neutral-300 hover:text-neutral-100'
          }`}
        >
          Later
        </button>

        <button
          type="button"
          onClick={onSetPin}
          disabled={busy}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50"
        >
          Set PIN
        </button>
      </div>
    </div>
  );
};
