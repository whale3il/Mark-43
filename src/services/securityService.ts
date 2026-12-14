import { apiRequest } from './apiClient';

/** GET /api/security/password/status (backend: passwordService.ts PasswordStatus). */
export interface PasswordStatus {
  hasPassword: boolean;
  canSetPassword: boolean;
  canChangePassword: boolean;
  providers: string[];
}

export interface SecurityResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  code?: string;
}

async function call<T>(path: string, body?: unknown, fallback = 'Request failed.'): Promise<SecurityResult<T>> {
  const res = await apiRequest<T>(path, body === undefined ? undefined : { method: 'POST', body });
  if (res.success) return { success: true, data: res.data as T };
  const err = res.error as { message?: string; code?: string } | string | undefined;
  return {
    success: false,
    error: typeof err === 'string' ? err : err?.message || fallback,
    code: typeof err === 'object' ? err?.code : undefined,
  };
}

/**
 * Passwords and PINs are sent straight to the backend over HTTPS and are never stored, logged or kept in any
 * browser storage by this module. Callers must clear their inputs as soon as the request resolves.
 */
export class SecurityService {
  static getPasswordStatus() {
    return apiRequest<PasswordStatus>('/security/password/status');
  }

  /** POST /api/security/password - only for customers who have no password (e.g. Google sign-up). */
  static setPassword(newPassword: string) {
    return call<PasswordStatus>('/security/password', { newPassword }, 'Unable to set your password.');
  }

  /** POST /api/security/password/change - the current password is verified server-side. */
  static changePassword(currentPassword: string, newPassword: string) {
    return call<PasswordStatus>('/security/password/change', { currentPassword, newPassword }, 'Unable to change your password.');
  }

  /** POST /api/security/transaction-pin/change - the current PIN is verified server-side. */
  static changePin(currentPin: string, newPin: string) {
    return call<{ hasTransactionPin: boolean }>('/security/transaction-pin/change', { currentPin, newPin }, 'Unable to change your PIN.');
  }
}

/** Pure helper: the Security tasks list. Completion comes from saved account state only. */
export interface SecurityTask {
  id: 'email' | 'name' | 'pin' | 'password';
  label: string;
  done: boolean;
  /** Where the customer completes it (a section id inside Security, or the profile panel). */
  action: 'pin' | 'password' | 'profile' | null;
  /** false while the state needed to decide is still loading or unavailable. */
  known: boolean;
}

export function buildSecurityTasks(input: {
  emailVerified?: boolean;
  firstName?: string;
  lastName?: string;
  pinStatus: 'loading' | 'set' | 'unset' | 'error';
  password: PasswordStatus | null;
}): SecurityTask[] {
  const hasName = Boolean(input.firstName?.trim() && input.lastName?.trim());
  const passwordKnown = input.password !== null;
  return [
    { id: 'email', label: 'Verify your email address', done: input.emailVerified === true, action: null, known: input.emailVerified !== undefined },
    { id: 'name', label: 'Add your name to your profile', done: hasName, action: 'profile', known: true },
    { id: 'pin', label: 'Create your transaction PIN', done: input.pinStatus === 'set', action: input.pinStatus === 'unset' ? 'pin' : null, known: input.pinStatus === 'set' || input.pinStatus === 'unset' },
    {
      id: 'password',
      label: input.password && !input.password.hasPassword ? 'Set a password for email sign-in' : 'Password protection',
      done: Boolean(input.password?.hasPassword),
      action: input.password && !input.password.hasPassword ? 'password' : null,
      known: passwordKnown,
    },
  ];
}
