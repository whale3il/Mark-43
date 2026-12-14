import { PaymentCard } from '../types/banking';
import { apiRequest } from './apiClient';

export type CardAction = 'freeze' | 'unfreeze' | 'controls' | 'limits' | 'reveal' | 'viewPin' | 'issue';

export interface CapabilityState {
  available: boolean;
  /** e.g. CARD_ISSUING_PROVIDER: what must exist before the action can be enabled. */
  dependency: string | null;
  reason: string | null;
}

export interface CardCapabilities {
  provider: string | null;
  actions: Record<CardAction, CapabilityState>;
}

export interface CardsPayload {
  cards: PaymentCard[];
  capabilities: CardCapabilities;
}

/** Safe card from GET /api/cards has no CVV, full number, PIN or billing data. Fill the UI-only fields with empties. */
export function toPaymentCard(raw: any): PaymentCard {
  return {
    id: String(raw.id),
    nameOnCard: raw.nameOnCard,
    cardType: raw.cardType === 'physical' ? 'physical' : 'virtual',
    tier: raw.tier,
    last4: raw.last4,
    fullNumberMasked: raw.fullNumberMasked,
    fullNumberRevealed: '',
    expiry: raw.expiry,
    cvv: '',
    billingZip: '',
    isFrozen: Boolean(raw.isFrozen),
    contactlessEnabled: Boolean(raw.contactlessEnabled),
    onlinePaymentsEnabled: Boolean(raw.onlinePaymentsEnabled),
    atmWithdrawalsEnabled: Boolean(raw.atmWithdrawalsEnabled),
    monthlyLimit: Number(raw.monthlyLimit) || 0,
    spentThisMonth: Number(raw.spentThisMonth) || 0,
    dailyAtmLimit: Number(raw.dailyAtmLimit) || 0,
    atmSpentToday: Number(raw.atmSpentToday) || 0,
    pin: '',
    linkedAccountId: raw.linkedAccountId ?? '',
  };
}

export class CardsService {
  /** GET /api/cards -> { cards, capabilities }. No mock fallback: a failure is reported as a failure. */
  static async list(): Promise<{ success: boolean; data?: CardsPayload; error?: string }> {
    const res = await apiRequest<{ cards: any[]; capabilities: CardCapabilities }>('/cards');
    if (!res.success || !res.data) {
      const err = res.error as { message?: string } | string | undefined;
      return { success: false, error: (typeof err === 'string' ? err : err?.message) || 'Unable to load your cards.' };
    }
    return { success: true, data: { cards: (res.data.cards ?? []).map(toPaymentCard), capabilities: res.data.capabilities } };
  }

  /**
   * POST /api/cards/:id/actions/:action. The UI changes only after a confirmed success response; today the
   * backend answers 501 CARD_ACTION_UNAVAILABLE (dependency CARD_ISSUING_PROVIDER) for every action.
   */
  static async act(cardId: string, action: Exclude<CardAction, 'issue'>) {
    return apiRequest<unknown>(`/cards/${encodeURIComponent(cardId)}/actions/${action}`, { method: 'POST', body: {} });
  }
}
