import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Budget, Goal, PlanningService, formatNaira, newClientId } from '../services/planningService';

const CATEGORY_OPTIONS = [
  { key: 'all_spend', label: 'All spending' },
  { key: 'customer_transfer', label: 'Transfers to others' },
  { key: 'usdc_transfer', label: 'USDC transfers' },
  { key: 'other_outgoing', label: 'Other outgoing' },
];

/**
 * Goals and budgets saved per customer on the backend. Goal progress is computed from saved, confirmed
 * contributions; budget usage from this month's confirmed spending. Everything reloads from the backend
 * after each change, so it survives a refresh and a new session.
 */
export const SavingsBudgetsView: React.FC = () => {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [contributeTo, setContributeTo] = useState<Goal | null>(null);
  const [contributionAmount, setContributionAmount] = useState('20000');
  const [contributionClientId, setContributionClientId] = useState(newClientId());

  const [showGoalModal, setShowGoalModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newTarget, setNewTarget] = useState('500000');
  const [newTargetDate, setNewTargetDate] = useState('');

  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [budgetName, setBudgetName] = useState('');
  const [budgetLimit, setBudgetLimit] = useState('100000');
  const [budgetCategory, setBudgetCategory] = useState('all_spend');

  const reload = useCallback(async () => {
    const [g, b] = await Promise.all([PlanningService.listGoals(), PlanningService.listBudgets()]);
    if (g.success && b.success) {
      setGoals(g.data ?? []);
      setBudgets(b.data ?? []);
      setError(null);
    } else {
      setError(g.error || b.error || 'Unable to load your goals and budgets.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const submit = async (action: () => Promise<{ success: boolean; error?: string }>, done: string, close: () => void) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const res = await action();
    setBusy(false);
    if (!res.success) {
      setNotice(res.error || 'That did not work. Please try again.');
      return; // keep the form open; the same clientId is reused on retry so nothing is saved twice
    }
    close();
    setNotice(done);
    await reload();
  };

  const openContribution = (goal: Goal) => {
    setContributeTo(goal);
    setContributionAmount('20000');
    setContributionClientId(newClientId());
    setNotice(null);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-neutral-100 font-sans">Goals & Budgets</h1>
          <p className="text-xs text-neutral-400 mt-0.5">Saved to your account. Amounts are in naira (NGN).</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setShowBudgetModal(true); setNotice(null); }}
            className="px-3.5 py-2 rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-200 text-xs font-semibold hover:bg-neutral-800"
          >
            New budget
          </button>
          <button
            onClick={() => { setShowGoalModal(true); setNotice(null); }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500 text-neutral-950 font-semibold text-xs hover:bg-emerald-400 transition-colors shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New goal</span>
          </button>
        </div>
      </div>

      {notice && <div role="status" className="p-3 rounded-xl bg-neutral-900 border border-neutral-800 text-xs text-neutral-200">{notice}</div>}
      {loading && <p role="status" className="text-xs text-neutral-400">Loading your goals and budgets…</p>}
      {error && (
        <div role="alert" className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => void reload()} className="px-3 py-1.5 rounded-lg bg-emerald-500 text-neutral-950 font-semibold">Retry</button>
        </div>
      )}

      {!loading && !error && goals.length === 0 && (
        <div className="p-8 rounded-2xl border border-neutral-800 bg-neutral-900/50 text-center text-xs text-neutral-400">
          No goals yet. Create one to start tracking your savings.
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {goals.map((g) => (
          <div key={g.id} className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between text-xs text-neutral-400 mb-2">
                <span className="font-mono uppercase text-[10px] text-emerald-400">{g.category}</span>
                <span className="font-mono text-[10px]">
                  {g.targetDate ? `Target: ${new Date(g.targetDate).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` : 'No target date'}
                </span>
              </div>
              <h3 className="text-sm font-semibold text-neutral-100 leading-snug">{g.title}</h3>
              <div className="mt-4 flex items-baseline justify-between">
                <div className="text-2xl font-bold font-sans text-neutral-100 tabular-nums">{formatNaira(g.savedAmount)}</div>
                <div className="text-xs font-mono text-neutral-400">of {formatNaira(g.targetAmount)}</div>
              </div>
              <div className="mt-3 w-full bg-neutral-950 h-2.5 rounded-full overflow-hidden border border-neutral-850">
                <div style={{ width: `${g.percent}%` }} className="h-full bg-emerald-400 rounded-full transition-all duration-500" />
              </div>
              <div className="mt-2 flex justify-between text-[11px] font-mono text-neutral-500">
                <span>{Math.floor(g.percent)}% saved{g.completed ? ' · reached' : ''}</span>
                <span>{formatNaira(g.remainingAmount)} to go</span>
              </div>
              {Number(g.pendingAmount) > 0 && (
                <div className="mt-2 text-[11px] text-amber-400">{formatNaira(g.pendingAmount)} awaiting confirmation (not counted yet)</div>
              )}
            </div>
            <div className="mt-6 pt-4 border-t border-neutral-800/80 flex items-center justify-between">
              <button
                onClick={() => void submit(() => PlanningService.archiveGoal(g.id), 'Goal removed.', () => undefined)}
                className="p-1.5 text-neutral-500 hover:text-rose-400"
                title="Remove goal"
                aria-label={`Remove goal ${g.title}`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => openContribution(g)}
                className="px-3 py-1.5 rounded-lg bg-neutral-850 hover:bg-neutral-800 text-emerald-400 text-xs font-medium transition-colors border border-neutral-750 flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add contribution</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-neutral-100">Monthly budgets</h2>
            <p className="text-xs text-neutral-400 mt-0.5">Usage is this month’s confirmed spending from your transactions.</p>
          </div>
          <span className="text-xs font-mono text-neutral-400">{new Date().toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
        </div>
        {!loading && budgets.length === 0 && <p className="text-xs text-neutral-400">No budgets yet.</p>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {budgets.map((b) => {
            const pct = Math.min(100, Math.round(b.percent));
            return (
              <div key={b.id} className="p-4 rounded-xl bg-neutral-950/70 border border-neutral-800/80 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-neutral-200">{b.name}</span>
                  <span className="font-mono text-neutral-300">
                    {formatNaira(b.spentAmount)} / <span className="text-neutral-500">{formatNaira(b.limitAmount)}</span>
                  </span>
                </div>
                <div className="w-full bg-neutral-900 h-2 rounded-full overflow-hidden">
                  <div style={{ width: `${pct}%` }} className={`h-full rounded-full transition-all ${b.status === 'over' ? 'bg-rose-400' : b.status === 'warning' ? 'bg-amber-400' : 'bg-emerald-400'}`} />
                </div>
                <div className="flex justify-between text-[10px] font-mono">
                  <span className={b.status === 'ok' ? 'text-neutral-400' : b.status === 'over' ? 'text-rose-400' : 'text-amber-400'}>
                    {b.status === 'over' ? `${formatNaira(b.overByAmount)} over budget` : `${Math.round(b.percent)}% used`}
                  </span>
                  <span className="flex items-center gap-2 text-neutral-500">
                    {b.status !== 'over' && `${formatNaira(b.remainingAmount)} left`}
                    <button onClick={() => void submit(() => PlanningService.archiveBudget(b.id), 'Budget removed.', () => undefined)} aria-label={`Remove budget ${b.name}`} className="hover:text-rose-400">
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                </div>
                {b.pendingNote && <div className="text-[10px] text-neutral-500">{b.pendingNote}</div>}
              </div>
            );
          })}
        </div>
      </div>

      {contributeTo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
            <h3 className="text-sm font-semibold text-neutral-100">Add contribution</h3>
            <p className="text-xs text-neutral-400 mt-1">{contributeTo.title}. This records your savings progress; it does not move money. To move money into Savings, use Transfers.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit(
                  () => PlanningService.contribute(contributeTo.id, { amount: contributionAmount, clientId: contributionClientId }),
                  'Contribution saved.',
                  () => setContributeTo(null)
                );
              }}
              className="mt-4 space-y-4 text-xs"
            >
              <div>
                <label className="block text-neutral-300 mb-1">Amount (NGN)</label>
                <input type="text" inputMode="decimal" required value={contributionAmount} onChange={(e) => setContributionAmount(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 font-mono text-sm" />
              </div>
              {notice && <p role="alert" className="text-rose-400">{notice}</p>}
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setContributeTo(null)} className="px-4 py-2 rounded-lg text-neutral-400 hover:text-neutral-200">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-emerald-500 text-neutral-950 font-semibold hover:bg-emerald-400 disabled:opacity-50">{busy ? 'Saving…' : 'Save contribution'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showGoalModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
            <h3 className="text-sm font-semibold text-neutral-100">New goal</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit(
                  () => PlanningService.createGoal({ title: newTitle, targetAmount: newTarget, ...(newTargetDate ? { targetDate: newTargetDate } : {}) }),
                  'Goal created.',
                  () => { setShowGoalModal(false); setNewTitle(''); }
                );
              }}
              className="mt-4 space-y-3 text-xs"
            >
              <div>
                <label className="block text-neutral-300 mb-1">Goal name</label>
                <input type="text" required maxLength={60} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="e.g. Emergency fund" className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-200" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-neutral-300 mb-1">Target (NGN)</label>
                  <input type="text" inputMode="decimal" required value={newTarget} onChange={(e) => setNewTarget(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-200 font-mono" />
                </div>
                <div>
                  <label className="block text-neutral-300 mb-1">Target date (optional)</label>
                  <input type="date" value={newTargetDate} onChange={(e) => setNewTargetDate(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-200 font-mono" />
                </div>
              </div>
              {notice && <p role="alert" className="text-rose-400">{notice}</p>}
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setShowGoalModal(false)} className="px-4 py-2 rounded-lg text-neutral-400 hover:text-neutral-200">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-emerald-500 text-neutral-950 font-semibold hover:bg-emerald-400 disabled:opacity-50">{busy ? 'Saving…' : 'Create goal'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showBudgetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
            <h3 className="text-sm font-semibold text-neutral-100">New monthly budget</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit(
                  () => PlanningService.createBudget({ name: budgetName, limitAmount: budgetLimit, categoryKey: budgetCategory }),
                  'Budget created.',
                  () => { setShowBudgetModal(false); setBudgetName(''); }
                );
              }}
              className="mt-4 space-y-3 text-xs"
            >
              <div>
                <label className="block text-neutral-300 mb-1">Budget name</label>
                <input type="text" required maxLength={40} value={budgetName} onChange={(e) => setBudgetName(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-200" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-neutral-300 mb-1">Monthly limit (NGN)</label>
                  <input type="text" inputMode="decimal" required value={budgetLimit} onChange={(e) => setBudgetLimit(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-200 font-mono" />
                </div>
                <div>
                  <label className="block text-neutral-300 mb-1">Counts</label>
                  <select value={budgetCategory} onChange={(e) => setBudgetCategory(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-200">
                    {CATEGORY_OPTIONS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                </div>
              </div>
              {notice && <p role="alert" className="text-rose-400">{notice}</p>}
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setShowBudgetModal(false)} className="px-4 py-2 rounded-lg text-neutral-400 hover:text-neutral-200">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-emerald-500 text-neutral-950 font-semibold hover:bg-emerald-400 disabled:opacity-50">{busy ? 'Saving…' : 'Create budget'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
