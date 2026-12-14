import { Transaction } from './banking';
import { SupportAttachment, VoiceNoteData } from './support';

export type DirectAccountPurpose = 'CURRENT' | 'SAVINGS' | 'USD_WALLET';

export type DirectMessageSendState = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export type DirectPresenceStatus = 'online' | 'offline' | 'away' | 'unknown';

export interface DirectUser {
  id: string;
  username: string;
  firstName?: string;
  lastName?: string;
  displayName: string;
  avatarUrl?: string;
  initials: string;
  presence?: DirectPresenceStatus;
  lastSeenAt?: string;
}

export interface DirectPaymentRecord {
  id: string;
  reference: string;
  transactionHash?: string;
  amount: string;
  currency: 'NGN' | 'USDC';
  sourceAccount: DirectAccountPurpose;
  destinationAccount: DirectAccountPurpose;
  senderId?: string;
  senderUsername?: string;
  recipientId?: string;
  recipientUsername?: string;
  recipientName?: string;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED' | 'CANCELLED' | string;
  createdAt?: string;
  confirmedAt?: string;
  network?: string;
  direction?: 'inflow' | 'outflow';
  transaction?: Transaction;
}

export interface DirectMessage {
  id: string;
  clientMessageId?: string;
  conversationId: string;
  senderId: string;
  senderUsername?: string;
  senderDisplayName?: string;
  isOwn: boolean;
  isSystem?: boolean;
  text: string;
  timestamp: string;
  createdAt: string;
  sendState: DirectMessageSendState;
  errorMessage?: string;
  attachment?: SupportAttachment;
  voiceNote?: VoiceNoteData;
  /** Only confirmed backend payment messages should render an in-thread payment card. */
  payment?: DirectPaymentRecord;
}

export interface DirectConversation {
  id: string;
  peer: DirectUser;
  lastMessage: string;
  lastMessageTimestamp: string;
  lastMessageAt?: string;
  unreadCount: number;
  messages: DirectMessage[];
  hasMoreHistory?: boolean;
  nextCursor?: string | null;
  historyLoaded?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreatePaymentIntentPayload {
  requestId: string;
  sourceAccount: DirectAccountPurpose;
  destinationAccount: DirectAccountPurpose;
  amount: string;
  currency: 'NGN' | 'USDC';
  recipientUserId?: string;
  recipientUsername?: string;
  note?: string;
}

export interface PaymentIntentResult {
  intentId: string;
  requestId: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'CONFIRMED' | 'FAILED' | 'REQUIRES_WALLET_SIGNATURE' | string;
  reference?: string;
  transactionHash?: string;
  operationId?: string;
  preparedTransfer?: any;
  /** Server-resolved review: recipient, amount, source and destination to show BEFORE the PIN step. */
  review?: {
    recipient?: { id: string; username: string; displayName: string; avatarUrl?: string | null };
    amount: string;
    currency: 'NGN' | 'USDC';
    source: { purpose: DirectAccountPurpose; label: string };
    destination: { purpose: DirectAccountPurpose; label: string; masked: string };
    note?: string | null;
  };
  /** Exact intent to hand to POST /api/banking/transactions/verify-pin (resolved by the backend, never by the client). */
  authorization?: { verifyPath: string; intent: any };
  execution?: any;
  message?: DirectMessage;
  error?: string;
}

export interface MessagesEndpointResult<T> {
  success: boolean;
  data?: T;
  unavailable?: boolean;
  status?: number;
  error?: string;
}
