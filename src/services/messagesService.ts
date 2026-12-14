import { apiRequest } from './apiClient';
import { buildApiUrl } from './apiClient';
import {
  ConversationRealtime,
  RealtimeState,
  ReceiptPayload,
} from './ablyService';
import { formatClock, normalizeAttachment } from './supportNormalizers';
import { Transaction } from '../types/banking';
import {
  CreatePaymentIntentPayload,
  DirectAccountPurpose,
  DirectConversation,
  DirectMessage,
  DirectMessageSendState,
  DirectPaymentRecord,
  DirectUser,
  MessagesEndpointResult,
  PaymentIntentResult,
} from '../types/messages';

const SYNC_CHANNEL_NAME = 'whalesvault:messages-sync';
const SYNC_STORAGE_KEY = 'whalesvault:messages-sync-event';

export interface CrossTabSyncEvent {
  type: 'thread:read' | 'conversation:updated' | 'notifications:cleared';
  conversationId?: string;
  unreadCount?: number;
  userId?: string;
  ts: number;
}

function getErrorInfo(err: unknown, fallback: string): {
  message: string;
  status?: number;
  unavailable: boolean;
} {
  if (!err) return { message: fallback, unavailable: false };
  if (typeof err === 'string') return { message: err, unavailable: false };
  const obj = err as { message?: string; status?: number; code?: string };
  const status = typeof obj.status === 'number' ? obj.status : undefined;
  const unavailable = status === 404 || status === 405 || status === 501;
  return {
    message: obj.message || fallback,
    status,
    unavailable,
  };
}

function buildInitials(name: string, username?: string): string {
  const cleaned = name.trim();
  if (cleaned) {
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return cleaned.slice(0, 2).toUpperCase();
  }
  const handle = (username || 'WV').replace(/^@+/, '');
  return handle.slice(0, 2).toUpperCase() || 'WV';
}

export function normalizeDirectUser(raw: any): DirectUser {
  const username = String(
    raw?.username ?? raw?.handle ?? raw?.userName ?? ''
  ).replace(/^@+/, '');
  const firstName = raw?.firstName ? String(raw.firstName) : undefined;
  const lastName = raw?.lastName ? String(raw.lastName) : undefined;
  const full = [firstName, lastName].filter(Boolean).join(' ').trim();
  const displayName =
    String(raw?.displayName || raw?.name || full || (username ? `@${username}` : 'WhalesVault Member')).trim();

  const rawPresence = String(raw?.presence ?? raw?.status ?? '').toLowerCase();
  const presence: DirectUser['presence'] =
    raw?.isOnline === true || rawPresence === 'online'
      ? 'online'
      : rawPresence === 'away'
      ? 'away'
      : raw?.isOnline === false || rawPresence === 'offline'
      ? 'offline'
      : 'unknown';

  return {
    id: String(raw?.id ?? raw?.userId ?? ''),
    username,
    firstName,
    lastName,
    displayName,
    avatarUrl: raw?.avatarUrl ? String(raw.avatarUrl) : undefined,
    initials: buildInitials(full || displayName, username),
    presence,
    lastSeenAt: raw?.lastSeenAt ? String(raw.lastSeenAt) : undefined,
  };
}

function normalizePurpose(raw: unknown): DirectAccountPurpose {
  const val = String(raw || '').trim().toUpperCase();
  if (val === 'SAVINGS' || val === 'SAVINGS_ACCOUNT') return 'SAVINGS';
  if (val === 'USD_WALLET' || val === 'USD-WALLET' || val === 'USDC' || val === 'WALLET') {
    return 'USD_WALLET';
  }
  return 'CURRENT';
}

export function formatAccountPurposeLabel(purpose: DirectAccountPurpose): string {
  switch (purpose) {
    case 'CURRENT':
      return 'Current Account';
    case 'SAVINGS':
      return 'Savings Account';
    case 'USD_WALLET':
      return 'USD Wallet';
  }
}

