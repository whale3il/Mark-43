/**
 * Aureus Wealth - Support & Concierge Service Client
 * Provides typed, production-ready API connection points for the separate
 * Express / Prisma / PostgreSQL / Supabase backend.
 *
 * Architectural rules:
 * - Directs all support queries and mutations to `/api/support/*`.
 * - Live communication (conversations, messages, attachments, receipts, close) never
 *   falls back to mock data. Tickets/dashboard keep their existing mock fallback.
 */

import { apiRequest, ApiResponse } from './apiClient';
import {
  ConversationContext,
  mergeMessages,
  normalizeConversation,
  normalizeMessage,
} from './supportNormalizers';
import {
  SupportAgent,
  SupportConversation,
  SupportMessage,
  SupportTicket,
  CannedResponse,
  SupportAnalytics,
  CustomerProfile,
  StaffAvailability,
  InquiryCategory,
  TicketStatus
} from '../types/support';
import {
  SUPPORT_STAFF_LIST,
  SUPPORT_CUSTOMERS,
  INITIAL_CONVERSATIONS,
  INITIAL_TICKETS,
  INITIAL_CANNED_RESPONSES,
  INITIAL_SUPPORT_ANALYTICS
} from '../data/mockData';

export interface SupportDashboardPayload {
  staffList: SupportAgent[];
  conversations: SupportConversation[];
  tickets: SupportTicket[];
  customers: Record<string, CustomerProfile>;
  cannedResponses: CannedResponse[];
  analytics: SupportAnalytics;
}

