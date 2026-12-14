import { BankNotification } from '../types/banking';
import { apiRequest } from './apiClient';

/** Item shape of GET /api/notifications (backend: notification.service.ts NotificationDto). */
export interface NotificationApiItem {
  id: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
  sourceType: string | null;
  sourceId: string | null;
  contextId: string | null;
}

export interface NotificationPage {
  items: BankNotification[];
  unreadCount: number;
  nextCursor: string | null;
}

const KNOWN_TYPES = ['security', 'transaction', 'yield', 'system', 'welcome_credit', 'incoming_money', 'support_reply'] as const;

export function formatNotificationTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const seconds = Math.round((now.getTime() - date.getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function toBankNotification(item: NotificationApiItem, now: Date = new Date()): BankNotification {
  const type = (KNOWN_TYPES as readonly string[]).includes(item.type) ? (item.type as BankNotification['type']) : 'system';
  return {
    id: item.id,
    title: item.title,
    message: item.message,
    timestamp: formatNotificationTime(item.createdAt, now),
    read: item.read,
    type,
    createdAt: item.createdAt,
    sourceType: item.sourceType,
    sourceId: item.sourceId,
    contextId: item.contextId,
  };
}

function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message?: string }).message || fallback);
  return fallback;
}

export class NotificationService {
  /** GET /api/notifications - the list and the authoritative unread count come from the backend. */
  static async list(limit = 30): Promise<{ success: boolean; data?: NotificationPage; error?: string }> {
    const res = await apiRequest<{ items: NotificationApiItem[]; unreadCount: number; nextCursor: string | null }>(
      `/notifications?limit=${limit}`
    );
    if (!res.success || !res.data) return { success: false, error: errorMessage(res.error, 'Unable to load notifications.') };
    const now = new Date();
    return {
      success: true,
      data: {
        items: (res.data.items ?? []).map((i) => toBankNotification(i, now)),
        unreadCount: Number(res.data.unreadCount) || 0,
        nextCursor: res.data.nextCursor ?? null,
      },
    };
  }

  /** GET /api/notifications/unread-count */
  static async unreadCount(): Promise<{ success: boolean; unreadCount?: number }> {
    const res = await apiRequest<{ unreadCount: number }>('/notifications/unread-count');
    return res.success && res.data ? { success: true, unreadCount: Number(res.data.unreadCount) || 0 } : { success: false };
  }

  /** POST /api/notifications/:id/read | /unread */
  static async setRead(id: string, read: boolean): Promise<{ success: boolean; error?: string }> {
    const res = await apiRequest<unknown>(`/notifications/${encodeURIComponent(id)}/${read ? 'read' : 'unread'}`, { method: 'POST' });
    return res.success ? { success: true } : { success: false, error: errorMessage(res.error, 'Unable to update the notification.') };
  }

  /**
   * POST /api/notifications/read-all - the Clear button. Marks everything the customer has already received
   * (up to `asOf`, the newest item currently shown) as read and keeps it in the list.
   */
  static async readAll(asOf?: string): Promise<{ success: boolean; error?: string }> {
    const res = await apiRequest<unknown>('/notifications/read-all', { method: 'POST', body: asOf ? { asOf } : {} });
    return res.success ? { success: true } : { success: false, error: errorMessage(res.error, 'Unable to clear notifications.') };
  }
}
