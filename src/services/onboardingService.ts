import { AuthUser } from '../types/auth';
import {
  BackendOnboardingState,
  OnboardingDraft,
  OnboardingProfileUpdate,
  WelcomeStep,
} from '../types/onboarding';
import { apiRequest } from './apiClient';

const DRAFT_STORAGE_PREFIX = 'whalesVault:onboarding-draft:';

/** Shape of GET/PATCH /api/welcome and POST /api/welcome/complete (backend: welcome.service.ts). */
export interface WelcomeApiState {
  status: 'PENDING' | 'COMPLETE';
  required: boolean;
  username: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string;
  avatarUrl: string | null;
  heardAbout: string | null;
  intendedUse: string | null;
  skippedSteps: string[];
  steps: { name: { done: boolean } };
  canComplete: boolean;
}

export interface PinReminderApiState {
  hasTransactionPin: boolean;
  reminderShown: boolean;
  eligible: boolean;
  shouldShow: boolean;
}

function toBackendOnboardingState(w: WelcomeApiState): BackendOnboardingState {
  const completed = w.status === 'COMPLETE';
  return {
    completed,
    isNewCustomer: !completed,
    // The server persists answers, not the wizard position: resume at the first unanswered screen.
    currentStep: completed ? 'COMPLETED' : w.steps?.name?.done ? 'DISCOVERY' : 'WELCOME',
    firstName: w.firstName ?? undefined,
    lastName: w.lastName ?? undefined,
    avatarUrl: w.avatarUrl,
    heardAbout: w.heardAbout,
    intendedUse: w.intendedUse,
    pinReminderDismissed: false,
    pinReminderShownAt: null,
    pendingBackendIntegration: false,
  };
}

function extractMessage(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error;
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = (error as { message?: string }).message;
    if (typeof msg === 'string' && msg.trim()) return msg;
  }
  return fallback;
}

export function deriveAssignedUsername(user: AuthUser): string {
  const explicit = String(user.username || '').trim();
  if (explicit) return explicit.replace(/^@+/, '');
  const emailPrefix = String(user.email || '').split('@')[0]?.trim();
  return emailPrefix || 'whalesvault_client';
}

export function getCustomerInitials(
  firstName?: string | null,
  lastName?: string | null,
  fallbackLabel?: string | null
): string {
  const first = String(firstName || '').trim();
  const last = String(lastName || '').trim();
  if (first && last) {
    return `${first[0]}${last[0]}`.toUpperCase();
  }
  if (first) {
    return first.slice(0, 2).toUpperCase();
  }
  const clean = String(fallbackLabel || '').replace(/^@+/, '').trim();
  if (clean) {
    return clean.slice(0, 2).toUpperCase();
  }
  return 'WV';
}

export function readOnboardingDraft(userId: string): OnboardingDraft | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const raw = window.sessionStorage.getItem(`${DRAFT_STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    return JSON.parse(raw) as OnboardingDraft;
  } catch {
    return null;
  }
}

export function writeOnboardingDraft(userId: string, draft: OnboardingDraft): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.sessionStorage.setItem(`${DRAFT_STORAGE_PREFIX}${userId}`, JSON.stringify(draft));
  } catch {
    // Ignore storage quota / disabled storage.
  }
}

export function clearOnboardingDraft(userId: string): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.sessionStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${userId}`);
  } catch {
    // Ignore storage errors.
  }
}

export class OnboardingService {
  /**
   * GET /api/welcome - durable, authenticated welcome state.
   * New email/Google customers come back PENDING; existing customers come back COMPLETE and go straight
   * to account readiness. A failed request is reported as a failure (never guessed as "completed").
   */
  static async getOnboardingState(
    _user: AuthUser,
    _entryOrigin: 'signup' | 'login' | 'google' | 'session_restore' = 'session_restore'
  ): Promise<{
    success: boolean;
    data: BackendOnboardingState;
    welcome?: WelcomeApiState;
    error?: string;
  }> {
    const res = await apiRequest<WelcomeApiState>('/welcome');
    if (res.success && res.data) {
      return { success: true, data: toBackendOnboardingState(res.data), welcome: res.data };
    }
    return {
      success: false,
      error: extractMessage(res.error, 'Unable to check your welcome status.'),
      data: {
        completed: false,
        isNewCustomer: false,
        currentStep: 'WELCOME',
        pinReminderDismissed: false,
        pinReminderShownAt: null,
        pendingBackendIntegration: false,
      },
    };
  }