export function paymentRecordToTransaction(
  payment: DirectPaymentRecord,
  isOwnMessage: boolean
): Transaction {
  if (payment.transaction) return payment.transaction;

  const isInflow =
    payment.direction === 'inflow' ||
    (payment.direction !== 'outflow' && !isOwnMessage);
  const numericAmount = Number(payment.amount) || 0;
  const signedAmount = isInflow ? Math.abs(numericAmount) : -Math.abs(numericAmount);
  const created = payment.confirmedAt || payment.createdAt || new Date().toISOString();
  const dt = new Date(created);
  const validDate = !Number.isNaN(dt.getTime());

  const date = validDate ? dt.toISOString().slice(0, 10) : created.slice(0, 10);
  const time = validDate
    ? dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';

  const peerLabel = payment.recipientName || (payment.recipientUsername ? `@${payment.recipientUsername}` : 'WhalesVault Member');
  const sourceLabel = formatAccountPurposeLabel(payment.sourceAccount);
  const destLabel = formatAccountPurposeLabel(payment.destinationAccount);

  return {
    id: payment.id || payment.reference,
    accountId: payment.sourceAccount.toLowerCase(),
    date,
    time,
    merchant: isInflow
      ? `Transfer from ${payment.senderUsername ? `@${payment.senderUsername}` : 'WhalesVault Member'}`
      : `Transfer to ${peerLabel}`,
    category: 'Transfers',
    amount: signedAmount,
    currency: payment.currency === 'USDC' ? 'USD' : 'NGN',
    status: 'settled',
    iconType: payment.currency === 'USDC' ? 'wallet' : 'transfer',
    paymentMethod:
      payment.currency === 'USDC'
        ? `Base Sepolia USDC (${sourceLabel} → ${destLabel})`
        : `WhalesVault P2P (${sourceLabel} → ${destLabel})`,
    referenceNumber: payment.transactionHash || payment.reference || payment.id,
    notes: `${sourceLabel} → ${destLabel}`,
    assetLabel: payment.currency,
    statusLabel: 'Confirmed',
  };
}

function normalizePaymentPayload(rawMessage: any, isOwn: boolean): DirectPaymentRecord | undefined {
  const rawPay =
    rawMessage?.payment ??
    rawMessage?.paymentIntent ??
    rawMessage?.metadata?.payment ??
    (rawMessage?.type === 'PAYMENT' || rawMessage?.messageType === 'PAYMENT'
      ? rawMessage?.metadata ?? rawMessage
      : null);

  if (!rawPay || typeof rawPay !== 'object') return undefined;

  const status = String(rawPay.status || rawMessage?.paymentStatus || '').trim().toUpperCase();
  // Payment cards in the thread are rendered ONLY when confirmed by backend.
  const isConfirmed =
    status === 'CONFIRMED' ||
    status === 'SETTLED' ||
    status === 'COMPLETED' ||
    status === 'SUCCESS';

  if (!isConfirmed) return undefined;

  const currency =
    String(rawPay.currency || rawPay.asset || 'NGN').toUpperCase() === 'USDC'
      ? 'USDC'
      : 'NGN';

  const record: DirectPaymentRecord = {
    id: String(rawPay.id ?? rawPay.intentId ?? rawMessage?.id ?? ''),
    reference: String(rawPay.reference ?? rawPay.referenceNumber ?? rawPay.requestId ?? rawMessage?.id ?? ''),
    transactionHash: rawPay.transactionHash || rawPay.txHash ? String(rawPay.transactionHash || rawPay.txHash) : undefined,
    amount: String(rawPay.amount ?? '0'),
    currency,
    sourceAccount: normalizePurpose(rawPay.sourceAccount ?? rawPay.sourcePurpose),
    destinationAccount: normalizePurpose(rawPay.destinationAccount ?? rawPay.destinationPurpose),
    senderId: rawPay.senderId ? String(rawPay.senderId) : rawMessage?.senderId ? String(rawMessage.senderId) : undefined,
    senderUsername: rawPay.senderUsername ? String(rawPay.senderUsername) : undefined,
    recipientId: rawPay.recipientId ? String(rawPay.recipientId) : undefined,
    recipientUsername: rawPay.recipientUsername ? String(rawPay.recipientUsername) : undefined,
    recipientName: rawPay.recipientName ? String(rawPay.recipientName) : undefined,
    status: 'CONFIRMED',
    createdAt: rawPay.createdAt ? String(rawPay.createdAt) : rawMessage?.createdAt ? String(rawMessage.createdAt) : undefined,
    confirmedAt: rawPay.confirmedAt ? String(rawPay.confirmedAt) : undefined,
    network: rawPay.network ? String(rawPay.network) : currency === 'USDC' ? 'Base Sepolia' : undefined,
    direction: rawPay.direction === 'inflow' || rawPay.direction === 'outflow' ? rawPay.direction : undefined,
  };

  record.transaction = paymentRecordToTransaction(record, isOwn);
  return record;
}

