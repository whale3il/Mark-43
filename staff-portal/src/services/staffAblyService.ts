import { STAFF_CONFIG } from '../config/staffConfig';
import {
  ConversationRealtime,
  type AblyPresenceMember,
  type ReceiptPayload,
  type RealtimeState,
} from '@/src/services/ablyService';
import { normalizeMessage } from '@/src/services/supportNormalizers';
import { staffPortalService } from './staffPortalService';
import type { StaffAvailabilityEnum, StaffChatMessage } from '../types/staff.types';

export type RealtimeConnectionStatus = RealtimeState;

export interface ConversationHandlers {
  /** Message already persisted by Express and broadcast as `message:new`. */
  onMessageNew?: (message: StaffChatMessage) => void;
  onTyping?: (userId: string, isTyping: boolean) => void;
  onReceipt?: (payload: ReceiptPayload) => void;
  onPresence?: (members: AblyPresenceMember[]) => void;
  /** Per-conversation connection state; callers poll over REST while this is not 'connected'. */
  onState?: (state: RealtimeState, detail?: string) => void;
  /** conversation:closed pushed by the backend when either side closes the conversation. */
  onEvent?: (name: string, data: any) => void;
  /** Reconnected / channel re-attached without continuity: re-fetch history over REST. */
  onResync?: () => void;
}

/**
 * Staff realtime, aligned with the Express/Ably contract:
 *  - one single-channel, token-scoped connection per assigned conversation
 *    (token: GET /api/ably/token?conversationId=<uuid>; channel: support:conv-{id});
 *  - subscribe + presence only. Messages, typing and receipts are written through REST.
 *  - NO global staff channel exists on the backend. New assignments and closures are found by
 *    periodically refreshing GET /api/staff/conversations (see StaffApp).
 */
class StaffAblyService {
  private activeStaffId: string | null = null;
  private status: RealtimeConnectionStatus = 'idle';
  private statusDetail: string | undefined;
  private rooms = new Map<string, { rt: ConversationRealtime; state: RealtimeState; detail?: string }>();
  private statusListeners = new Set<(status: RealtimeConnectionStatus, detail?: string) => void>();
  private lastTypingSent = new Map<string, { at: number; on: boolean }>();

  public getStatus(): RealtimeConnectionStatus {
    return this.status;
  }

  public getStaffId(): string | null {
    return this.activeStaffId;
  }

  public onStatusChange(handler: (status: RealtimeConnectionStatus, detail?: string) => void): () => void {
    this.statusListeners.add(handler);
    handler(this.status, this.statusDetail);
    return () => {
      this.statusListeners.delete(handler);
    };
  }

  private recompute() {
    const states = [...this.rooms.values()];
    let next: RealtimeConnectionStatus = 'idle';
    let detail: string | undefined;
    if (states.length) {
      const bad = states.find((r) => r.state === 'unavailable');
      if (states.every((r) => r.state === 'connected')) next = 'connected';
      else if (states.some((r) => r.state === 'connecting' || r.state === 'idle')) next = 'connecting';
      else if (bad) {
        next = 'unavailable';
        detail = `${bad.detail || 'Live updates unavailable.'} Refreshing automatically instead.`;
      } else next = 'disconnected';
    }
    if (next === this.status && detail === this.statusDetail) return;
    this.status = next;
    this.statusDetail = detail;
    this.statusListeners.forEach((cb) => cb(next, detail));
  }

  /** Records the authenticated identity. Connections are opened per conversation by watchConversations. */
  public connect(staffId: string): void {
    if (this.activeStaffId && this.activeStaffId !== staffId) this.disconnect();
    this.activeStaffId = staffId;
  }

  /**
   * Make the set of live connections match `conversationIds` (open, assigned conversations).
   * Connections for conversations that left the set are closed; existing ones are untouched, so
   * every assigned customer is handled independently.
   */
  public watchConversations(
    conversationIds: string[],
    staffMember: { id: string; name: string; availability: StaffAvailabilityEnum },
    handlersFor: (conversationId: string) => ConversationHandlers
  ): void {
    if (!this.activeStaffId || staffMember.id !== this.activeStaffId) return;
    const wanted = new Set(conversationIds);

    for (const [id, room] of [...this.rooms]) {
      if (!wanted.has(id)) {
        room.rt.stop();
        this.rooms.delete(id);
        this.lastTypingSent.delete(id);
      }
    }

    for (const id of wanted) {
      if (this.rooms.has(id)) continue;
      const handlers = handlersFor(id);
      const entry: { rt: ConversationRealtime; state: RealtimeState; detail?: string } = {
        rt: null as unknown as ConversationRealtime,
        state: 'connecting',
      };
      entry.rt = new ConversationRealtime({
        conversationId: id,
        tokenUrl: `${STAFF_CONFIG.apiBaseUrl}${STAFF_CONFIG.endpoints.ably.token}`,
        portal: 'staff',
        extraEvents: ['conversation:closed'],
        onEvent: (name, data) => handlers.onEvent?.(name, data),
        presence: { name: staffMember.name, role: 'agent', status: staffMember.availability.toLowerCase() as AblyPresenceMember['data']['status'] },
        onMessage: (raw) => handlers.onMessageNew?.(normalizeMessage(raw, id, this.activeStaffId || undefined) as StaffChatMessage),
        onTyping: (userId, isTyping) => {
          if (userId !== this.activeStaffId) handlers.onTyping?.(userId, isTyping);
        },
        onReceipt: (p) => handlers.onReceipt?.(p),
        onPresence: (m) => handlers.onPresence?.(m),
        onResync: () => handlers.onResync?.(),
        onState: (state, detail) => {
          entry.state = state;
          entry.detail = detail;
          handlers.onState?.(state, detail);
          this.recompute();
        },
      });
      this.rooms.set(id, entry);
      entry.rt.start();
    }
    this.recompute();
  }

  public getRoomState(conversationId: string): RealtimeState {
    return this.rooms.get(conversationId)?.state ?? 'idle';
  }

  /** Typing is sent through Express (POST .../typing); Ably only fans it out. Throttled. */
  public async publishTyping(conversationId: string, staffId: string, _name: string, isTyping: boolean): Promise<void> {
    if (staffId !== this.activeStaffId) return;
    const now = Date.now();
    const last = this.lastTypingSent.get(conversationId) ?? { at: 0, on: false };
    if (isTyping && last.on && now - last.at < 2500) return;
    if (!isTyping && !last.on) return;
    this.lastTypingSent.set(conversationId, { at: now, on: isTyping });
    await staffPortalService.setTyping(conversationId, isTyping);
  }

  public disconnect(): void {
    this.rooms.forEach((r) => r.rt.stop());
    this.rooms.clear();
    this.lastTypingSent.clear();
    this.activeStaffId = null;
    this.status = 'idle';
    this.statusDetail = undefined;
    this.statusListeners.forEach((cb) => cb('idle'));
  }
}

export const staffAblyService = new StaffAblyService();
