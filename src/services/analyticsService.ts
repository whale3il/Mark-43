import { apiRequest } from './apiClient';

export type AnalyticsRange = '30d' | '90d' | 'ytd';
export type AnalyticsCurrency = 'NGN' | 'USDC';

/** GET /api/banking/analytics (backend: analyticsRules.ts AnalyticsResult). Amounts are exact decimal strings. */
export interface CurrencyAnalytics {
  currency: AnalyticsCurrency;
  hasActivity: boolean;
  totals: { outflow: string; inflow: string; net: string; internalTransferCount: number };
  pending: { count: number; outflow: string; inflow: string };
  categories: Array<{ key: string; label: string; flow: 'income' | 'spend'; amount: string; percent: number; count: number }>;
  counterparties: Array<{ label: string; amount: string; count: number }>;
  series: Array<{ bucket: string; inflow: string; outflow: string }>;
}

export interface SpendingAnalytics {
  range: AnalyticsRange;
  from: string;
  to: string;
  currencies: Record<AnalyticsCurrency, CurrencyAnalytics>;
  rules: string[];
}

/** Display only. Money stays a decimal string in state; this is never used for arithmetic that moves money. */
export function formatAnalyticsAmount(value: string, currency: AnalyticsCurrency): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const digits = currency === 'NGN' ? 2 : 2;
  const text = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: currency === 'USDC' ? 6 : 2 });
  const sign = n < 0 ? '-' : '';
  return currency === 'NGN' ? `${sign}₦${text}` : `${sign}${text} USDC`;
}

export class AnalyticsService {
  static async get(range: AnalyticsRange): Promise<{ success: boolean; data?: SpendingAnalytics; error?: string }> {
    const res = await apiRequest<SpendingAnalytics>(`/banking/analytics?range=${range}`);
    if (res.success && res.data) return { success: true, data: res.data };
    const err = res.error as { message?: string } | string | undefined;
    return { success: false, error: (typeof err === 'string' ? err : err?.message) || 'Unable to load your spending analytics.' };
  }
}
