export type StaffAvailability = 'online' | 'busy' | 'away' | 'offline';

export type SupportDepartment =
  | 'Private Wealth'
  | 'Treasury & Wires'
  | 'Card Concierge'
  | 'Security & Compliance'
  | 'Institutional Lending';

export interface SupportAgent {
  id: string;
  name: string;
  role: string;
  department: SupportDepartment;
  specialization: string;
  avatarUrl?: string;
  initials: string;
  status: StaffAvailability;
  availability?: StaffAvailability;
  online?: boolean;
  responseTime: string;
  license: string;
  office: string;
  directPhone: string;
  email: string;
  activeConversationsCount: number;
  activeChatsCount?: number;
  availabilityLabel: string;
  rating?: number;
}

export interface CustomerProfile {
  id: string;
  name: string;
  email: string;
  phone: string;
  clientTier: string;
  kycLevel: string;
  accountNumberMasked: string;
  avatarUrl?: string;
  balanceUSD?: number;
  assignedStaffId?: string;
  joinedYear?: string;
  primaryJurisdiction?: string;
}

export interface SupportAttachment {
  /** Backend attachment id; used with GET /api/support/attachments/:id/url. */
  id?: string;
  name: string;
  size: string;
  type: 'pdf' | 'receipt' | 'image' | 'document';
  mimeType?: string;
  /** Short-lived signed URL. Never persisted; fetched on demand. */
  url?: string;
}

export interface VoiceNoteData {
  durationSeconds: number;
  /** Backend attachment id of the recorded audio. */
  attachmentId?: string;
  mimeType?: string;
  audioUrl?: string;
  waveform?: number[];
}

export interface SupportMessage {
  id: string;
  conversationId: string;
  sender: 'customer' | 'agent' | 'system';
  /** Backend user id of the author (customer or staff). */
  senderId?: string;
  agentId?: string;
  agentName?: string;
  text: string;
  /** Display time (HH:MM). Ordering uses `createdAt`. */
  timestamp: string;
  /** ISO timestamp from the backend; used for ordering and de-duplication. */
  createdAt?: string;
  status: 'sent' | 'delivered' | 'read';
  /** Client-only: optimistic message awaiting persistence. */
  pending?: boolean;
  attachment?: SupportAttachment;
  voiceNote?: VoiceNoteData;
  isPrivateNote?: boolean;
  aiSuggested?: boolean;
}

export type InquiryCategory = 'Transfers' | 'Account Issues' | 'Security' | 'General Support';

export interface SupportConversation {
  id: string;
  agent: SupportAgent;
  customerId: string;
  customerName: string;
  customerTier: string;
  customerAvatar?: string;
  subject: string;
  department: string;
  category: InquiryCategory;
  lastMessage: string;
  lastMessageTimestamp: string;
  unreadCount: number;
  /** WAITING -> 'pending', ACTIVE -> 'active', CLOSED -> 'resolved'. */
  status: 'active' | 'resolved' | 'pending';
  linkedTicketId?: string;
  internalNotes?: string | string[];
  messages: SupportMessage[];
  createdAt?: string;
  /** Backend-assigned staff user id; empty/undefined while WAITING. */
  assignedStaffId?: string;
  closedAt?: string;
  /** True once the full history has been fetched (list endpoint returns only the last message). */
  historyLoaded?: boolean;
  /** Total persisted message count reported by the backend list endpoint. */
  messageCount?: number;
}

export type TicketPriority = 'Urgent' | 'High' | 'Normal';
export type TicketStatus = 'Open' | 'In Review' | 'Resolved' | 'Escalated';

export interface SupportTicket {
  id: string;
  subject: string;
  category: 'Wire Clearance' | 'Limit Increase' | 'Card Services' | 'Tax & Statements' | 'Custody & Escrow';
  priority: TicketPriority;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  assignedAgent: string;
  assignedAgentId?: string;
  customerId?: string;
  customerName?: string;
  description: string;
  conversationId?: string;
}

export interface CannedResponse {
  id: string;
  shortcut: string;
  title: string;
  content: string;
  category:
    | 'Greetings'
    | 'Wires & Transfers'
    | 'Security & KYC'
    | 'Hold & Verification'
    | 'Closing'
    | 'Transfers & Payments'
    | 'Account & Security'
    | 'Support Updates'
    | 'Resolution'
    | 'Technical Support'
    | 'Escalation';
}
export type UserPortalRole = 'CLIENT' | 'STAFF' | 'ADMIN';

export interface SupportAnalytics {
  totalActiveChats: number;
  totalPendingTickets: number;
  totalResolvedToday: number;
  avgResponseTime: string;
  csatScore: number;
  categoryBreakdown: {
    category: InquiryCategory;
    count: number;
    percentage: number;
  }[];
}

// -----------------------------------------------------------------------------
// AI Chat & Copilot Types (Backend-Ready)
// -----------------------------------------------------------------------------
export type AiRole = 'user' | 'assistant' | 'system';

export type AiActionType =
  | 'chat'
  | 'suggest_reply'
  | 'summarize'
  | 'improve_draft'
  | 'recommend_step';

export interface AiChatMessage {
  id: string;
  conversationId: string;
  role: AiRole;
  content: string;
  timestamp: string;
  status?: 'sending' | 'sent' | 'error';
  actionType?: AiActionType;
  errorMessage?: string;
  metadata?: {
    model?: string;
    tokensUsed?: number;
    confidence?: number;
    referencedConversationId?: string;
  };
}

export interface AiChatConversation {
  id: string;
  title: string;
  scope: 'client' | 'staff';
  userId: string;
  linkedSupportConversationId?: string;
  linkedSupportSubject?: string;
  createdAt: string;
  updatedAt: string;
  messages: AiChatMessage[];
}

export interface AiAssistantResult {
  action: AiActionType;
  title: string;
  content: string;
  metadata?: {
    confidence?: number;
    tokensEstimated?: number;
    referencedMessagesCount?: number;
    model?: string;
  };
}

export interface AiSendMessagePayload {
  conversationId: string;
  message: string;
  scope: 'client' | 'staff';
  history: Pick<AiChatMessage, 'role' | 'content' | 'timestamp'>[];
  context?: {
    supportConversationId?: string;
    customerName?: string;
    customerTier?: string;
    subject?: string;
    category?: InquiryCategory;
    supportMessages?: Pick<SupportMessage, 'sender' | 'text' | 'timestamp'>[];
    staffName?: string;
    staffRole?: string;
  };
}

export interface AiSendMessageResponse {
  conversationId: string;
  userMessage?: AiChatMessage;
  assistantMessage: AiChatMessage;
  suggestedTitle?: string;
}