  /**
   * PATCH /api/welcome (idempotent partial save) and, when payload.completed is true,
   * POST /api/welcome/complete. A null heardAbout/intendedUse means "skipped".
   * Photos are not sent here: use uploadAvatar / removeAvatar (POST/DELETE /api/profile/avatar).
   */
  static async saveOnboardingProgress(
    payload: OnboardingProfileUpdate
  ): Promise<{
    success: boolean;
    pendingBackendIntegration: boolean;
    user?: Partial<AuthUser>;
    error?: string;
  }> {
    const body: Record<string, unknown> = {};
    const skip: string[] = [];

    if (payload.firstName !== undefined) body.firstName = payload.firstName;
    if (payload.lastName !== undefined) body.lastName = payload.lastName;

    if (payload.heardAbout === null) skip.push('heardAbout');
    else if (payload.heardAbout !== undefined) body.heardAbout = payload.heardAbout;

    if (payload.intendedUse === null) skip.push('intendedUse');
    else if (payload.intendedUse !== undefined) body.intendedUse = payload.intendedUse;

    if (payload.skipPhoto) skip.push('photo');
    if (skip.length) body.skip = skip;

    let latest: WelcomeApiState | undefined;
    if (Object.keys(body).length > 0) {
      const res = await apiRequest<WelcomeApiState>('/welcome', { method: 'PATCH', body });
      if (!res.success) {
        return { success: false, pendingBackendIntegration: false, error: extractMessage(res.error, 'Unable to save onboarding details.') };
      }
      latest = res.data;
    }

    if (payload.completed) {
      const done = await apiRequest<WelcomeApiState>('/welcome/complete', {
        method: 'POST',
        body: {},
      });
      if (!done.success) {
        return { success: false, pendingBackendIntegration: false, error: extractMessage(done.error, 'Unable to complete onboarding.') };
      }
      latest = done.data;
    }

    return {
      success: true,
      pendingBackendIntegration: false,
      user: latest
        ? { firstName: latest.firstName ?? '', lastName: latest.lastName ?? '', username: latest.username, name: latest.displayName }
        : undefined,
    };
  }

  /** POST /api/profile/avatar (multipart field "file"). Returns the signed URL of the saved photo. */
  static async uploadAvatar(file: Blob): Promise<{ success: boolean; avatarUrl?: string | null; error?: string }> {
    const form = new FormData();
    form.append('file', file, 'avatar');
    const res = await apiRequest<{ avatarUrl: string | null }>('/profile/avatar', { method: 'POST', body: form });
    if (res.success) return { success: true, avatarUrl: res.data?.avatarUrl ?? null };
    return { success: false, error: extractMessage(res.error, 'Unable to save your photo.') };
  }

  /** DELETE /api/profile/avatar */
  static async removeAvatar(): Promise<{ success: boolean; error?: string }> {
    const res = await apiRequest<unknown>('/profile/avatar', { method: 'DELETE' });
    return res.success ? { success: true } : { success: false, error: extractMessage(res.error, 'Unable to remove your photo.') };
  }

  /**
   * POST /api/security/transaction-pin/reminder/claim - atomically records that the one-time PIN reminder
   * is being shown. Only the first call per customer (any device/tab) returns show:true.
   */
  static async claimPinReminder(): Promise<{ success: boolean; show: boolean; error?: string }> {
    const res = await apiRequest<{ show: boolean }>('/security/transaction-pin/reminder/claim', {
      method: 'POST',
      body: {},
    });
    if (res.success) return { success: true, show: Boolean(res.data?.show) };
    return { success: false, show: false, error: extractMessage(res.error, 'Unable to check the PIN reminder.') };
  }
}
