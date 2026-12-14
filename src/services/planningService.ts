import { apiRequest } from './apiClient';

/** GET /api/planning/goals (backend: goals.service.ts goalDto). Money is an exact decimal string in naira. */
export interface Goal {
  id: string;
  title: string;
  category: string;
  color: string;
  currency: 'NGN';
  targetAmount: string;
  targetDate: string | null;
  savedAmount: string;
  pendingAmount: string;
  remainingAmount: string;
  percent: number;
  completed: boolean;
  createdAt: string;
  contributions: Array<{ id: string; amount: string; status: 'CONFIRMED' | 'PENDING'; source: 'TRACKED' | 'TRANSFER'; note: string | null; createdAt: string }>;
}

/** GET /api/planning/budgets: usage is month-to-date confirmed spend from the customer's transactions. */
export interface Budget {
  id: string;
  name: string;
  categoryKey: string;
  color: string;
  currency: 'NGN';
  limitAmount: string;
  spentAmount: string;
  remainingAmount: string;
  overByAmount: string;
  percent: number;
  status: 'ok' | 'warning' | 'over';
  periodStart: string;
  pendingNote: string | null;
}

export interface PlanningResult<T> {
  success: boolean;
  data?: T;
  error?: string;
  code?: string;
}

async function call<T>(path: string, init?: Parameters<typeof apiRequest>[1], fallback = 'Request failed.'): Promise<PlanningResult<T>> {
  const res = await apiRequest<T>(path, init);
  if (res.success) return { success: true, data: res.data as T };
  const err = res.error as { message?: string; code?: string } | string | undefined;
  return { success: false, error: typeof err === 'string' ? err : err?.message || fallback, code: typeof err === 'object' ? err?.code : undefined };
}

export function newClientId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `cid-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function formatNaira(decimal: string): string {
  const n = Number(decimal);
  return Number.isFinite(n) ? `₦${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
}

export class PlanningService {
  static listGoals() { return call<Goal[]>('/planning/goals', undefined, 'Unable to load your goals.'); }
  static createGoal(input: { title: string; targetAmount: string; targetDate?: string; category?: string }) {
    return call<Goal>('/planning/goals', { method: 'POST', body: input }, 'Unable to create the goal.');
  }
  static archiveGoal(id: string) { return call<null>(`/planning/goals/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Unable to remove the goal.'); }
  /** clientId makes a retry of the same contribution a no-op. transferRequestId links an own Current->Savings transfer. */
  static contribute(goalId: string, input: { amount: string; clientId: string; note?: string; transferRequestId?: string }) {
    return call<Goal>(`/planning/goals/${encodeURIComponent(goalId)}/contributions`, { method: 'POST', body: input }, 'Unable to save the contribution.');
  }
  static listBudgets() { return call<Budget[]>('/planning/budgets', undefined, 'Unable to load your budgets.'); }
  static createBudget(input: { name: string; limitAmount: string; categoryKey?: string }) {
    return call<Budget[]>('/planning/budgets', { method: 'POST', body: input }, 'Unable to create the budget.');
  }
  static archiveBudget(id: string) { return call<null>(`/planning/budgets/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Unable to remove the budget.'); }
}