function deriveSendState(raw: any, myUserId: string): DirectMessageSendState {
  const receipts: any[] = Array.isArray(raw?.receipts) ? raw.receipts : [];
  const senderId = String(raw?.senderId ?? raw?.sender?.id ?? '');
  const others = receipts.filter((r) => r?.userId && String(r.userId) !== senderId);

  if (others.some((r) => Boolean(r.readAt)) || raw?.readAt) return 'read';
  if (others.some((r) => Boolean(r.deliveredAt || r.readAt)) || raw?.deliveredAt) return 'delivered';

  const explicit = String(raw?.status || '').toLowerCase();
  if (explicit === 'read') return 'read';
  if (explicit === 'delivered') return 'delivered';
  if (explicit === 'failed') return 'failed';
  if (senderId && myUserId && senderId !== myUserId) return 'delivered';
  return 'sent';
}

export function normalizeDirectMessage(
  raw: any,
  conversationId: string,
  myUserId: string
): DirectMessage {
  const senderId = String(raw?.senderId ?? raw?.sender?.id ?? '');
  const isSystem = String(raw?.type || raw?.senderRole || '').toUpperCase() === 'SYSTEM';
  const isOwn = !isSystem && Boolean(myUserId && senderId === myUserId);

  const att = Array.isArray(raw?.attachments) && raw.attachments.length > 0
    ? normalizeAttachment(raw.attachments[0])
    : raw?.attachment
    ? normalizeAttachment(raw.attachment)
    : {};

  const createdAt = raw?.createdAt ? String(raw.createdAt) : new Date().toISOString();
  const payment = normalizePaymentPayload(raw, isOwn);
  const deleted = Boolean(raw?.deletedAt);

  return {
    id: String(raw?.id ?? ''),
    clientMessageId: raw?.clientMessageId ? String(raw.clientMessageId) : undefined,
    conversationId: String(raw?.conversationId ?? conversationId),
    senderId,
    senderUsername: raw?.sender?.username
      ? String(raw.sender.username).replace(/^@+/, '')
      : raw?.senderUsername
      ? String(raw.senderUsername).replace(/^@+/, '')
      : undefined,
    senderDisplayName: raw?.sender
      ? normalizeDirectUser(raw.sender).displayName
      : raw?.senderName
      ? String(raw.senderName)
      : undefined,
    isOwn,
    isSystem,
    text: deleted ? '' : String(raw?.content ?? raw?.text ?? ''),
    timestamp: formatClock(createdAt),
    createdAt,
    sendState: deriveSendState(raw, myUserId),
    attachment: att.attachment,
    voiceNote: att.voiceNote,
    payment,
  };
}

export function mergeDirectMessages(
  existing: DirectMessage[],
  incoming: DirectMessage[]
): DirectMessage[] {
  const rank: Record<DirectMessageSendState, number> = {
    failed: -1,
    sending: 0,
    sent: 1,
    delivered: 2,
    read: 3,
  };

  const byId = new Map<string, DirectMessage>();

  for (const m of existing) {
    byId.set(m.id, m);
  }

  for (const inc of incoming) {
    // If server returned a clientMessageId matching an optimistic local message, replace the temp entry.
    if (inc.clientMessageId) {
      for (const [key, prev] of byId.entries()) {
        if (prev.clientMessageId === inc.clientMessageId && key !== inc.id) {
          byId.delete(key);
        }
      }
    }

    const prev = byId.get(inc.id);
    if (!prev) {
      byId.set(inc.id, inc);
      continue;
    }

    const nextState = rank[inc.sendState] >= rank[prev.sendState] ? inc.sendState : prev.sendState;
    byId.set(inc.id, {
      ...prev,
      ...inc,
      sendState: nextState,
      text: inc.text || prev.text,
      attachment: inc.attachment ?? prev.attachment,
      voiceNote: inc.voiceNote ?? prev.voiceNote,
      payment: inc.payment ?? prev.payment,
    });
  }

  return Array.from(byId.values()).sort((a, b) =>
    a.createdAt === b.createdAt
      ? a.id.localeCompare(b.id)
      : a.createdAt < b.createdAt
      ? -1
      : 1
  );
}

