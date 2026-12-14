/**
 * Decide what a GET /api/auth/me answer means BEFORE routing anywhere:
 *   signed_in   -> keep the URL, load that page's data from the backend
 *   signed_out  -> the session is confirmed missing/expired (HTTP 401): show sign-in, keep the destination
 *   retry       -> anything else (network error, 5xx, timeout): do NOT sign the customer out; offer Retry
 */
export type SessionVerdict = 'signed_in' | 'signed_out' | 'retry';

export function classifySessionResponse(res: { success?: boolean; data?: unknown; error?: unknown } | null | undefined): SessionVerdict {
  if (res?.success && res.data) return 'signed_in';
  const error = res?.error;
  const status = error && typeof error === 'object' ? (error as { status?: number }).status : undefined;
  return status === 401 ? 'signed_out' : 'retry';
}
