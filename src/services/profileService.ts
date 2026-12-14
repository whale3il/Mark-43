import { AuthUser } from '../types/auth';
import { apiRequest } from './apiClient';

/** GET/PATCH /api/profile response (backend: profile.service.ts CustomerProfileDto). */
export interface CustomerProfile {
  id: string;
  email: string;
  username: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string;
  avatarUrl: string | null;
  welcomeStatus: string;
}

export interface UsernameCheck {
  available: boolean;
  username: string;
  code: string | null;
  message: string | null;
}

/** Fields of the shared currentUser that the saved profile owns. Applied after every successful save. */
export function profileToUserUpdates(profile: CustomerProfile): Partial<AuthUser> {
  return {
    firstName: profile.firstName ?? '',
    lastName: profile.lastName ?? '',
    name: profile.displayName,
    username: profile.username,
    avatarUrl: profile.avatarUrl ?? '',
  };
}

function message(error: unknown, fallback: string): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message?: string }).message || fallback);
  return fallback;
}

// Not a discriminated union on purpose: the project compiles without strictNullChecks, where narrowing on `success` fails.
export interface Result<T> {
  success: boolean;
  data?: T;
  error?: string;
  code?: string;
}

async function call<T>(path: string, init?: Parameters<typeof apiRequest>[1], fallback = 'Request failed.'): Promise<Result<T>> {
  const res = await apiRequest<T>(path, init);
  if (res.success && res.data !== undefined) return { success: true, data: res.data as T };
  const code = res.error && typeof res.error === 'object' ? (res.error as { code?: string }).code : undefined;
  return { success: false, error: message(res.error, fallback), code };
}

export class ProfileService {
  /** GET /api/profile */
  static get() {
    return call<CustomerProfile>('/profile', undefined, 'Unable to load your profile.');
  }

  /** PATCH /api/profile - the server validates names/username and enforces username uniqueness. */
  static update(patch: { firstName?: string; lastName?: string; username?: string }) {
    return call<CustomerProfile>('/profile', { method: 'PATCH', body: patch }, 'Unable to save your profile.');
  }

  /** GET /api/profile/username-available?username= */
  static checkUsername(username: string) {
    return call<UsernameCheck>(`/profile/username-available?username=${encodeURIComponent(username)}`, undefined, 'Unable to check the username.');
  }

  /** POST /api/profile/avatar (multipart field "file"; JPEG/PNG/WebP up to 5 MB). Returns the saved profile. */
  static uploadAvatar(file: Blob) {
    const form = new FormData();
    form.append('file', file, 'avatar');
    return call<CustomerProfile>('/profile/avatar', { method: 'POST', body: form }, 'Unable to save your photo.');
  }

  /** DELETE /api/profile/avatar */
  static removeAvatar() {
    return call<CustomerProfile>('/profile/avatar', { method: 'DELETE' }, 'Unable to remove your photo.');
  }
}
