import React from 'react';
import { AuthVideoPanel } from './AuthVideoPanel';

interface AuthSplitLayoutProps {
  theme?: 'dark' | 'light';
  toggleTheme?: () => void;
  headline: string;
  subtitle: string;
  topActionLabel?: string;
  onTopAction?: () => void;
  onBackToLanding?: () => void;
  videoEyebrow?: string;
  videoCaption?: string;
  children: React.ReactNode;
}

export const AuthSplitLayout: React.FC<AuthSplitLayoutProps> = ({
  theme = 'dark',
  headline,
  subtitle,
  topActionLabel,
  onTopAction,
  onBackToLanding,
  videoEyebrow,
  videoCaption,
  children,
}) => {
  const isLight = theme === 'light';
  const brand = (
    <>
      <span
        className={`flex h-9 w-9 items-center justify-center rounded-xl border ${
          isLight
            ? 'bg-white border-slate-200 text-emerald-600 shadow-xs'
            : 'bg-neutral-900 border-neutral-800 text-emerald-400'
        }`}
      >
        <span className="text-sm font-bold tracking-wider font-mono">WV</span>
      </span>
      <span
        className={`text-lg font-medium tracking-tight whitespace-nowrap ${
          isLight ? 'text-slate-900' : 'text-neutral-100'
        }`}
        style={{ fontFamily: 'var(--font-serif)' }}
      >
        WhalesVault
      </span>
    </>
  );

  return (
    <div
      className={`min-h-screen flex flex-col transition-colors duration-200 ${
        isLight ? 'bg-slate-50 text-slate-900' : 'bg-neutral-950 text-neutral-100'
      }`}
    >
      {/* Minimal unauthenticated top bar */}
      <header className="w-full max-w-[1360px] mx-auto px-5 sm:px-8 py-5 flex items-center justify-between gap-4 shrink-0">
        {onBackToLanding ? (
          <button type="button" onClick={onBackToLanding} aria-label="WhalesVault home" className="flex items-center gap-2.5 rounded-xl">
            {brand}
          </button>
        ) : (
          <div className="flex items-center gap-2.5">{brand}</div>
        )}

        {topActionLabel && onTopAction && (
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onTopAction}
              className={`whitespace-nowrap shrink-0 text-xs font-medium px-3.5 py-2 rounded-xl border transition-colors ${
                isLight
                  ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  : 'border-neutral-800 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 hover:text-neutral-100'
              }`}
            >
              {topActionLabel}
            </button>
          </div>
        )}
      </header>

      {/* Split screen: form first on mobile (order-1), video panel second (order-2) */}
      <main className="flex-1 w-full max-w-[1360px] mx-auto px-5 sm:px-8 pb-8 pt-2 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
        <section className="lg:col-span-6 order-1 flex flex-col items-center justify-center py-2 sm:py-4">
          <div className="w-full max-w-[420px] text-center mb-6">
            <h1
              className={`text-3xl sm:text-[42px] leading-[1.08] font-normal tracking-tight ${
                isLight ? 'text-slate-900' : 'text-neutral-100'
              }`}
              style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
            >
              {headline}
            </h1>
            <p className={`text-sm mt-2.5 leading-relaxed ${isLight ? 'text-slate-600' : 'text-neutral-400'}`}>
              {subtitle}
            </p>
          </div>

          <div
            className={`w-full max-w-[420px] rounded-2xl border p-6 sm:p-7 transition-colors ${
              isLight
                ? 'bg-white border-slate-200/90 shadow-[0_16px_40px_-16px_rgba(15,23,42,0.1)]'
                : 'bg-neutral-900/90 border-neutral-800 shadow-[0_24px_48px_-16px_rgba(0,0,0,0.65)]'
            }`}
          >
            {children}
          </div>

          <p className={`mt-6 text-center text-[11px] ${isLight ? 'text-slate-400' : 'text-neutral-600'}`}>
            © {new Date().getFullYear()} WhalesVault
          </p>
        </section>

        <aside className="lg:col-span-6 order-2 flex items-stretch">
          <AuthVideoPanel eyebrow={videoEyebrow} caption={videoCaption} />
        </aside>
      </main>
    </div>
  );
};
