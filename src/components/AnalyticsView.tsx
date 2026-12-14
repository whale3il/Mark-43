import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Sparkles } from 'lucide-react';
import {
  AnalyticsCurrency,
  AnalyticsRange,
  AnalyticsService,
  CurrencyAnalytics,
  SpendingAnalytics,
  formatAnalyticsAmount,
} from '../services/analyticsService';

/**
 * Spending analytics from the customer's own confirmed transaction history (GET /api/banking/analytics).
 * NGN and USDC are always shown separately. Pending and failed operations never change the totals, and
 * transfers between the customer's own accounts are not spend.
 */
interface AnalyticsViewProps {
  /** Shareable filter from the URL (/analytics?range=90d). */
  range?: string | null;
  onRangeChange?: (range: AnalyticsRange) => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ range: urlRange, onRangeChange }) => {
  const [localRange, setLocalRange] = useState<AnalyticsRange>('30d');
  const range: AnalyticsRange = urlRange === '30d' || urlRange === '90d' || urlRange === 'ytd' ? urlRange : localRange;
  const setRange = (next: AnalyticsRange) => {
    setLocalRange(next);
    onRangeChange?.(next);
  };
  const [currency, setCurrency] = useState<AnalyticsCurrency>('NGN');
  const [data, setData] = useState<SpendingAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (r: AnalyticsRange) => {
    setLoading(true);
    setError(null);
    const res = await AnalyticsService.get(r);
    if (res.success && res.data) setData(res.data);
    else setError(res.error || 'Unable to load your spending analytics.');
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    AnalyticsService.get(range).then((res) => {
      if (!active) return;
      if (res.success && res.data) setData(res.data);
      else setError(res.error || 'Unable to load your spending analytics.');
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [range]);

  const view: CurrencyAnalytics | undefined = data?.currencies?.[currency];
  const spendCategories = (view?.categories ?? []).filter((c) => c.flow === 'spend');
  const incomeCategories = (view?.categories ?? []).filter((c) => c.flow === 'income');
  const maxBar = Math.max(1, ...(view?.series ?? []).map((s) => Math.max(Number(s.inflow), Number(s.outflow))));
  const colors = ['bg-rose-500', 'bg-amber-500', 'bg-sky-500', 'bg-purple-500', 'bg-emerald-500', 'bg-indigo-500'];

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-neutral-100 font-sans">Spending Analytics</h1>
          <p className="text-xs text-neutral-400 mt-0.5">
            Built from your confirmed transactions. Each currency is shown on its own.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Currency" className="flex items-center p-1 rounded-xl bg-neutral-900 border border-neutral-800 text-xs">
            {(['NGN', 'USDC'] as const).map((c) => (
              <button
                key={c}
                role="tab"
                aria-selected={currency === c}
                onClick={() => setCurrency(c)}
                className={`px-3 py-1.5 rounded-lg font-medium transition-colors font-mono ${
                  currency === c ? 'bg-neutral-800 text-neutral-100 shadow-sm' : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
          <div className="flex items-center p-1 rounded-xl bg-neutral-900 border border-neutral-800 text-xs">
            {(['30d', '90d', 'ytd'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                aria-pressed={range === r}
                className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
                  range === r ? 'bg-neutral-800 text-neutral-100 shadow-sm' : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                {r === '30d' ? 'Last 30 Days' : r === '90d' ? 'Last 90 Days' : 'Year to Date'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && !data && <p role="status" className="text-xs text-neutral-400">Loading your analytics…</p>}

      {error && (
        <div role="alert" className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => void load(range)} className="px-3 py-1.5 rounded-lg bg-emerald-500 text-neutral-950 font-semibold">
            Retry
          </button>
        </div>
      )}

      {view && !error && !view.hasActivity && (
        <div className="p-10 rounded-2xl border border-neutral-800 bg-neutral-900/50 text-center space-y-1">
          <p className="text-sm font-semibold text-neutral-200">No {currency} activity in this period</p>
          <p className="text-xs text-neutral-400">Spending and income will appear here once transactions are confirmed.</p>
        </div>
      )}

      {view && !error && view.hasActivity && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl border border-neutral-800 bg-neutral-900/50">
              <div className="flex items-center justify-between text-xs text-neutral-400 mb-2">
                <span>Spent</span>
                <ArrowDownRight className="w-4 h-4 text-neutral-400" />
              </div>
              <div className="text-2xl font-bold font-sans text-neutral-100 tabular-nums">
                {formatAnalyticsAmount(view.totals.outflow, currency)}
              </div>
              <div className="mt-2 text-[11px] text-neutral-400 font-mono">Confirmed payments to others</div>
            </div>

            <div className="p-5 rounded-2xl border border-neutral-800 bg-neutral-900/50">
              <div className="flex items-center justify-between text-xs text-neutral-400 mb-2">
                <span>Received</span>
                <ArrowUpRight className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-2xl font-bold font-sans text-emerald-400 tabular-nums">
                {formatAnalyticsAmount(view.totals.inflow, currency)}
              </div>
              <div className="mt-2 text-[11px] text-neutral-400 font-mono">Incoming transfers and credits</div>
            </div>

            <div className="p-5 rounded-2xl border border-neutral-800 bg-neutral-900/50">
              <div className="flex items-center justify-between text-xs text-neutral-400 mb-2">
                <span>Net</span>
                <Sparkles className="w-4 h-4 text-cyan-400" />
              </div>
              <div className="text-2xl font-bold font-sans text-neutral-100 tabular-nums">
                {formatAnalyticsAmount(view.totals.net, currency)}
              </div>
              <div className="mt-2 text-[11px] text-neutral-400 font-mono">
                {view.totals.internalTransferCount > 0
                  ? `${view.totals.internalTransferCount} own-account transfer${view.totals.internalTransferCount > 1 ? 's' : ''} not counted`
                  : 'Received minus spent'}
              </div>
            </div>
          </div>

          {view.pending.count > 0 && (
            <div role="note" className="p-3 rounded-xl bg-neutral-900/60 border border-neutral-800 text-xs text-neutral-300">
              {view.pending.count} transaction{view.pending.count > 1 ? 's are' : ' is'} pending or under review
              ({formatAnalyticsAmount(view.pending.outflow, currency)} out, {formatAnalyticsAmount(view.pending.inflow, currency)} in). They are not
              included in the totals until confirmed.
            </div>
          )}

          <div className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 space-y-3">
            <h2 className="text-sm font-semibold text-neutral-100">Activity over time</h2>
            <div className="flex items-end gap-1 h-32 overflow-x-auto" aria-label="Activity chart">
              {view.series.map((point) => (
                <div key={point.bucket} className="flex-1 min-w-[6px] flex items-end gap-px h-full" title={`${point.bucket}: in ${point.inflow}, out ${point.outflow}`}>
                  <div className="w-1/2 bg-emerald-500/80 rounded-t" style={{ height: `${(Number(point.inflow) / maxBar) * 100}%` }} />
                  <div className="w-1/2 bg-rose-500/80 rounded-t" style={{ height: `${(Number(point.outflow) / maxBar) * 100}%` }} />
                </div>
              ))}
            </div>
            <div className="flex items-center gap-4 text-[10px] text-neutral-400 font-mono">
              <span><span className="inline-block w-2 h-2 rounded-sm bg-emerald-500/80 mr-1" />Received</span>
              <span><span className="inline-block w-2 h-2 rounded-sm bg-rose-500/80 mr-1" />Spent</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-neutral-100">Spending by category</h2>
                <span className="text-xs font-mono text-neutral-400">Total: {formatAnalyticsAmount(view.totals.outflow, currency)}</span>
              </div>
              {spendCategories.length === 0 ? (
                <p className="text-xs text-neutral-400">No confirmed spending in this period.</p>
              ) : (
                <div className="space-y-4">
                  {spendCategories.map((cat, idx) => (
                    <div key={cat.key} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-neutral-200 font-medium">{cat.label}</span>
                        <div className="flex items-center gap-2 font-mono">
                          <span className="text-neutral-400">{formatAnalyticsAmount(cat.amount, currency)}</span>
                          <span className="text-neutral-500 text-[10px]">({cat.percent}%)</span>
                        </div>
                      </div>
                      <div className="w-full bg-neutral-950 h-2 rounded-full overflow-hidden border border-neutral-850">
                        <div style={{ width: `${cat.percent}%` }} className={`h-full ${colors[idx % colors.length]} rounded-full transition-all duration-500`} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {incomeCategories.length > 0 && (
                <div className="pt-3 border-t border-neutral-800 space-y-1 text-xs text-neutral-400">
                  {incomeCategories.map((cat) => (
                    <div key={cat.key} className="flex items-center justify-between">
                      <span>{cat.label}</span>
                      <span className="font-mono text-emerald-400">+{formatAnalyticsAmount(cat.amount, currency)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 space-y-4">
              <h2 className="text-sm font-semibold text-neutral-100">Top recipients</h2>
              {view.counterparties.length === 0 ? (
                <p className="text-xs text-neutral-400">No outgoing payments in this period.</p>
              ) : (
                <div className="space-y-3">
                  {view.counterparties.map((cp, idx) => (
                    <div key={cp.label} className="p-3 rounded-xl bg-neutral-950/70 border border-neutral-800/80 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-3">
                        <span className="text-[11px] font-mono font-bold text-neutral-500 w-4 text-center">0{idx + 1}</span>
                        <div>
                          <div className="font-semibold text-neutral-200">{cp.label}</div>
                          <div className="text-[10px] text-neutral-400">{cp.count} transaction{cp.count > 1 ? 's' : ''}</div>
                        </div>
                      </div>
                      <div className="text-right font-mono font-bold text-neutral-100 tabular-nums">{formatAnalyticsAmount(cp.amount, currency)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <details className="text-[11px] text-neutral-500">
            <summary className="cursor-pointer">How these numbers are counted</summary>
            <ul className="mt-2 list-disc pl-5 space-y-1">
              {data?.rules.map((rule) => <li key={rule}>{rule}</li>)}
            </ul>
          </details>
        </>
      )}
    </div>
  );
};
