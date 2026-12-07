/**
 * WhalesVault - Ably realtime layer (subscribe-only; the backend is the only publisher).
 *
 * Backend contract (see Express `ablyController`):
 *   - Token:   GET {API}/ably/token?conversationId=<uuid>   (cookie-authenticated, credentials: include)
 *   - Channel: support:conv-{conversationId}  -> capability: subscribe + presence ONLY
 *   - Events:  message:new | typing {userId,isTyping} | message:receipt {conversationId,userId,type,receipts[]}
 *   - Typing / receipts / messages are sent through REST; the browser never publishes to Ably.
 *
 * Because every token is scoped to ONE channel, each conversation gets its own Realtime client.
 * There is no in-browser loopback broker: if Ably is unreachable the state is reported honestly
 * and callers fall back to REST refresh.
 */
import * as Ably from 'ably';
import { buildApiUrl } from './apiClient';
import { StaffAvailability, SupportMessage } from '../types/support';
import { normalizeMessage } from './supportNormalizers';

export interface AblyPresenceMember {
  clientId: string;
  data: {
    name: string;
    role: 'customer' | 'agent' | 'admin';
    status: StaffAvailability;
    avatarUrl?: string;
  };
}

export type RealtimeState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'unavailable';

export interface ReceiptPayload {
  conversationId: string;
  userId: string;
  type: 'delivered' | 'read';
  receipts: Array<{ messageId: string; userId: string; deliveredAt?: string | null; readAt?: string | null }>;
}

export type AblyMessageHandler = (message: SupportMessage, raw: any) => void;
export type AblyTypingHandler = (userId: string, isTyping: boolean) => void;
export type AblyPresenceHandler = (presence: AblyPresenceMember[]) => void;
export type AblyReceiptHandler = (payload: ReceiptPayload) => void;
export type AblyStateHandler = (state: RealtimeState, detail?: string) => void;

export const supportChannelName = (conversationId: string) => `support:conv-${conversationId}`;

export interface ConversationRealtimeOptions {
  /** Conversation id, or a label such as "inbox" when `channelName` is given. */
  conversationId: string;
  /** Full URL of the token endpoint WITHOUT the query string. */
  tokenUrl: string;
  /** Which session the token request is made for (see X-WhalesVault-Portal on the backend). */
  portal?: 'customer' | 'staff';
  /** Override the channel (per-user inbox). Defaults to support:conv-{conversationId}. */
  channelName?: string;
  /** Override the token query string. Defaults to conversationId=<id>. */
  tokenQuery?: string;
  /** Extra events to subscribe to, delivered through onEvent (call:*, conversation:*). */
  extraEvents?: string[];
  onEvent?: (name: string, data: any) => void;
  /** Current user's presence payload. Omit to watch without entering presence. */
  presence?: AblyPresenceMember['data'];
  onMessage?: (raw: any) => void;
  onTyping?: AblyTypingHandler;
  onReceipt?: AblyReceiptHandler;
  onPresence?: AblyPresenceHandler;
  onState?: AblyStateHandler;
  /** Called after a reconnect/non-resumed re-attach: caller should re-sync history over REST. */
  onResync?: () => void;
}

/** One authenticated, single-channel realtime connection. */
export class ConversationRealtime {
  private client: Ably.Realtime | null = null;
  private channel: Ably.RealtimeChannel | null = null;
  private stopped = false;
  private everConnected = false;
  private state: RealtimeState = 'idle';

  constructor(private readonly opts: ConversationRealtimeOptions) {}

  getState(): RealtimeState {
    return this.state;
  }

  private setState(next: RealtimeState, detail?: string) {
    if (this.stopped && next !== 'idle') return;
    this.state = next;
    this.opts.onState?.(next, detail);
  }

