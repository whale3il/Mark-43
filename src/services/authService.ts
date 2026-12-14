import {
  AuthUser,
  UserRegistrationPayload,
  LoginPayload,
  ForgotPasswordPayload,
  VerifyEmailPayload,
  AuthApiResponse
} from '../types/auth';
import { apiRequest } from './apiClient';

function normalizeAuthError(error: any): AuthApiResponse['error'] {
  if (!error) return undefined;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error.message) {
    return {
      code: error.code || 'SERVER_ERROR',
      message: error.message,
      field: error.field,
    };
  }
  return 'An unexpected error occurred.';
}

/**
 * The backend returns the stored customer with the photo nested at profile.avatarUrl (a signed URL) and nullable
 * names (they are collected during welcome). The UI works with the flat AuthUser, so map it once, here, for every
 * auth response. This is what restores name, @username and photo after sign-out and sign-in.
 */
export function normalizeAuthUser(raw: any): AuthUser {
  const firstName = typeof raw.firstName === 'string' ? raw.firstName : '';
  const lastName = typeof raw.lastName === 'string' ? raw.lastName : '';
  const full = `${firstName} ${lastName}`.trim();
  return {
    ...raw,
    firstName,
    lastName,
    name: (typeof raw.displayName === 'string' && raw.displayName) || full || raw.name || raw.username || raw.email || '',
    avatarUrl: raw.profile?.avatarUrl ?? (typeof raw.avatarUrl === 'string' ? raw.avatarUrl : '') ?? '',
  } as AuthUser;
}

function unwrapAuthUser(payload: any): AuthUser | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  if (payload.user && typeof payload.user === 'object') return normalizeAuthUser(payload.user);
  if (payload.id || payload.email) return normalizeAuthUser(payload);
  return undefined;
}

export class AuthService {
  /**
   * Connection point: POST /api/auth/register
   */
  static async register(payload: UserRegistrationPayload): Promise<AuthApiResponse> {
    const res = await apiRequest<{ message?: string; user?: AuthUser; userId?: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: payload.email,
        password: payload.password,
      }),
    });

    if (res.success && res.data) {
      return {
        success: true,
        user: unwrapAuthUser(res.data),
        message: res.data.message || 'Verification code sent to your email.',
      };
    }

    return {
      success: false,
      error: normalizeAuthError(res.error),
    };
  }

  /**
   * Connection point: POST /api/auth/verify-email
   */
  static async verifyEmail(payload: VerifyEmailPayload): Promise<AuthApiResponse> {
    const rawToken = (payload as any).token ?? (payload as any).code;
    const bodyPayload = {
      email: payload.email,
      token: typeof rawToken === 'string' ? rawToken : String(rawToken ?? ''),
    };

    const res = await apiRequest<{ message?: string; user?: AuthUser }>(
      '/auth/verify-email',
      {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      }
    );

    if (res.success) {
      return {
        success: true,
        user: unwrapAuthUser(res.data),
        message: res.data?.message || res.message || 'Verification successful.',
      };
    }

    return {
      success: false,
      error: normalizeAuthError(res.error),
    };
  }

  /**
   * Connection point: POST /api/auth/resend-otp
   */
  static async resendVerificationCode(email: string): Promise<AuthApiResponse> {
    const res = await apiRequest<{ message?: string }>('/auth/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email, type: 'signup' }),
    });

    if (res.success) {
      return {
        success: true,
        message: res.data?.message || res.message || 'A new verification code has been sent.',
      };
    }

    return {
      success: false,
      error: normalizeAuthError(res.error),
    };
  }

  /**
   * Connection point: POST /api/auth/login
   */
  static async login(payload: LoginPayload): Promise<AuthApiResponse> {
    const res = await apiRequest<{
      message?: string;
      user?: AuthUser;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    const user = res.success ? unwrapAuthUser(res.data) : undefined;
    if (!res.success || !user) {
      return {
        success: false,
        error: normalizeAuthError(res.error) || 'Sign in did not return a user session.',
      };
    }

    return {
      success: true,
      user,
      message: res.data?.message || res.message || 'Login successful.',
    };
  }

  /**
   * Connection point: POST /api/auth/google
   */
  static async googleSignIn(accessToken: string) {
    const res = await apiRequest<any>('/auth/google', {
      method: 'POST',
      body: JSON.stringify({ accessToken }),
    });

    if (res.success && res.data) {
      return {
        success: true,
        data: unwrapAuthUser(res.data) || res.data,
        message: 'Google sign-in successful.',
      };
    }

    return {
      success: false,
      error:
        typeof res.error === 'string'
          ? res.error
          : (res.error as any)?.message || 'Google sign-in failed.',
    };
  }

  static async syncGoogleUser(accessToken: string, refreshToken: string) {
    return apiRequest<AuthUser>('/auth/google/sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ refreshToken }),
    });
  }

  /**
   * Connection point: POST /api/auth/forgot-password
   */
  static async forgotPassword(payload: ForgotPasswordPayload): Promise<AuthApiResponse> {
    const res = await apiRequest<{ message?: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    if (res.success) {
      return {
        success: true,
        message: res.data?.message || res.message || 'Password reset instructions dispatched.',
      };
    }

    return {
      success: false,
      error: normalizeAuthError(res.error),
    };
  }

  /**
   * Connection point: GET /api/auth/me (with credentials included)
   */
  static async restoreCustomerSession() {
    const res = await apiRequest<AuthUser | { user: AuthUser }>('/auth/me');
    if (res.success && res.data) {
      const user = unwrapAuthUser(res.data);
      if (user) {
        return {
          ...res,
          data: user,
        };
      }
    }
    return res as {
      success: boolean;
      data?: AuthUser;
      message?: string;
      error?: any;
    };
  }

  static async getCurrentUser(): Promise<AuthUser | null> {
    const res = await AuthService.restoreCustomerSession();
    if (res.success && res.data) {
      return res.data;
    }
    return null;
  }

  /**
   * Connection point: POST /api/auth/logout
   */
  static async logout(): Promise<void> {
    await apiRequest('/auth/logout', { method: 'POST' });
  }
}