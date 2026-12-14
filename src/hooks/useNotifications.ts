import { useCallback, useEffect, useRef, useState } from 'react';
import { BankNotification } from '../types/banking';
import { NotificationService } from '../services/notificationService';

const POLL_MS = 30_000;
const CHANNEL = 'whalesvault:notifications';

export interface NotificationsApi {
  notifications: BankNotification[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  markUnread: (id: string) => Promise<void>;
  /** The Clear button: mark everything currently received as read, keep the rows, then reload from the backend. */
  clearAll: () => Promise<void>;
}

/**
 * Backend-backed notification state for the signed-in customer. Nothing is derived locally: the list and the
 * bell count both come from GET /api/notifications, and every mutation is followed by a reload so two tabs,
 * a refresh and a new session always agree.
 */
export function useNotifications(customerId: string | null, enabled: boolean): NotificationsApi {
  const [notifications, setNotifications] = useState<BankNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const requestSeq = useRef(0);
  const customerRef = useRef<string | null>(customerId);
  customerRef.current = customerId;
  const itemsRef = useRef<BankNotification[]>([]);
  itemsRef.current = notifications;

  const refresh = useCallback(async () => {
    if (!customerRef.current) return;
    const seq = ++requestSeq.current;
    const res = await NotificationService.list();
    // Ignore stale answers (an older request finishing after a newer one, or after sign-out/switch).
    if (seq !== requestSeq.current || !customerRef.current) return;
    if (res.success && res.data) {
      setNotifications(res.data.items);
      setUnreadCount(res.data.unreadCount);
      setError(null);
    } else {
      setError(res.error || 'Unable to load notifications.');
    }
    setLoading(false);
  }, []);

  const ping = useCallback(() => {
    try { channelRef.current?.postMessage({ type: 'changed', customerId: customerRef.current }); } catch { /* ignore */ }
  }, []);

  // Reset when the customer changes or signs out so one customer's list never shows for another.
  useEffect(() => {
    requestSeq.current++;
    setNotifications([]);
    setUnreadCount(0);
    setError(null);
    if (!customerId || !enabled) return;
    setLoading(true);
    void refresh();

    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = (event) => {
        if (event.data?.customerId === customerRef.current) void refresh();
      };
      channelRef.current = channel;
    }
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      channel?.close();
      channelRef.current = null;
    };
  }, [customerId, enabled, refresh]);

  const mutate = useCallback(async (action: () => Promise<{ success: boolean; error?: string }>) => {
    const res = await action();
    if (!res.success) setError(res.error || 'Unable to update notifications.');
    await refresh();   // success or not, show the backend truth
    if (res.success) ping();
  }, [refresh, ping]);

  const markRead = useCallback((id: string) => mutate(() => NotificationService.setRead(id, true)), [mutate]);
  const markUnread = useCallback((id: string) => mutate(() => NotificationService.setRead(id, false)), [mutate]);
  const clearAll = useCallback(() => {
    // asOf = newest item the customer can see, so anything that arrives while this request is in flight stays unread.
    const newest = itemsRef.current.reduce<string | undefined>(
      (max, n) => (n.createdAt && (!max || n.createdAt > max) ? n.createdAt : max), undefined);
    return mutate(() => NotificationService.readAll(newest));
  }, [mutate]);

  return { notifications, unreadCount, loading, error, refresh, markRead, markUnread, clearAll };
}
