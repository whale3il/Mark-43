import { STAFF_CONFIG } from '../config/staffConfig';
import {
  CallSessionPayload,
  CannedResponse,
  CustomerProfile,
  MessageReaction,
  StaffApiResult,
  StaffAvailabilityEnum,
  StaffChatMessage,
  StaffConversation,
  StaffNotificationPreferences,
  StaffOverviewSummary,
  StaffTicket,
  SupportAgent,
  TicketStatus,
  TicketWhisperNote,
} from '../types/staff.types';
import { staffApiRequest, isDevMockFallbackEligible } from './staffApiClient';
import {
  mergeMessages,
  normalizeConversation as sharedNormalizeConversation,
  normalizeMessage as sharedNormalizeMessage,
} from '@/src/services/supportNormalizers';
import { normalizeAvailability } from './staffAuthService';
import {
  INITIAL_CANNED_RESPONSES,
  INITIAL_CONVERSATIONS,
  INITIAL_TICKETS,
  STAFF_PORTAL_NOTIFICATION_PREFERENCES,
  STAFF_PORTAL_PREVIEW_PROFILE,
  STAFF_PORTAL_RECENT_ACTIVITY,
  STAFF_PORTAL_TICKET_EXTENSIONS,
  SUPPORT_CUSTOMERS,
} from '@/src/data/mockData';

/** Backend Prisma records -> staff types. Normalization lives in the shared service layer. */
function normalizeMessage(raw: any, conversationId: string, viewerId?: string): StaffChatMessage {
  const base = sharedNormalizeMessage(raw, conversationId, viewerId);
  return {
    ...base,
    editedAt: raw?.editedAt || undefined,
    deletedAt: raw?.deletedAt || undefined,
    isWhisper: false,
    isPrivateNote: false,
    reactions: [],
  };
}

function normalizeConversation(raw: any, viewerId?: string): StaffConversation {
  const base = sharedNormalizeConversation(raw, {
    customerId: '',
    customerName: 'Private Client',
    customerTier: 'Private Client',
    viewerId,
  });
  return {
    ...base,
    subject: 'Client support thread',
    messages: base.messages.map((m) => ({ ...m, isWhisper: false, reactions: [] })),
    assignedStaffId: base.assignedStaffId,
  };
}

function normalizeTicket(raw: any): StaffTicket {
  const whisperNotes: TicketWhisperNote[] = Array.isArray(raw?.whisperNotes)
    ? raw.whisperNotes.map((w: any) => ({
        id: String(w.id || `wsp-${Date.now()}`),
        ticketId: String(w.ticketId || raw.id || ''),
        authorId: String(w.authorId || ''),
        authorName: String(w.authorName || 'Staff Member'),
        content: String(w.content || w.text || ''),
        isWhisper: true,
        createdAt: String(w.createdAt || ''),
      }))
    : [];

  return {
    id: String(raw?.id || ''),
    subject: String(raw?.subject || ''),
    category: raw?.category || 'Wire Clearance',
    priority: raw?.priority || 'Normal',
    status: raw?.status || 'Open',
    createdAt: String(raw?.createdAt || ''),
    updatedAt: String(raw?.updatedAt || ''),
    assignedAgent: String(raw?.assignedAgent || raw?.staffName || ''),
    assignedAgentId: raw?.assignedAgentId || raw?.staffId,
    customerId: raw?.customerId,
    customerName: raw?.customerName,
    description: String(raw?.description || ''),
    conversationId: raw?.conversationId,
    investigationNotes: raw?.investigationNotes || raw?.investigation_notes,
    resolution: raw?.resolution,
    whisperNotes,
    slaDueAt: raw?.slaDueAt,
  };
}

/** Shared support routes live outside /api/staff, so a 401 there must never end the portal session. */
function sharedSupportRequest<T = unknown>(endpoint: string, options: RequestInit = {}) {
  return staffApiRequest<T>(endpoint, { ...options, skipUnauthorizedEvent: true });
}