export function applyDirectReceipts(
  list: DirectMessage[],
  receipts: Array<{
    messageId: string;
    userId: string;
    deliveredAt?: string | null;
    readAt?: string | null;
  }>,
  myUserId: string
): DirectMessage[] {
  const map = new Map<string, DirectMessageSendState>();

  for (const r of receipts) {
    if (!r?.messageId || String(r.userId) === myUserId) continue;
    const next: DirectMessageSendState = r.readAt
      ? 'read'
      : r.deliveredAt
      ? 'delivered'
      : 'sent';
    const cur = map.get(r.messageId);
    if (!cur || next === 'read' || (next === 'delivered' && cur === 'sent')) {
      map.set(r.messageId, next);
    }
  }

  if (!map.size) return list;

  const rank: Record<DirectMessageSendState, number> = {
    failed: -1,
    sending: 0,
    sent: 1,
    delivered: 2,
    read: 3,
  };

  return list.map((m) => {
    const s = map.get(m.id);
    return s && rank[s] > rank[m.sendState] ? { ...m, sendState: s } : m;
  });
}

function previewTextForMessage(msg?: DirectMessage, rawLast?: any): string {
  if (msg) {
    if (msg.payment) {
      return `Payment ${msg.payment.currency === 'USDC' ? `${msg.payment.amount} USDC` : `₦${Number(msg.payment.amount).toLocaleString()}`}`;
    }
    if (msg.text) return msg.text;
    if (msg.attachment?.name) return msg.attachment.name;
    if (msg.voiceNote) return 'Voice note';
  }
  if (typeof rawLast === 'string' && rawLast.trim()) return rawLast;
  if (rawLast?.content) return String(rawLast.content);
  return 'Conversation started';
}

export function normalizeDirectConversation(
  raw: any,
  myUserId: string
): DirectConversation {
  const participants: any[] = Array.isArray(raw?.participants) ? raw.participants : [];
  const rawPeer =
    raw?.peer ??
    raw?.otherUser ??
    raw?.recipient ??
    participants.find((p) => String(p?.userId ?? p?.user?.id ?? p?.id) !== myUserId)?.user ??
    participants.find((p) => String(p?.userId ?? p?.id) !== myUserId) ??
    participants[0]?.user ??
    {};

  const peer = normalizeDirectUser(rawPeer);
  const id = String(raw?.id ?? '');

  const rawMessages: any[] = Array.isArray(raw?.messages)
    ? raw.messages
    : raw?.lastMessage && typeof raw.lastMessage === 'object'
    ? [raw.lastMessage]
    : [];

  const messages = mergeDirectMessages(
    [],
    rawMessages.map((m) => normalizeDirectMessage(m, id, myUserId)).filter((m) => Boolean(m.id))
  );

  const last = messages[messages.length - 1];
  const lastAt = last?.createdAt || raw?.lastMessageAt || raw?.updatedAt || raw?.createdAt;

  return {
    id,
    peer,
    lastMessage: previewTextForMessage(last, raw?.lastMessagePreview ?? raw?.lastMessage),
    lastMessageTimestamp: last?.timestamp || formatClock(lastAt),
    lastMessageAt: lastAt ? String(lastAt) : undefined,
    unreadCount: Math.max(0, Number(raw?.unreadCount) || 0),
    messages,
    hasMoreHistory: Boolean(raw?.hasMoreHistory ?? raw?.hasMore),
    nextCursor: raw?.nextCursor ? String(raw.nextCursor) : null,
    historyLoaded: false,
    createdAt: raw?.createdAt ? String(raw.createdAt) : undefined,
    updatedAt: raw?.updatedAt ? String(raw.updatedAt) : undefined,
  };
}

export class MessagesService {
  /** GET /api/messages/users/search?q= */
  static async searchUsers(query: string): Promise<MessagesEndpointResult<DirectUser[]>> {
    const cleaned = query.trim().replace(/^@+/, '');
    if (!cleaned) return { success: true, data: [] };

    const res = await apiRequest<any>(
      `/messages/users/search?q=${encodeURIComponent(cleaned)}`
    );

    if (!res.success) {
      const info = getErrorInfo(res.error, 'Unable to search users right now.');
      return {
        success: false,
        unavailable: info.unavailable,
        status: info.status,
        error: info.message,
      };
    }

    const list = Array.isArray(res.data)
      ? res.data
      : Array.isArray(res.data?.users)
      ? res.data.users
      : Array.isArray(res.data?.items)
      ? res.data.items
      : [];

    return {
      success: true,
      data: list.map(normalizeDirectUser).filter((u: DirectUser) => Boolean(u.id || u.username)),
    };
  }