export class SupportService {
  /**
   * GET /api/support/dashboard
   * Fetches staff desks, conversations, tickets, customer dossiers, canned templates, and analytics.
   */
  static async getDashboard(): Promise<ApiResponse<SupportDashboardPayload>> {
    const res = await apiRequest<SupportDashboardPayload>('/support/dashboard');
    if (res.success && res.data) {
      return res;
    }

    return {
      success: true,
      data: {
        staffList: SUPPORT_STAFF_LIST,
        conversations: INITIAL_CONVERSATIONS,
        tickets: INITIAL_TICKETS,
        customers: SUPPORT_CUSTOMERS,
        cannedResponses: INITIAL_CANNED_RESPONSES,
        analytics: INITIAL_SUPPORT_ANALYTICS
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Live customer <-> staff communication (Express / Prisma / Ably).
  // No mock success fallbacks: a failed request is reported as failed.
  // ---------------------------------------------------------------------------
static normalizeMessage(
  raw: any,
  conversationId: string,
  viewerId?: string
): SupportMessage {
  return normalizeMessage(raw, conversationId, viewerId, 'CUSTOMER');
}
  static normalizeConversation(raw: any, context: ConversationContext): SupportConversation {
    return normalizeConversation(raw, context);
  }

  /**
   * POST /api/support/conversations. The backend takes no body and decides
   * assignment itself; WAITING (no staff free) is a successful creation.
   */
  static async sendTyping(
  conversationId: string,
  isTyping: boolean
): Promise<void> {
  const result = await apiRequest(
    `/support/conversations/${encodeURIComponent(conversationId)}/typing`,
    {
      method: 'POST',
      body: JSON.stringify({ isTyping }),
    }
  );

  if (!result.success) {
    console.warn('Typing event failed:', result.error);
  }
}

  static async createConversation(payload: {
    customerId: string;
    customerName: string;
    customerTier: string;
    agent?: SupportAgent;
    staffList?: SupportAgent[];
    category: InquiryCategory;
    subject: string;
    initialMessage: string;
  }): Promise<ApiResponse<SupportConversation>> {
    const res = await apiRequest<any>('/support/conversations', { method: 'POST', body: {} });
    if (!res.success || !res.data?.id) return { success: false, error: res.error || 'Could not create conversation.' };
    return {
      success: true,
      message: res.message,
      data: normalizeConversation(res.data, {
        customerId: payload.customerId,
        customerName: payload.customerName,
        customerTier: payload.customerTier,
        staffList: payload.staffList,
        subject: payload.subject,
        category: payload.category,
        viewerId: payload.customerId,
      }),
    };
  }

  static async getConversations(context: ConversationContext & { staffList: SupportAgent[] }): Promise<ApiResponse<SupportConversation[]>> {
    const res = await apiRequest<any[]>('/support/conversations');
    if (!res.success || !Array.isArray(res.data)) return { success: false, error: res.error || 'Could not load conversations.' };
    return { success: true, data: res.data.map((raw) => normalizeConversation(raw, { ...context, viewerId: context.customerId })) };
  }

  static async getMessages(
  conversationId: string,
  viewerId?: string
): Promise<ApiResponse<SupportMessage[]>> {
  const res = await apiRequest<any[]>(
    `/support/conversations/${encodeURIComponent(conversationId)}/messages`
  );

  if (!res.success || !Array.isArray(res.data)) {
    return {
      success: false,
      error: res.error || 'Could not load messages.',
    };
  }

  const messages = res.data.map((raw) =>
    normalizeMessage(
      raw,
      conversationId,
      viewerId,
      'CUSTOMER'
    )
  );

  return {
    success: true,
    data: mergeMessages([], messages),
  };
}

  /** Backend persists, then publishes `message:new` to Ably. Body is exactly `{ content }`. */
  static async sendMessage(conversationId: string, message: Pick<SupportMessage, 'text'>, viewerId?: string): Promise<ApiResponse<SupportMessage>> {
    const res = await apiRequest<any>(`/support/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST',
      body: { content: message.text },
    });
    if (!res.success || !res.data?.id) return { success: false, error: res.error || 'Message was not saved.' };
    return { success: true, data: normalizeMessage(res.data, conversationId, viewerId) };
  }

  /** POST /api/support/conversations/:id/attachments (multipart field `file`). Also used for voice notes. */
  static async uploadAttachment(conversationId: string, file: File | Blob, fileName: string, viewerId?: string): Promise<ApiResponse<SupportMessage>> {
    const form = new FormData();
    form.append('file', file, fileName);
    const res = await apiRequest<any>(`/support/conversations/${encodeURIComponent(conversationId)}/attachments`, {
      method: 'POST',
      body: form,
    });
    if (!res.success || !res.data?.id) return { success: false, error: res.error || 'Attachment was not saved.' };
    return { success: true, data: normalizeMessage(res.data, conversationId, viewerId) };
  }

  /** GET /api/support/attachments/:id/url -> short-lived (60s) signed URL. Fetch on demand; never cache. */
  static async getAttachmentUrl(attachmentId: string): Promise<ApiResponse<{ url: string; fileName: string; mimeType: string }>> {
    const res = await apiRequest<any>(`/support/attachments/${encodeURIComponent(attachmentId)}/url`);
    if (!res.success || !res.data?.url) return { success: false, error: res.error || 'Attachment is unavailable.' };
    return { success: true, data: res.data };
  }

  /** POST /api/support/conversations/:id/typing -> Ably `typing` event. */
  static async setTyping(conversationId: string, isTyping: boolean): Promise<ApiResponse<void>> {
    return apiRequest<void>(`/support/conversations/${encodeURIComponent(conversationId)}/typing`, {
      method: 'POST',
      body: { isTyping },
    });
  }

  /** Receipts. Backend rejects own/unknown ids and >100 ids, so callers pass only other people's messages. */
  static async sendReceipts(conversationId: string, type: 'delivered' | 'read', messageIds: string[]): Promise<ApiResponse<any[]>> {
    const ids = [...new Set(messageIds)].slice(0, 100);
    if (!ids.length) return { success: true, data: [] };
    return apiRequest<any[]>(`/support/conversations/${encodeURIComponent(conversationId)}/receipts/${type}`, {
      method: 'POST',
      body: { messageIds: ids },
    });
  }

  /** PATCH /api/support/conversations/:id/close. 409 (already closed) is treated as closed. */
  static async closeConversation(conversationId: string): Promise<ApiResponse<{ alreadyClosed?: boolean }>> {
    const res = await apiRequest<any>(`/support/conversations/${encodeURIComponent(conversationId)}/close`, { method: 'PATCH' });
    if (res.success) return { success: true, data: {} };
    if (typeof res.error === 'object' && res.error?.status === 409) return { success: true, data: { alreadyClosed: true } };
    return { success: false, error: res.error };
  }

  /**
   * POST /api/support/tickets
   */
  static async createTicket(
    payload: Omit<SupportTicket, 'id' | 'createdAt' | 'updatedAt' | 'status'>
  ): Promise<ApiResponse<SupportTicket>> {
    const res = await apiRequest<SupportTicket>('/support/tickets', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    if (res.success && res.data) return res;

    const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const fallbackTicket: SupportTicket = {
      ...payload,
      id: `TKT-${Math.floor(8000 + Math.random() * 2000)}-FED`,
      status: 'In Review',
      createdAt: nowStr,
      updatedAt: nowStr
    };
    return { success: true, data: fallbackTicket };
  }

  /**
   * PATCH /api/support/tickets/:id
   */
  static async updateTicketStatus(
    ticketId: string,
    status: TicketStatus
  ): Promise<ApiResponse<{ id: string; status: TicketStatus }>> {
    const res = await apiRequest<{ id: string; status: TicketStatus }>(`/support/tickets/${ticketId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    });

    if (res.success && res.data) return res;
    return { success: true, data: { id: ticketId, status } };
  }

  /**
   * POST /api/support/canned-responses
   */
  // static async addCannedResponse(
  //   template: Omit<CannedResponse, 'id'>
  // ): Promise<ApiResponse<CannedResponse>> {
  //   const res = await apiRequest<CannedResponse>('/support/canned-responses', {
  //     method: 'POST',
  //     body: JSON.stringify(template)
  //   });

  //   if (res.success && res.data) return res;
  //   return {
  //     success: true,
  //     data: { ...template, id: `canned-${Date.now()}` }
  //   };
  // }

  /**
   * DELETE /api/support/canned-responses/:id
   */
  // static async deleteCannedResponse(templateId: string): Promise<ApiResponse<void>> {
  //   const res = await apiRequest<void>(`/support/canned-responses/${templateId}`, {
  //     method: 'DELETE'
  //   });
  //   if (res.success) return res;
  //   return { success: true };
  // }
}