function normalizeAvailabilityResult(res: StaffApiResult<any>): StaffApiResult<{
  availability: StaffAvailabilityEnum;
  activeChatsCount?: number;
  maxChats?: number;
}> {
  if (!res.success || !res.data) return { success: false, error: res.error };
  return {
    success: true,
    message: res.message,
    data: {
      availability: normalizeAvailability(res.data.availability),
      activeChatsCount: typeof res.data.activeChats === 'number' ? res.data.activeChats : undefined,
      maxChats: typeof res.data.maxChats === 'number' ? res.data.maxChats : undefined,
    },
  };
}

export const staffPortalService = {
  /**
   * Fetches scoped overview metrics & recent activity.
   * Falls back to mockData.ts only in dev mode when backend is unavailable/unimplemented.
   */
  async getOverview(
    scopedStaffId?: string
  ): Promise<StaffApiResult<StaffOverviewSummary>> {
    const res = await staffApiRequest<StaffOverviewSummary>(
      STAFF_CONFIG.endpoints.staff.overview
    );

    if (res.success && res.data) {
      return { ...res, isMockFallback: false };
    }

    if (isDevMockFallbackEligible(res.error)) {
      const targetStaffId = scopedStaffId || STAFF_PORTAL_PREVIEW_PROFILE.id;
      const scopedConvs = INITIAL_CONVERSATIONS.filter(
        (c) => c.agent.id === targetStaffId
      );
      const scopedTickets = INITIAL_TICKETS.filter(
        (t) => t.assignedAgentId === targetStaffId
      );
      const resolvedCount = scopedTickets.filter(
        (t) => t.status === 'Resolved'
      ).length;

      return {
        success: true,
        isMockFallback: true,
        fallbackReason: res.error?.message,
        data: {
          activeConversations: scopedConvs.filter((c) => c.status === 'active')
            .length,
          pendingConversations: scopedConvs.filter((c) => c.status === 'pending')
            .length,
          unreadMessages: scopedConvs.reduce(
            (sum, c) => sum + (c.unreadCount || 0),
            0
          ),
          maxChats: STAFF_PORTAL_PREVIEW_PROFILE.maxChats,
          assignedTickets: scopedTickets.length,
          openTickets: scopedTickets.length - resolvedCount,
          resolvedTickets: resolvedCount,
          availability: STAFF_PORTAL_PREVIEW_PROFILE.availability,
          recentActivity: STAFF_PORTAL_RECENT_ACTIVITY,
        },
      };
    }

    return { success: false, error: res.error };
  },

  /**
   * GET /api/staff/conversations - only conversations the signed-in staff member participates in.
   * Never falls back to mock data: an empty inbox is an empty inbox.
   */
  async listScopedConversations(scopedStaffId?: string): Promise<
    StaffApiResult<{
      conversations: StaffConversation[];
      customers: Record<string, CustomerProfile>;
    }>
  > {
    const res = await staffApiRequest<any>(STAFF_CONFIG.endpoints.staff.conversations);
    if (res.success && Array.isArray(res.data)) {
        console.table(
  res.data.map((conv: any) => ({
    id: conv.id,
    status: conv.status,
    participants: conv.participants?.length ?? 0,
    roles: conv.participants
      ?.map((p: any) => p.user?.role)
      .join(', '),
    hasCustomerName: conv.participants?.some(
      (p: any) =>
        p.user?.role === 'CUSTOMER' &&
        (p.user.firstName || p.user.lastName)
    ),
  }))
);
      return {
        success: true,
        isMockFallback: false,
        data: {
          conversations: res.data.map((raw: any) => normalizeConversation(raw, scopedStaffId)),
          customers: {},
        },
      };
    }
    return { success: false, error: res.error || { code: 'INVALID_API_RESPONSE', message: 'Unexpected conversations response.' } };
  },

  /** GET /api/staff/conversations/:id/messages - full persisted history. */
  async getMessages(conversationId: string, staffId?: string): Promise<StaffApiResult<StaffChatMessage[]>> {
    const res = await staffApiRequest<any>(`${STAFF_CONFIG.endpoints.staff.conversations}/${encodeURIComponent(conversationId)}/messages`);
    if (!res.success || !Array.isArray(res.data)) return { success: false, error: res.error };
    const msgs = res.data.map((m: any) => normalizeMessage(m, conversationId, staffId));
    return { success: true, data: mergeMessages([], msgs) as StaffChatMessage[] };
  },

  /**
   * Sends a reply or internal whisper note inside a scoped conversation.
   */
  async sendMessage(
    conversationId: string,
    payload: {
      text: string;
      isWhisper?: boolean;
      attachment?: StaffChatMessage['attachment'];
      voiceNote?: StaffChatMessage['voiceNote'];
    },
    staffId?: string
  ): Promise<StaffApiResult<StaffChatMessage>> {
    // The backend has no internal-note concept: anything posted here is delivered to the customer.
    // Refuse rather than leak an internal whisper.
    if (payload.isWhisper) {
      return {
        success: false,
        error: {
          code: 'WHISPER_UNSUPPORTED',
          message: 'Internal whisper notes are not supported by the backend yet, so this note was NOT sent to the customer.',
        },
      };
    }
    const res = await staffApiRequest<any>(
      `${STAFF_CONFIG.endpoints.staff.conversations}/${encodeURIComponent(conversationId)}/messages`,
      { method: 'POST', body: JSON.stringify({ content: payload.text }) }
    );
    if (!res.success || !res.data?.id) return { success: false, error: res.error };
    return { success: true, data: normalizeMessage(res.data, conversationId, staffId) };
  },

  /**
   * Edits an existing staff message.
   */
  async editMessage(
    conversationId: string,
    messageId: string,
    text: string
  ): Promise<StaffApiResult<StaffChatMessage>> {
    const res = await staffApiRequest<any>(
      `${STAFF_CONFIG.endpoints.staff.conversations}/${conversationId}/messages/${messageId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ text }),
      }
    );

    if (!res.success || !res.data) {
      return { success: false, error: res.error };
    }

    return {
      success: true,
      data: normalizeMessage(res.data, conversationId),
    };
  },

  /**
   * Soft-deletes or removes an existing staff message.
   */
  async deleteMessage(
    conversationId: string,
    messageId: string
  ): Promise<StaffApiResult<{ id: string; deletedAt?: string }>> {
    return staffApiRequest<{ id: string; deletedAt?: string }>(
      `${STAFF_CONFIG.endpoints.staff.conversations}/${conversationId}/messages/${messageId}`,
      {
        method: 'DELETE',
      }
    );
  },

  /**
   * Toggles a reaction emoji on a message.
   */
  async reactToMessage(
    conversationId: string,
    messageId: string,
    emoji: string
  ): Promise<StaffApiResult<{ messageId: string; reactions: MessageReaction[] }>> {
    return staffApiRequest<{ messageId: string; reactions: MessageReaction[] }>(
      `${STAFF_CONFIG.endpoints.staff.conversations}/${conversationId}/messages/${messageId}/reactions`,
      {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      }
    );
  },

  /**
   * Updates conversation status, unread count, or private dossier notes.
   */
  async updateConversation(
    conversationId: string,
    updates: {
      status?: 'active' | 'pending' | 'resolved';
      unreadCount?: number;
      internalNotes?: string;
    }
  ): Promise<StaffApiResult<Partial<StaffConversation>>> {
    return staffApiRequest<Partial<StaffConversation>>(
      `${STAFF_CONFIG.endpoints.staff.conversations}/${conversationId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }
    );
  },

  /**
   * Read/delivered receipts: POST /api/support/conversations/:id/receipts/{read|delivered}.
   * 401s here must not sign the staff member out (see sharedSupportRequest).
   */
  async sendReceipts(
    conversationId: string,
    type: 'read' | 'delivered',
    messageIds: string[]
  ): Promise<StaffApiResult<unknown>> {
    const ids = [...new Set(messageIds)].slice(0, 100);
    if (!ids.length) return { success: true };
    return sharedSupportRequest(`/support/conversations/${encodeURIComponent(conversationId)}/receipts/${type}`, {
      method: 'POST',
      body: JSON.stringify({ messageIds: ids }),
    });
  },

  /** POST /api/support/conversations/:id/typing {isTyping} -> Ably `typing`. */
  async setTyping(conversationId: string, isTyping: boolean): Promise<StaffApiResult<unknown>> {
    return sharedSupportRequest(`/support/conversations/${encodeURIComponent(conversationId)}/typing`, {
      method: 'POST',
      body: JSON.stringify({ isTyping }),
    });
  },

  /** PATCH /api/support/conversations/:id/close - history is kept, staff slot is released. 409 = already closed. */
  async closeConversation(conversationId: string): Promise<StaffApiResult<{ alreadyClosed?: boolean }>> {
    const res = await sharedSupportRequest(`/support/conversations/${encodeURIComponent(conversationId)}/close`, { method: 'PATCH' });
    if (res.success) return { success: true, data: {} };
    if (res.error?.status === 409) return { success: true, data: { alreadyClosed: true } };
    return { success: false, error: res.error };
  },

  /** GET /api/support/attachments/:id/url (60s signed URL, fetched on demand). */
  async getAttachmentUrl(attachmentId: string): Promise<StaffApiResult<{ url: string; fileName: string; mimeType: string }>> {
    const res = await sharedSupportRequest<any>(`/support/attachments/${encodeURIComponent(attachmentId)}/url`);
    if (!res.success || !res.data?.url) return { success: false, error: res.error };
    return { success: true, data: res.data };
  },

  /**
   * Searches message history via backend endpoint when implemented.
   */
  async searchConversationMessages(
    conversationId: string,
    query: string
  ): Promise<StaffApiResult<StaffChatMessage[]>> {
    const q = new URLSearchParams({ q: query });
    const res = await staffApiRequest<any>(
      `${STAFF_CONFIG.endpoints.staff.conversations}/${conversationId}/messages/search?${q.toString()}`
    );

    if (!res.success || !res.data) {
      return { success: false, error: res.error };
    }
    const items = Array.isArray(res.data) ? res.data : res.data.messages || [];
    return {
      success: true,
      data: items.map((m: any) => normalizeMessage(m, conversationId)),
    };
  },

  /**
   * POST /api/support/conversations/:id/attachments (multipart field `file`).
   * The backend creates the message itself and broadcasts it, so the result is a message.
   * Used for documents and for recorded voice notes.
   */
  async uploadAttachment(
    conversationId: string,
    file: File | Blob,
    fileName: string,
    staffId?: string
  ): Promise<StaffApiResult<StaffChatMessage>> {
    const form = new FormData();
    form.append('file', file, fileName);
    const res = await sharedSupportRequest<any>(
      `/support/conversations/${encodeURIComponent(conversationId)}/attachments`,
      { method: 'POST', body: form }
    );
    if (!res.success || !res.data?.id) return { success: false, error: res.error };
    return { success: true, data: normalizeMessage(res.data, conversationId, staffId) };
  },

  /**
   * Fetches tickets strictly assigned to authenticated staff member.
   * Falls back to mockData.ts only in dev mode when backend is unavailable/unimplemented.
   */
  async listScopedTickets(
    scopedStaffId?: string
  ): Promise<StaffApiResult<StaffTicket[]>> {
    const res = await staffApiRequest<any>(STAFF_CONFIG.endpoints.staff.tickets);
    if (res.success && res.data) {
      const list = Array.isArray(res.data) ? res.data : res.data.tickets || [];
      return {
        success: true,
        isMockFallback: false,
        data: list.map(normalizeTicket),
      };
    }

    if (isDevMockFallbackEligible(res.error)) {
      const targetStaffId = scopedStaffId || STAFF_PORTAL_PREVIEW_PROFILE.id;
      const scopedTickets = INITIAL_TICKETS.filter(
        (t) => t.assignedAgentId === targetStaffId
      ).map((t) => {
        const ext = STAFF_PORTAL_TICKET_EXTENSIONS[t.id];
        return normalizeTicket({
          ...t,
          investigationNotes: ext?.investigationNotes,
          resolution: ext?.resolution,
          whisperNotes: ext?.whisperNotes || [],
        });
      });

      return {
        success: true,
        isMockFallback: true,
        fallbackReason: res.error?.message,
        data: scopedTickets,
      };
    }

    return { success: false, error: res.error };
  },

  /**
   * Updates ticket status, investigation notes, or resolution.
   */
  async updateTicket(
    ticketId: string,
    updates: {
      status?: TicketStatus;
      investigationNotes?: string;
      resolution?: string;
    }
  ): Promise<StaffApiResult<StaffTicket>> {
    const res = await staffApiRequest<any>(
      `${STAFF_CONFIG.endpoints.staff.tickets}/${ticketId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }
    );
    if (!res.success || !res.data) {
      return { success: false, error: res.error };
    }
    return {
      success: true,
      data: normalizeTicket(res.data),
    };
  },

  /**
   * Adds an authorized `isWhisper` internal note onto a ticket.
   */
  async addTicketWhisperNote(
    ticketId: string,
    content: string
  ): Promise<StaffApiResult<TicketWhisperNote>> {
    return staffApiRequest<TicketWhisperNote>(
      `${STAFF_CONFIG.endpoints.staff.tickets}/${ticketId}/notes`,
      {
        method: 'POST',
        body: JSON.stringify({ content, isWhisper: true }),
      }
    );
  },

  /**
   * Updates staff availability (`ONLINE` | `BUSY` | `AWAY` | `OFFLINE`).
   * Must be confirmed by backend before UI reflects the change.
   */
  async updateAvailability(
    availability: StaffAvailabilityEnum
  ): Promise<
    StaffApiResult<{
      availability: StaffAvailabilityEnum;
      activeChatsCount?: number;
      maxChats?: number;
    }>
  > {
    const res = await staffApiRequest<any>(STAFF_CONFIG.endpoints.staff.availability, {
      method: 'PATCH',
      body: JSON.stringify({ availability }),
    });
    return normalizeAvailabilityResult(res);
  },

  /** GET /api/staff/availability -> { availability, activeChats, maxChats }. */
  async getAvailability(): Promise<
    StaffApiResult<{ availability: StaffAvailabilityEnum; activeChatsCount?: number; maxChats?: number }>
  > {
    const res = await staffApiRequest<any>(STAFF_CONFIG.endpoints.staff.availability);
    return normalizeAvailabilityResult(res);
  },

  /**
   * Fetches approved canned responses for "/" shortcuts in composer.
   * Falls back to mockData.ts only in dev mode when backend is unavailable/unimplemented.
   */
  async listCannedResponses(): Promise<StaffApiResult<CannedResponse[]>> {
    const res = await staffApiRequest<any>(
      STAFF_CONFIG.endpoints.sharedSupport.cannedResponses
    );
    if (res.success && res.data) {
      const items = Array.isArray(res.data) ? res.data : res.data.templates || [];
      return {
        success: true,
        isMockFallback: false,
        data: items,
      };
    }

    if (isDevMockFallbackEligible(res.error)) {
      return {
        success: true,
        isMockFallback: true,
        fallbackReason: res.error?.message,
        data: INITIAL_CANNED_RESPONSES,
      };
    }

    return { success: false, error: res.error };
  },

  /**
   * Fetches notification preferences for staff settings page.
   * Falls back to mockData.ts defaults only in dev mode when backend is unavailable/unimplemented.
   */
  async getNotificationPreferences(): Promise<
    StaffApiResult<StaffNotificationPreferences>
  > {
    const res = await staffApiRequest<StaffNotificationPreferences>(
      STAFF_CONFIG.endpoints.staff.notifications
    );
    if (res.success && res.data) {
      return { ...res, isMockFallback: false };
    }

    if (isDevMockFallbackEligible(res.error)) {
      return {
        success: true,
        isMockFallback: true,
        fallbackReason: res.error?.message,
        data: STAFF_PORTAL_NOTIFICATION_PREFERENCES,
      };
    }

    return { success: false, error: res.error };
  },

  /**
   * Saves notification preferences for staff settings page.
   * Never fakes backend persistence when endpoint fails or is unavailable.
   */
  async updateNotificationPreferences(
    prefs: StaffNotificationPreferences
  ): Promise<StaffApiResult<StaffNotificationPreferences>> {
    return staffApiRequest<StaffNotificationPreferences>(
      STAFF_CONFIG.endpoints.staff.notifications,
      {
        method: 'PATCH',
        body: JSON.stringify(prefs),
      }
    );
  },
};