  start(): void {
    if (this.client || this.stopped || typeof window === 'undefined') return;
    const { conversationId, tokenUrl } = this.opts;
    this.setState('connecting');

    const client = new Ably.Realtime({
      authCallback: (_params, callback) => {
        const query = this.opts.tokenQuery ?? `conversationId=${encodeURIComponent(conversationId)}`;
        const url = `${tokenUrl}?${query}`;
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (this.opts.portal) headers['X-WhalesVault-Portal'] = this.opts.portal;
        fetch(url, { method: 'GET', credentials: 'include', headers })
          .then(async (res) => {
            if (!res.ok) {
              const fatal = res.status === 401 || res.status === 403 || res.status === 400;
              const err = new Error(`Realtime authorization failed (${res.status}).`);
              (err as Error & { fatal?: boolean }).fatal = fatal;
              throw err;
            }
            const body = await res.json();
            const token = body?.data ?? body?.tokenRequest ?? body;
            if (!token) throw new Error('Empty realtime token response.');
            callback(null, token);
          })
          .catch((err: Error & { fatal?: boolean }) => {
            callback(err.message, null);
            if (err.fatal) {
              // Do not hammer the token endpoint when the session is not allowed.
              this.setState('unavailable', err.message);
              queueMicrotask(() => this.client?.close());
            } else {
              this.setState('disconnected', err.message);
            }
          });
      },
    });
    this.client = client;

    client.connection.on('connected', () => {
      const resync = this.everConnected;
      this.everConnected = true;
      this.setState('connected');
      if (resync) this.opts.onResync?.();
    });
    client.connection.on('connecting', () => this.setState('connecting'));
    client.connection.on('disconnected', () => this.setState('disconnected'));
    client.connection.on('suspended', () => this.setState('disconnected', 'Connection suspended; retrying.'));
    client.connection.on('failed', (c) => this.setState('unavailable', c?.reason?.message || 'Realtime connection failed.'));

    const channel = client.channels.get(this.opts.channelName ?? supportChannelName(conversationId));
    this.channel = channel;

    channel.on('attached', (change) => {
      if (change && change.resumed === false && this.everConnected) this.opts.onResync?.();
    });

    const guard = <T,>(fn: (d: T) => void) => (msg: Ably.Message) => {
      if (!this.stopped) fn(msg.data as T);
    };

    channel.subscribe('message:new', guard<any>((d) => d?.id && this.opts.onMessage?.(d)));
    channel.subscribe('typing', guard<any>((d) => {
      if (d?.userId && typeof d.isTyping === 'boolean') this.opts.onTyping?.(d.userId, d.isTyping);
    }));
    channel.subscribe('message:receipt', guard<ReceiptPayload>((d) => {
      if (d && Array.isArray(d.receipts)) this.opts.onReceipt?.(d);
    }));

    for (const name of this.opts.extraEvents ?? []) {
      channel.subscribe(name, (msg: Ably.Message) => {
        if (!this.stopped) this.opts.onEvent?.(name, msg.data);
      });
    }

    if (this.opts.onPresence || this.opts.presence) {
      const refresh = async () => {
        try {
          const members = await channel.presence.get();
          if (this.stopped) return;
          this.opts.onPresence?.(
            members.map((m) => ({
              clientId: m.clientId,
              data: (m.data as AblyPresenceMember['data']) ?? { name: m.clientId, role: 'customer', status: 'online' },
            }))
          );
        } catch {
          /* presence is best-effort */
        }
      };
      void channel.presence.subscribe(() => void refresh()).then(async () => {
        if (this.stopped) return;
        if (this.opts.presence) await channel.presence.enter(this.opts.presence);
        await refresh();
      }).catch(() => {});
    }
  }

  /** Enter (or update) presence on an already-started connection. */
  async enter(data: AblyPresenceMember['data']): Promise<void> {
    (this.opts as { presence?: AblyPresenceMember['data'] }).presence = data;
    try {
      await this.channel?.presence.enter(data);
    } catch {
      /* presence is best-effort */
    }
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const { channel, client } = this;
    this.channel = null;
    this.client = null;
    try {
      if (channel && this.opts.presence && client?.connection.state === 'connected') {
        void channel.presence.leave().catch(() => {});
      }
      channel?.unsubscribe();
      client?.close();
    } catch {
      /* already closed */
    }
    this.state = 'idle';
  }
}

/** Customer-side facade with the same method names the SupportView already uses. */
interface Room {
  rt: ConversationRealtime;
  messages: Set<AblyMessageHandler>;
  typing: Set<AblyTypingHandler>;
  receipts: Set<AblyReceiptHandler>;
  presence: Set<AblyPresenceHandler>;
  states: Set<AblyStateHandler>;
  resync: Set<() => void>;
  events: Set<(name: string, data: any) => void>;
  lastPresence: AblyPresenceMember[];
  state: RealtimeState;
  selfPresence?: AblyPresenceMember['data'];
}

class AblySupportService {
  private rooms = new Map<string, Room>();
  private viewerId = '';

  /** Set once after sign-in so own-message status derivation is correct. */
  public setViewer(userId: string) {
    this.viewerId = userId;
  }

