import React, { useState } from 'react';
import { ArrowRight, ArrowDownLeft, ArrowLeftRight, Sparkles, Send } from 'lucide-react';
import oceanHeroImage from '../assets/images/whalesvault_ocean_hero_1797263713719.jpg';

interface LandingPageProps {
  onGetStarted: () => void;
  onSignIn: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  onGetStarted,
  onSignIn,
}) => {
  const [heroImageFailed, setHeroImageFailed] = useState(false);

  const handleSignInClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    onSignIn();
  };

  return (
    <div className="min-h-screen bg-[#030a14] text-neutral-100 font-sans antialiased selection:bg-emerald-500/25 selection:text-emerald-200 flex flex-col">
      {/* Top Navigation */}
      <header className="fixed top-0 inset-x-0 z-30 border-b border-white/10 bg-[#030a14]/75 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-[#071628] text-emerald-400">
              <span className="text-sm font-bold tracking-wider font-mono">WV</span>
            </div>
            <span className="text-base font-semibold tracking-tight text-white whitespace-nowrap">
              WhalesVault
            </span>
          </div>

          <nav aria-label="Primary" className="flex items-center gap-5 shrink-0">
            <a
              href="/login"
              onClick={handleSignInClick}
              className="text-sm font-medium text-slate-200 hover:text-emerald-400 transition-colors whitespace-nowrap py-1.5 px-2"
            >
              Sign in
            </a>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        {/* Atmospheric Deep Ocean Hero */}
        <section className="relative min-h-[580px] sm:min-h-[680px] lg:min-h-[760px] flex items-center overflow-hidden bg-[#020812] pt-16">
          {/* Background media & ocean fallback layer */}
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none select-none overflow-hidden bg-gradient-to-b from-[#0a223b] via-[#051426] to-[#030a14]"
          >
            {/* Subtle waterline + fallback whale silhouette while media loads or if unavailable */}
            <svg
              viewBox="0 0 1440 800"
              preserveAspectRatio="xMidYMid slice"
              className="absolute inset-0 w-full h-full opacity-45"
            >
              <defs>
                <linearGradient id="wv-ocean-depth" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0e314f" stopOpacity="0.8" />
                  <stop offset="22%" stopColor="#07213a" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#020812" stopOpacity="1" />
                </linearGradient>
                <radialGradient id="wv-emerald-rays" cx="68%" cy="18%" r="48%">
                  <stop offset="0%" stopColor="#10b981" stopOpacity="0.22" />
                  <stop offset="55%" stopColor="#0f766e" stopOpacity="0.08" />
                  <stop offset="100%" stopColor="#020812" stopOpacity="0" />
                </radialGradient>
              </defs>
              <rect width="1440" height="800" fill="url(#wv-ocean-depth)" />
              <rect width="1440" height="800" fill="url(#wv-emerald-rays)" />
              <path
                d="M0 105 Q 360 92 720 105 T 1440 102"
                fill="none"
                stroke="#34d399"
                strokeOpacity="0.18"
                strokeWidth="2"
              />
              <path
                d="M915 415 C 975 385, 1085 382, 1175 404 C 1228 417, 1272 426, 1320 408 C 1336 402, 1352 414, 1344 426 C 1332 442, 1356 446, 1368 456 C 1340 462, 1308 454, 1276 448 C 1192 468, 1068 474, 968 454 C 920 445, 895 426, 915 415 Z"
                fill="#020b16"
                fillOpacity="0.72"
              />
            </svg>

            {!heroImageFailed && (
              <img
                src={oceanHeroImage}
                alt="Deep ocean waters with a whale silhouette gliding quietly below the waterline"
                referrerPolicy="no-referrer"
                onError={() => setHeroImageFailed(true)}
                className="w-full h-full object-cover object-[74%_42%] sm:object-[64%_center] lg:object-center opacity-95 wv-ocean-drift"
              />
            )}

            {/* Gentle underwater light shimmer */}
            <div
              className="wv-water-shimmer absolute -inset-x-12 top-0 h-2/3"
              style={{
                background:
                  'radial-gradient(ellipse 55% 45% at 68% 18%, rgba(16, 185, 129, 0.14), transparent 70%)',
              }}
            />

            {/* Quiet-zone scrim so headline & primary action stay clean and effortless to read */}
            <div className="absolute inset-0 bg-gradient-to-r from-[#020812]/92 via-[#030b17]/68 to-transparent sm:via-[#030b17]/52" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#030a14] via-transparent to-[#020812]/45" />
          </div>

          {/* Hero Foreground Copy */}
          <div className="relative z-10 max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-20 sm:py-28">
            <div className="max-w-xl">
              <p className="text-xs font-mono uppercase tracking-[0.2em] text-emerald-400 mb-4">
                WhalesVault
              </p>
              <h1
                className="text-[clamp(2.35rem,5vw,3.9rem)] font-bold tracking-tight text-white leading-[1.08]"
                style={{ textWrap: 'balance' }}
              >
                A clearer view of your money.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-slate-300 leading-relaxed max-w-md">
                Manage your naira accounts and digital wallet in one place.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={onGetStarted}
                  className="inline-flex items-center gap-2.5 px-6 py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-neutral-950 font-semibold text-sm sm:text-base transition-all shadow-lg shadow-emerald-950/50 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#030a14]"
                >
                  <span>Get started</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Compact Capabilities + Product Preview Section */}
        <section
          aria-labelledby="product-overview-heading"
          className="relative bg-gradient-to-b from-[#030a14] to-[#050f1d] border-t border-white/10"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              {/* Left Column: Concrete capabilities + closing CTA */}
              <div className="lg:col-span-5">
                <p className="text-xs font-mono uppercase tracking-[0.18em] text-emerald-400 mb-3">
                  Inside your vault
                </p>
                <h2
                  id="product-overview-heading"
                  className="text-2xl sm:text-3xl font-bold tracking-tight text-white leading-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Naira accounts, transfers, and a USD wallet together.
                </h2>

                <dl className="mt-8 divide-y divide-white/10 border-y border-white/10">
                  <div className="py-4">
                    <dt className="text-sm font-semibold text-white">
                      Current and Savings accounts
                    </dt>
                    <dd className="mt-1 text-sm text-slate-400 leading-relaxed">
                      Keep everyday naira spending separate from savings, with each balance visible at a glance.
                    </dd>
                  </div>
                  <div className="py-4">
                    <dt className="text-sm font-semibold text-white">
                      Account-to-account and customer transfers
                    </dt>
                    <dd className="mt-1 text-sm text-slate-400 leading-relaxed">
                      Move money between your own naira accounts or send directly to recipients when needed.
                    </dd>
                  </div>
                  <div className="py-4">
                    <dt className="text-sm font-semibold text-white">
                      Integrated USD wallet
                    </dt>
                    <dd className="mt-1 text-sm text-slate-400 leading-relaxed">
                      Hold and transfer USDC in a dedicated digital wallet alongside your naira balances.
                    </dd>
                  </div>
                </dl>

                <div className="mt-8">
                  <button
                    type="button"
                    onClick={onGetStarted}
                    className="inline-flex items-center gap-2.5 px-6 py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-neutral-950 font-semibold text-sm sm:text-base transition-all shadow-lg shadow-emerald-950/40 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#050f1d]"
                  >
                    <span>Get started</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Right Column: Original WhalesVault Dashboard Preview */}
              <div className="lg:col-span-7">
                <div
                  aria-label="WhalesVault dashboard preview with demo figures"
                  className="rounded-2xl border border-slate-800/90 bg-neutral-950/95 shadow-2xl overflow-hidden"
                >
                  {/* Preview Top Bar */}
                  <div className="px-5 py-3.5 border-b border-neutral-800/90 bg-[#061221] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="h-5 w-5 rounded border border-emerald-500/30 bg-neutral-900 text-emerald-400 font-mono text-[10px] font-bold flex items-center justify-center">
                        WV
                      </span>
                      <span className="text-xs font-semibold text-neutral-100">
                        WhalesVault Dashboard
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400">
                      Demo preview figures
                    </span>
                  </div>

                  <div className="p-5 sm:p-6 space-y-5 bg-gradient-to-b from-[#071220] to-neutral-950">
                    {/* Summary Balance Panel modeled on DashboardView */}
                    <div className="rounded-xl border border-neutral-800 bg-gradient-to-b from-neutral-900/90 to-neutral-950 p-5">
                      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                        <div>
                          <div className="text-[11px] font-mono uppercase tracking-wider text-neutral-400">
                            Total NGN Balance
                          </div>
                          <div className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-neutral-100 tabular-nums">
                            ₦7,250,000.00
                          </div>
                          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-400">
                            <span>
                              Current:{' '}
                              <span className="font-mono text-neutral-200 tabular-nums font-semibold">
                                ₦2,450,000.00
                              </span>
                            </span>
                            <span className="text-neutral-700" aria-hidden="true">·</span>
                            <span>
                              Savings:{' '}
                              <span className="font-mono text-emerald-400 tabular-nums font-semibold">
                                ₦4,800,000.00
                              </span>
                            </span>
                            <span className="text-neutral-700" aria-hidden="true">·</span>
                            <span>
                              USD Wallet:{' '}
                              <span className="font-mono text-neutral-200 tabular-nums font-semibold">
                                1,250.00 USDC
                              </span>
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-semibold">
                            <Send className="w-3 h-3" aria-hidden="true" />
                            <span>Transfer</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 3 Core Account Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="p-3.5 rounded-xl border border-neutral-800 bg-neutral-900/60 flex flex-col justify-between">
                        <div className="flex items-center justify-between text-xs text-neutral-400">
                          <span className="font-medium text-neutral-200">Current Account</span>
                          <span className="text-[10px] font-mono text-neutral-400">NGN</span>
                        </div>
                        <div className="mt-2.5 text-lg font-bold text-neutral-100 tabular-nums">
                          ₦2,450,000.00
                        </div>
                        <div className="mt-3 pt-2.5 border-t border-neutral-800/80 text-[11px] font-mono text-neutral-500">
                          •• 4821
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl border border-emerald-500/25 bg-neutral-900/60 flex flex-col justify-between">
                        <div className="flex items-center justify-between text-xs text-neutral-400">
                          <span className="font-medium text-neutral-200">Savings Account</span>
                          <span className="text-[10px] font-mono text-emerald-400">NGN</span>
                        </div>
                        <div className="mt-2.5 text-lg font-bold text-neutral-100 tabular-nums">
                          ₦4,800,000.00
                        </div>
                        <div className="mt-3 pt-2.5 border-t border-neutral-800/80 text-[11px] font-mono text-neutral-500">
                          •• 9104
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl border border-neutral-800 bg-neutral-900/60 flex flex-col justify-between">
                        <div className="flex items-center justify-between text-xs text-neutral-400">
                          <span className="font-medium text-neutral-200">USD Wallet</span>
                          <span className="text-[10px] font-mono text-sky-400">USDC</span>
                        </div>
                        <div className="mt-2.5 text-lg font-bold text-neutral-100 tabular-nums">
                          1,250.00 USDC
                        </div>
                        <div className="mt-3 pt-2.5 border-t border-neutral-800/80 text-[11px] font-mono text-neutral-500">
                          0x74a2...9f1c
                        </div>
                      </div>
                    </div>

                    {/* Sample Ledger Rows */}
                    <div className="rounded-xl border border-neutral-800 bg-neutral-900/40 divide-y divide-neutral-800/80">
                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-lg border border-indigo-500/20 bg-indigo-500/10 flex items-center justify-center shrink-0">
                            <ArrowLeftRight className="w-3.5 h-3.5 text-indigo-400" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-neutral-200 truncate">
                              Transfer to Savings Account
                            </div>
                            <div className="text-[11px] text-neutral-500">
                              Internal transfer · Demo
                            </div>
                          </div>
                        </div>
                        <div className="text-xs font-mono font-semibold text-neutral-200 tabular-nums shrink-0">
                          ₦250,000.00
                        </div>
                      </div>

                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-lg border border-emerald-500/20 bg-emerald-500/10 flex items-center justify-center shrink-0">
                            <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-neutral-200 truncate">
                              USD Wallet Deposit
                            </div>
                            <div className="text-[11px] text-neutral-500">
                              Digital wallet · Demo
                            </div>
                          </div>
                        </div>
                        <div className="text-xs font-mono font-semibold text-emerald-400 tabular-nums shrink-0">
                          +400.00 USDC
                        </div>
                      </div>

                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-lg border border-emerald-500/20 bg-emerald-500/10 flex items-center justify-center shrink-0">
                            <Sparkles className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-neutral-200 truncate">
                              Current Account Funding
                            </div>
                            <div className="text-[11px] text-neutral-500">
                              Naira deposit · Demo
                            </div>
                          </div>
                        </div>
                        <div className="text-xs font-mono font-semibold text-emerald-400 tabular-nums shrink-0">
                          +₦1,200,000.00
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-white/10 bg-[#030a14]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>© {new Date().getFullYear()} WhalesVault</span>
          <div className="flex items-center gap-5">
            <a
              href="/login"
              onClick={handleSignInClick}
              className="hover:text-slate-300 transition-colors"
            >
              Sign in
            </a>
            <button
              type="button"
              onClick={onGetStarted}
              className="hover:text-slate-300 transition-colors cursor-pointer"
            >
              Get started
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
