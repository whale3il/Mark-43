import { AuthUser } from '../types/auth';
import {
  BackendOnboardingState,
  OnboardingDraft,
  OnboardingProfileUpdate,
  WelcomeStep,
} from '../types/onboarding';
import { apiRequest } from './apiClient';

const DRAFT_STORAGE_PREFIX = 'whalesVault:onboarding-draft:';

function normalizeWelcomeStep(raw: unknown): WelcomeStep | 'COMPLETED' {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'PROFILE') return 'PROFILE';
  if (upper === 'DISCOVERY') return 'DISCOVERY';
  if (upper === 'COMPLETED') return 'COMPLETED';
  return 'WELCOME';
}

function isUnimplementedEndpoint(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = (error as { status?: number }).status;
  return status === 404 || status === 501 || status === 405;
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
   * Resolves onboarding & PIN-reminder state from the authenticated backend.
   * Checks GET /api/onboarding first, falling back cleanly to onboarding metadata
   * carried on the GET /api/auth/me customer object if /api/onboarding is pending.
   */
  static async getOnboardingState(
    user: AuthUser,
    entryOrigin: 'signup' | 'login' | 'google' | 'session_restore' = 'session_restore'
  ): Promise<{
    success: boolean;
    data: BackendOnboardingState;
    error?: string;
  }> {
    const res = await apiRequest<any>('/onboarding');

    if (res.success && res.data) {
      const payload = res.data?.onboarding ?? res.data;
      const completed =
        typeof payload.completed === 'boolean'
          ? payload.completed
          : typeof payload.onboardingCompleted === 'boolean'
          ? payload.onboardingCompleted
          : payload.isNewCustomer === false;

      const isNewCustomer =
        typeof payload.isNewCustomer === 'boolean'
          ? payload.isNewCustomer
          : !completed;

      return {
        success: true,
        data: {
          completed,
          isNewCustomer,
          currentStep: completed ? 'COMPLETED' : normalizeWelcomeStep(payload.currentStep),
          firstName: payload.firstName ?? user.firstName,
          lastName: payload.lastName ?? user.lastName,
          avatarUrl: payload.avatarUrl ?? user.avatarUrl ?? null,
          heardAbout: payload.heardAbout ?? null,
          intendedUse: payload.intendedUse ?? null,
          pinReminderDismissed: Boolean(
            payload.pinReminderDismissed ??
              payload.pinReminderShownAt ??
              user.pinReminderDismissed ??
              user.pinReminderShownAt
          ),
          pinReminderShownAt: payload.pinReminderShownAt ?? user.pinReminderShownAt ?? null,
          pendingBackendIntegration: false,
        },
      };
    }

    // Inspect onboarding metadata already returned by GET /api/auth/me if /onboarding is not yet live
    const meOnboarding = user.onboarding;
    const hasMeFlags =
      typeof user.onboardingCompleted === 'boolean' ||
      typeof user.isNewCustomer === 'boolean' ||
      typeof meOnboarding?.completed === 'boolean' ||
      typeof meOnboarding?.isNewCustomer === 'boolean';

    const pendingEndpoint = isUnimplementedEndpoint(res.error);

    if (hasMeFlags) {
      const completed =
        typeof meOnboarding?.completed === 'boolean'
          ? meOnboarding.completed
          : typeof user.onboardingCompleted === 'boolean'
          ? user.onboardingCompleted
          : user.isNewCustomer === false;

      const isNewCustomer =
        typeof meOnboarding?.isNewCustomer === 'boolean'
          ? meOnboarding.isNewCustomer
          : typeof user.isNewCustomer === 'boolean'
          ? user.isNewCustomer
          : !completed;

      return {
        success: true,
        data: {
          completed,
          isNewCustomer,
          currentStep: completed ? 'COMPLETED' : normalizeWelcomeStep(meOnboarding?.currentStep),
          firstName: user.firstName,
          lastName: user.lastName,
          avatarUrl: user.avatarUrl || null,
          heardAbout: meOnboarding?.heardAbout ?? null,
          intendedUse: meOnboarding?.intendedUse ?? null,
          pinReminderDismissed: Boolean(
            meOnboarding?.pinReminderDismissed ??
              meOnboarding?.pinReminderShownAt ??
              user.pinReminderDismissed ??
              user.pinReminderShownAt
          ),
          pinReminderShownAt: meOnboarding?.pinReminderShownAt ?? user.pinReminderShownAt ?? null,
          pendingBackendIntegration: pendingEndpoint,
        },
      };
    }

    // If /onboarding returned 404/501 and /me did not carry explicit flags yet,
    // use safe inference while keeping pendingBackendIntegration visible.
    const draft = readOnboardingDraft(user.id);
    const hasProfileName = Boolean(String(user.firstName || '').trim() && String(user.lastName || '').trim());
    const inferredCompleted =
      entryOrigin === 'signup'
        ? false
        : hasProfileName && !draft;

    return {
      success: res.success || pendingEndpoint,
      error: pendingEndpoint ? undefined : extractMessage(res.error, 'Unable to check onboarding state.'),
      data: {
        completed: inferredCompleted,
        isNewCustomer: !inferredCompleted,
        currentStep: inferredCompleted ? 'COMPLETED' : draft?.step ?? 'WELCOME',
        firstName: draft?.firstName ?? user.firstName,
        lastName: draft?.lastName ?? user.lastName,
        avatarUrl: draft?.avatarUrl ?? (user.avatarUrl || null),
        heardAbout: draft?.heardAbout ?? null,
        intendedUse: draft?.intendedUse ?? null,
        pinReminderDismissed: Boolean(draft?.pinReminderDismissed),
        pinReminderShownAt: null,
        pendingBackendIntegration: pendingEndpoint || !res.success,
      },
    };
  }

  /**
   * Saves welcome onboarding step/profile changes to PATCH /api/onboarding.
   * Returns pendingBackendIntegration: true when the new endpoint returns 404/501.
   */
  static async saveOnboardingProgress(
    payload: OnboardingProfileUpdate
  ): Promise<{
    success: boolean;
    pendingBackendIntegration: boolean;
    user?: Partial<AuthUser>;
    error?: string;
  }> {
    const res = await apiRequest<any>('/onboarding', {
      method: 'PATCH',
      body: payload,
    });

    if (res.success) {
      return {
        success: true,
        pendingBackendIntegration: false,
        user: res.data?.user ?? res.data,
      };
    }

    if (isUnimplementedEndpoint(res.error)) {
      return {
        success: true,
        pendingBackendIntegration: true,
      };
    }

    return {
      success: false,
      pendingBackendIntegration: false,
      error: extractMessage(res.error, 'Unable to save onboarding details.'),
    };
  }

  /**
   * Persists that the one-time "Set your transaction PIN" reminder was shown/dismissed
   * on the authenticated customer record so it stays dismissed across refreshes and devices.
   */
  static async dismissPinReminder(): Promise<{
    success: boolean;
    pendingBackendIntegration: boolean;
    error?: string;
  }> {
    const res = await apiRequest<any>('/onboarding/pin-reminder/dismiss', {
      method: 'POST',
    });

    if (res.success) {
      return { success: true, pendingBackendIntegration: false };
    }

    if (isUnimplementedEndpoint(res.error)) {
      const fallbackPatch = await apiRequest<any>('/onboarding', {
        method: 'PATCH',
        body: { pinReminderDismissed: true },
      });

      if (fallbackPatch.success) {
        return { success: true, pendingBackendIntegration: false };
      }

      if (isUnimplementedEndpoint(fallbackPatch.error)) {
        return { success: true, pendingBackendIntegration: true };
      }

      return {
        success: false,
        pendingBackendIntegration: false,
        error: extractMessage(fallbackPatch.error, 'Unable to save reminder preference.'),
      };
    }

    return {
      success: false,
      pendingBackendIntegration: false,
      error: extractMessage(res.error, 'Unable to save reminder preference.'),
    };
  }
}
