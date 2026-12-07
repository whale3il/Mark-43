import { apiRequest } from './apiClient';
import { CallApi, CallApiResult, CallManager } from './callService';

const err = (e: unknown, fallback: string) =>
  typeof e === 'string' ? e : (e as { message?: string })?.message || fallback;

async function call<T>(endpoint: string, body?: unknown): Promise<CallApiResult<T>> {
  const res = await apiRequest<T>(endpoint, { method: 'POST', body: body ?? {} });
  return res.success ? { ok: true, data: res.data as T } : { ok: false, error: err(res.error, 'Request failed.') };
}

/** Customer-portal call API (cookie session, X-WhalesVault-Portal: customer). */
export const customerCallApi: CallApi = {
  start: (conversationId, type) => call(`/support/conversations/${encodeURIComponent(conversationId)}/calls`, { type }),
  accept: (callId) => call(`/support/calls/${encodeURIComponent(callId)}/accept`),
  reject: (callId) => call(`/support/calls/${encodeURIComponent(callId)}/reject`),
  end: (callId) => call(`/support/calls/${encodeURIComponent(callId)}/end`),
  signal: (callId, type, payload) => call(`/support/calls/${encodeURIComponent(callId)}/signal`, { type, payload }),
};

/** Resolved by the app so incoming calls can show the specialist's name. */
let peerNameResolver: (conversationId: string) => string = () => 'Your specialist';
export const setCustomerPeerNameResolver = (fn: (conversationId: string) => string) => {
  peerNameResolver = fn;
};

export const customerCallManager = new CallManager(customerCallApi, (id) => peerNameResolver(id));