  /** GET /api/messages/conversations */
  static async getConversations(
    myUserId: string
  ): Promise<MessagesEndpointResult<DirectConversation[]>> {
    const res = await apiRequest<any>('/messages/conversations');
    if (!res.success) {
      const info = getErrorInfo(res.error, 'Could not load direct messages.');
      return {
        success: false,
        unavailable: info.unavailable,
        status: info.status,
        error: info.message,
      };
    }

    const rawList = Array.isArray(res.data)
      ? res.data
      : Array.isArray(res.data?.conversations)
      ? res.data.conversations
      : [];

    return {
      success: true,
      data: rawList
        .map((item: any) => normalizeDirectConversation(item, myUserId))
        .filter((c: DirectConversation) => Boolean(c.id)),
    };
  }

  /** POST /api/messages/conversations */
  static async createOrOpenConversation(
    targetUser: Pick<DirectUser, 'id' | 'username'>,
    myUserId: string
  ): Promise<MessagesEndpointResult<DirectConversation>> {
    const res = await apiRequest<any>('/messages/conversations', {
      method: 'POST',
      body: {
        recipientId: targetUser.id || undefined,
        participantId: targetUser.id || undefined,
        username: targetUser.username || undefined,
      },
    });

    if (!res.success || !res.data) {
      const info = getErrorInfo(res.error, 'Could not start conversation.');
      return {
        success: false,
        unavailable: info.unavailable,
        status: info.status,
        error: info.message,
      };
    }

    const conv = normalizeDirectConversation(res.data, myUserId);
    if (!conv.peer.username && targetUser.username) {
      conv.peer = {
        ...conv.peer,
        username: targetUser.username,
        id: conv.peer.id || targetUser.id,
      };
    }
    return { success: true, data: conv };
  }

  /** GET /api/messages/conversations/:id/messages */
  static async getMessages(
    conversationId: string,
    myUserId: string,
    opts?: { before?: string | null; limit?: number }
  ): Promise<
    MessagesEndpointResult<{
      messages: DirectMessage[];
      hasMore: boolean;
      nextCursor: string | null;
    }>
  > {
    const params = new URLSearchParams();
    if (opts?.before) params.set('before', opts.before);
    if (opts?.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();

    const res = await apiRequest<any>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/messages${qs ? `?${qs}` : ''}`
    );

    if (!res.success) {
      const info = getErrorInfo(res.error, 'Could not load conversation history.');
      return {
        success: false,
        unavailable: info.unavailable,
        status: info.status,
        error: info.message,
      };
    }

    const rawList = Array.isArray(res.data)
      ? res.data
      : Array.isArray(res.data?.messages)
      ? res.data.messages
      : [];

    const normalized = mergeDirectMessages(
      [],
      rawList.map((m: any) => normalizeDirectMessage(m, conversationId, myUserId)).filter((m: DirectMessage) => Boolean(m.id))
    );

    const hasMore = Boolean(
      !Array.isArray(res.data) && (res.data?.hasMore ?? res.data?.hasNextPage ?? res.data?.nextCursor)
    );
    const nextCursor =
      !Array.isArray(res.data) && res.data?.nextCursor
        ? String(res.data.nextCursor)
        : hasMore && normalized[0]?.id
        ? normalized[0].id
        : null;

    return {
      success: true,
      data: { messages: normalized, hasMore, nextCursor },
    };
  }

  /** POST /api/messages/conversations/:id/messages */
  static async sendMessage(
    conversationId: string,
    content: string,
    myUserId: string,
    clientMessageId?: string
  ): Promise<MessagesEndpointResult<DirectMessage>> {
    const res = await apiRequest<any>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: 'POST',
        body: {
          content,
          ...(clientMessageId ? { clientMessageId } : {}),
        },
      }
    );

    if (!res.success || !res.data) {
      const info = getErrorInfo(res.error, 'Message could not be sent.');
      return {
        success: false,
        unavailable: info.unavailable,
        status: info.status,
        error: info.message,
      };
    }

    return {
      success: true,
      data: normalizeDirectMessage(res.data, conversationId, myUserId),
    };
  }

  /** POST /api/messages/conversations/:id/receipts/delivered */
  static async sendDeliveredReceipts(
    conversationId: string,
    messageIds: string[]
  ): Promise<MessagesEndpointResult<any[]>> {
    const ids = [...new Set(messageIds)].slice(0, 100);
    if (!ids.length) return { success: true, data: [] };

    const res = await apiRequest<any[]>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/receipts/delivered`,
      {
        method: 'POST',
        body: { messageIds: ids },
      }
    );
    if (!res.success) {
      const info = getErrorInfo(res.error, 'Could not acknowledge message delivery.');
      return { success: false, unavailable: info.unavailable, status: info.status, error: info.message };
    }
    return { success: true, data: Array.isArray(res.data) ? res.data : [] };
  }

