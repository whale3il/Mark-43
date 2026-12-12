import { apiRequest } from './apiClient';
import { CallApi, CallApiResult, CallManager } from './callService';

const errMsg = (e: unknown, fallback: string) =>
  typeof e === 'string' ? e : (e as { message?: string })?.message || fallback;

async function callRequest<T>(endpoint: string, body?: unknown): Promise<CallApiResult<T>> {
  const res = await apiRequest<T>(endpoint, { method: 'POST', body: body ?? {} });
  if (res.success) return { ok: true, data: res.data as T };
  const status = typeof res.error === 'object' ? res.error?.status : undefined;
  if (status === 404 || status === 405 || status === 501) {
    return {
      ok: false,
      error: 'Audio and video calling for peer messages is not enabled on the server yet.',
    };
  }
  return { ok: false, error: errMsg(res.error, 'Call request failed.') };
}

/** Direct-messaging WebRTC signaling API (cookie session, X-WhalesVault-Portal: customer). */
export const messagesCallApi: CallApi = {
  start: (conversationId, type) =>
    callRequest(`/messages/conversations/${encodeURIComponent(conversationId)}/calls`, { type }),
  accept: (callId) => callRequest(`/messages/calls/${encodeURIComponent(callId)}/accept`),
  reject: (callId) => callRequest(`/messages/calls/${encodeURIComponent(callId)}/reject`),
  end: (callId) => callRequest(`/messages/calls/${encodeURIComponent(callId)}/end`),
  signal: (callId, type, payload) =>
    callRequest(`/messages/calls/${encodeURIComponent(callId)}/signal`, { type, payload }),
};

let peerNameResolver: (conversationId: string) => string = () => 'WhalesVault Member';

export const setMessagesCallPeerNameResolver = (fn: (conversationId: string) => string) => {
  peerNameResolver = fn;
};

export const messagesCallManager = new CallManager(messagesCallApi, (id) =>
  peerNameResolver(id)
);
