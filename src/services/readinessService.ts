import { apiRequest } from './apiClient';

/** GET /api/readiness (backend: readinessRules.ts). Milestones are reconstructed from persisted auth, wallet and account state. */
export interface ReadinessState {
  percent: 25 | 50 | 75 | 100;
  complete: boolean;
  nextStep: 'privy' | 'wallet' | 'overview' | null;
  steps: Array<{ key: string; percent: number; label: string; status: 'done' | 'pending'; reason: string | null }>;
}

export class ReadinessService {
  /** A failed request returns null (unknown): callers must not treat "unknown" as "complete". */
  static async get(): Promise<ReadinessState | null> {
    const res = await apiRequest<ReadinessState>('/readiness');
    return res.success && res.data ? res.data : null;
  }
}