  /** POST /api/messages/conversations/:id/receipts/read */
  static async sendReadReceipts(
    conversationId: string,
    messageIds: string[]
  ): Promise<MessagesEndpointResult<any[]>> {
    const ids = [...new Set(messageIds)].slice(0, 100);
    if (!ids.length) return { success: true, data: [] };

    const res = await apiRequest<any[]>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/receipts/read`,
      {
        method: 'POST',
        body: { messageIds: ids },
      }
    );
    if (!res.success) {
      const info = getErrorInfo(res.error, 'Could not mark messages as read.');
      return { success: false, unavailable: info.unavailable, status: info.status, error: info.message };
    }
    return { success: true, data: Array.isArray(res.data) ? res.data : [] };
  }

  /** POST /api/messages/conversations/:id/payment-intents */
  static async createPaymentIntent(
    conversationId: string,
    payload: CreatePaymentIntentPayload,
    myUserId: string
  ): Promise<MessagesEndpointResult<PaymentIntentResult>> {
    const res = await apiRequest<any>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/payment-intents`,
      {
        method: 'POST',
        body: {
          requestId: payload.requestId,
          sourceAccount: payload.sourceAccount,
          destinationAccount: payload.destinationAccount,
          sourcePurpose: payload.sourceAccount,
          destinationPurpose: payload.destinationAccount,
          amount: payload.amount,
          currency: payload.currency,
          recipientUserId: payload.recipientUserId,
          recipientUsername: payload.recipientUsername,
          note: payload.note,
        },
      }
    );

    if (!res.success || !res.data) {
      const info = getErrorInfo(res.error, 'Could not submit payment intent.');
      return {
        success: false,
        unavailable: info.unavailable,
        status: info.status,
        error: info.message,
      };
    }

    const d = res.data;
    const msg = d?.message?.id
      ? normalizeDirectMessage(d.message, conversationId, myUserId)
      : undefined;

