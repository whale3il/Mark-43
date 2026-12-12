import { staffApiRequest } from './staffApiClient';
import { CallApi, CallApiResult, CallManager } from '@/src/services/callService';

const err = (e: unknown, fallback: string) =>
  typeof e === 'string' ? e : (e as { message?: string })?.message || fallback;

// Shared /support routes live outside /api/staff: a failure there must never sign the agent out.
async function call<T>(endpoint: string, body?: unknown): Promise<CallApiResult<T>> {
  const res = await staffApiRequest<T>(endpoint, {
    method: 'POST',
    body: JSON.stringify(body ?? {}),
    skipUnauthorizedEvent: true,
  });
  return res.success ? { ok: true, data: res.data as T } : { ok: false, error: err(res.error, 'Request failed.') };
}

export const staffCallApi: CallApi = {
  start: (conversationId, type) => call(`/support/conversations/${encodeURIComponent(conversationId)}/calls`, { type }),
  accept: (callId) => call(`/support/calls/${encodeURIComponent(callId)}/accept`),
  reject: (callId) => call(`/support/calls/${encodeURIComponent(callId)}/reject`),
  end: (callId) => call(`/support/calls/${encodeURIComponent(callId)}/end`),
  signal: (callId, type, payload) => call(`/support/calls/${encodeURIComponent(callId)}/signal`, { type, payload }),
};

let peerNameResolver: (conversationId: string) => string = () => 'Client';
export const setStaffPeerNameResolver = (fn: (conversationId: string) => string) => {
  peerNameResolver = fn;
};

export const staffCallManager = new CallManager(staffCallApi, (id) => peerNameResolver(id));