  private ensure(conversationId: string, presence?: AblyPresenceMember['data']): Room {
    const existing = this.rooms.get(conversationId);
    if (existing) return existing;
    const room: Room = {
      messages: new Set(), typing: new Set(), receipts: new Set(), presence: new Set(),
      states: new Set(), resync: new Set(), events: new Set(), lastPresence: [], state: 'idle', selfPresence: presence,
      rt: null as unknown as ConversationRealtime,
    };
    room.rt = new ConversationRealtime({
      conversationId,
      tokenUrl: buildApiUrl('/ably/token'),
      portal: 'customer',
      extraEvents: ['conversation:closed', 'conversation:assigned'],
      onEvent: (name, data) => room.events.forEach((h) => h(name, data)),
      presence,
      onMessage: (raw) => {
        const msg = normalizeMessage(raw, conversationId, this.viewerId);
        room.messages.forEach((h) => h(msg, raw));
      },
      onTyping: (u, t) => room.typing.forEach((h) => h(u, t)),
      onReceipt: (p) => room.receipts.forEach((h) => h(p)),
      onPresence: (m) => { room.lastPresence = m; room.presence.forEach((h) => h(m)); },
      onState: (s, d) => { room.state = s; room.states.forEach((h) => h(s, d)); },
      onResync: () => room.resync.forEach((h) => h()),
    });
    this.rooms.set(conversationId, room);
    room.rt.start();
    return room;
  }

  private release(conversationId: string) {
    const room = this.rooms.get(conversationId);
    if (!room) return;
    const count = room.messages.size + room.typing.size + room.receipts.size + room.presence.size + room.states.size + room.resync.size + room.events.size;
    if (count === 0 && !room.selfPresence) {
      room.rt.stop();
      this.rooms.delete(conversationId);
    }
  }

  private sub<T>(conversationId: string, pick: (r: Room) => Set<T>, handler: T): () => void {
    const room = this.ensure(conversationId);
    pick(room).add(handler);
    return () => {
      pick(room).delete(handler);
      this.release(conversationId);
    };
  }

  public subscribeToMessages(conversationId: string, handler: AblyMessageHandler) {
    return this.sub(conversationId, (r) => r.messages, handler);
  }
  public subscribeToTyping(conversationId: string, handler: AblyTypingHandler) {
    return this.sub(conversationId, (r) => r.typing, handler);
  }
  public subscribeToReceipts(conversationId: string, handler: AblyReceiptHandler) {
    return this.sub(conversationId, (r) => r.receipts, handler);
  }
  public subscribeToState(conversationId: string, handler: AblyStateHandler) {
    const room = this.ensure(conversationId);
    handler(room.state);
    return this.sub(conversationId, (r) => r.states, handler);
  }
  /** Fires after a reconnect so the caller can re-fetch history (Ably token has no `history` capability). */
  public onResync(conversationId: string, handler: () => void) {
    return this.sub(conversationId, (r) => r.resync, handler);
  }
  /** `conversation:closed` / `conversation:assigned` pushed on the conversation channel. */
  public subscribeToEvents(conversationId: string, handler: (name: string, data: any) => void) {
    return this.sub(conversationId, (r) => r.events, handler);
  }
  public subscribeToPresence(conversationId: string, handler: AblyPresenceHandler) {
    const room = this.ensure(conversationId);
    handler(room.lastPresence);
    return this.sub(conversationId, (r) => r.presence, handler);
  }

  /** Enter presence for this conversation. Returns a leave function. */
  public enterPresence(conversationId: string, member: AblyPresenceMember): () => void {
    const room = this.ensure(conversationId);
    if (!room.selfPresence) {
      room.selfPresence = member.data;
      void room.rt.enter(member.data);
    }
    return () => {
      const room = this.rooms.get(conversationId);
      if (!room) return;
      room.selfPresence = undefined;
      this.release(conversationId);
    };
  }

  public getState(conversationId: string): RealtimeState {
    return this.rooms.get(conversationId)?.state ?? 'idle';
  }

  public disconnectAll() {
    this.rooms.forEach((r) => r.rt.stop());
    this.rooms.clear();
  }
}

export const ablyService = new AblySupportService();

/**
 * Private per-user inbox (token scope=inbox). Delivers assignment, closure, new-message and call
 * events for conversations the user is NOT currently viewing. One connection per signed-in user.
 */
export function createInboxRealtime(opts: {
  userId: string;
  tokenUrl: string;
  portal: 'customer' | 'staff';
  onEvent: (name: string, data: any) => void;
  onState?: AblyStateHandler;
  onResync?: () => void;
}): ConversationRealtime {
  return new ConversationRealtime({
    conversationId: 'inbox',
    tokenUrl: opts.tokenUrl,
    tokenQuery: 'scope=inbox',
    portal: opts.portal,
    channelName: `inbox:user-${opts.userId}`,
    extraEvents: [
      'conversation:assigned',
      'conversation:updated',
      'conversation:closed',
      'conversation:message',
      'call:incoming',
      'call:accepted',
      'call:rejected',
      'call:ended',
      'call:signal',
    ],
    onEvent: opts.onEvent,
    onState: opts.onState,
    onResync: opts.onResync,
  });
}