    return {
      success: true,
      data: {
        intentId: String(d.intentId ?? d.id ?? payload.requestId),
        requestId: String(d.requestId ?? payload.requestId),
        status: String(d.status ?? 'PENDING').toUpperCase(),
        reference: d.reference ? String(d.reference) : undefined,
        transactionHash: d.transactionHash || d.txHash ? String(d.transactionHash || d.txHash) : undefined,
        operationId: d.operationId ? String(d.operationId) : undefined,
        preparedTransfer: d.preparedTransfer ?? (d.transaction ? d : undefined),
        review: d.review,
        authorization: d.authorization,
        execution: d.execution,
        message: msg,
        error: d.error ? String(d.error) : undefined,
      },
    };
  }

  /**
   * POST /api/messages/conversations/:id/payment-intents/:requestId/sync
   * Read-only reconciliation of a prepared payment: the backend checks the bank's record and creates the single
   * payment card only once the transfer is CONFIRMED. Safe to call repeatedly (and after a refresh).
   */
  static async syncPayment(
    conversationId: string,
    requestId: string,
    operationId?: string
  ): Promise<MessagesEndpointResult<{ status: string; created: boolean; messageId: string | null }>> {
    const res = await apiRequest<any>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/payment-intents/${encodeURIComponent(requestId)}/sync`,
      { method: 'POST', body: operationId ? { operationId } : {} }
    );
    if (!res.success || !res.data) {
      const info = getErrorInfo(res.error, 'Could not check the payment status.');
      return { success: false, unavailable: info.unavailable, status: info.status, error: info.message };
    }
    return {
      success: true,
      data: { status: String(res.data.status ?? 'PENDING').toUpperCase(), created: Boolean(res.data.created), messageId: res.data.messageId ?? null },
    };
  }

  /** Optional typing route if exposed on backend messaging API. Fails silently on 404/501. */
  static async sendTyping(
    conversationId: string,
    isTyping: boolean
  ): Promise<MessagesEndpointResult<void>> {
    const res = await apiRequest<void>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/typing`,
      {
        method: 'POST',
        body: { isTyping },
      }
    );
    if (!res.success) {
      const info = getErrorInfo(res.error, 'Typing notification failed.');
      return { success: false, unavailable: info.unavailable, status: info.status, error: info.message };
    }
    return { success: true };
  }

  /** Optional attachment/voice upload route for peer messages. */
  static async uploadAttachment(
    conversationId: string,
    file: File | Blob,
    fileName: string,
    myUserId: string
  ): Promise<MessagesEndpointResult<DirectMessage>> {
    const form = new FormData();
    form.append('file', file, fileName);
    const res = await apiRequest<any>(
      `/messages/conversations/${encodeURIComponent(conversationId)}/attachments`,
      {
        method: 'POST',
        body: form,
      }
    );
    if (!res.success || !res.data?.id) {
      const info = getErrorInfo(res.error, 'Attachment upload is unavailable.');
      return { success: false, unavailable: info.unavailable, status: info.status, error: info.message };
    }
    return {
      success: true,
      data: normalizeDirectMessage(res.data, conversationId, myUserId),
    };
  }

  /** Signed attachment URL on demand for peer messages. */
  static async getAttachmentUrl(
    attachmentId: string
  ): Promise<MessagesEndpointResult<{ url: string; fileName?: string; mimeType?: string }>> {
    const res = await apiRequest<any>(
      `/messages/attachments/${encodeURIComponent(attachmentId)}/url`
    );
    if (!res.success || !res.data?.url) {
      const info = getErrorInfo(res.error, 'Attachment is unavailable.');
      return { success: false, unavailable: info.unavailable, status: info.status, error: info.message };
    }
    return { success: true, data: res.data };
  }

  /** Creates a dedicated Ably realtime subscription for a direct-message conversation. */
  static createConversationRealtime(opts: {
    conversationId: string;
    myUserId: string;
    displayName: string;
    avatarUrl?: string;
    onMessage: (message: DirectMessage) => void;
    onTyping: (userId: string, isTyping: boolean) => void;
    onReceipt: (payload: ReceiptPayload) => void;
    onPresence?: (onlineUserIds: string[]) => void;
    onState?: (state: RealtimeState, detail?: string) => void;
    onResync?: () => void;
  }): ConversationRealtime {
    return new ConversationRealtime({
      conversationId: opts.conversationId,
      tokenUrl: buildApiUrl('/ably/token'),
      tokenQuery: `scope=messages&conversationId=${encodeURIComponent(opts.conversationId)}`,
      channelName: `messages:conv-${opts.conversationId}`,
      portal: 'customer',
      presence: {
        name: opts.displayName,
        role: 'customer',
        status: 'online',
        avatarUrl: opts.avatarUrl,
      },
      extraEvents: ['payment:confirmed', 'conversation:updated'],
      onMessage: (raw) => {
        const msg = normalizeDirectMessage(raw, opts.conversationId, opts.myUserId);
        if (msg.id) opts.onMessage(msg);
      },
      onTyping: opts.onTyping,
      onReceipt: opts.onReceipt,
      onPresence: (members) => {
        opts.onPresence?.(members.map((m) => String(m.clientId)));
      },
      onState: opts.onState,
      onResync: opts.onResync,
    });
  }
}

/** Broadcast read/unread/cleared updates across open browser tabs immediately. */
export function broadcastCrossTabSync(event: Omit<CrossTabSyncEvent, 'ts'>): void {
  const payload: CrossTabSyncEvent = { ...event, ts: Date.now() };
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channel.postMessage(payload);
      channel.close();
    }
  } catch {
    // Ignore unsupported BroadcastChannel
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(payload));
    }
  } catch {
    // Ignore storage errors
  }
}

export function subscribeCrossTabSync(
  handler: (event: CrossTabSyncEvent) => void
): () => void {
  let bc: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
      bc.onmessage = (ev) => {
        if (ev?.data && typeof ev.data.type === 'string') {
          handler(ev.data as CrossTabSyncEvent);
        }
      };
    }
  } catch {
    bc = null;
  }

  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== SYNC_STORAGE_KEY || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as CrossTabSyncEvent;
      if (parsed && typeof parsed.type === 'string') handler(parsed);
    } catch {
      // Ignore malformed JSON
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return () => {
    try {
      bc?.close();
    } catch {
      // Ignore
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}
