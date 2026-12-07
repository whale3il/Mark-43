/**
 * Pure normalizers: backend Prisma records -> existing frontend support types.
 * Shared by the customer and staff services so both portals read the same shapes.
 */
import type {
  SupportAgent,
  SupportAttachment,
  SupportConversation,
  SupportMessage,
  VoiceNoteData,
} from '../types/support';

export type BackendUser = {
  id?: string;
  firstName?: string;
  lastName?: string;
  role?: 'CUSTOMER' | 'STAFF' | 'ADMIN' | string;
  clientTier?: string;
};

export type ViewerRole = 'CUSTOMER' | 'STAFF';

export function formatClock(iso?: string | Date | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const fullName = (u?: BackendUser | null): string =>
  [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim();

const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

/**
 * Voice notes are uploaded as `voice-note-<seconds>s.<ext>`.
 * The backend stores no duration.
 */
export function voiceFileName(seconds: number, mime: string): string {
  const ext = mime.includes('ogg')
    ? 'ogg'
    : mime.includes('mp4')
      ? 'm4a'
      : 'webm';

  return `voice-note-${Math.max(1, Math.round(seconds))}s.${ext}`;
}

function parseVoiceSeconds(fileName: string): number {
  const m = /^voice-note-(\d+)s\./i.exec(fileName || '');
  return m ? Number(m[1]) : 0;
}

export function normalizeAttachment(
  raw: any
): {
  attachment?: SupportAttachment;
  voiceNote?: VoiceNoteData;
} {
  if (!raw?.id) return {};

  const mime = String(raw.mimeType || '').toLowerCase();

  if (mime.startsWith('audio/')) {
    return {
      voiceNote: {
        attachmentId: String(raw.id),
        mimeType: mime,
        durationSeconds: parseVoiceSeconds(String(raw.fileName || '')),
      },
    };
  }

  return {
    attachment: {
      id: String(raw.id),
      name: String(raw.fileName || 'Attachment'),
      size: formatBytes(Number(raw.fileSize)),
      type:
        mime === 'application/pdf'
          ? 'pdf'
          : mime.startsWith('image/')
            ? 'image'
            : 'document',
      mimeType: mime,
    },
  };
}

/**
 * Delivery status of a message I sent, derived from receipts written by others.
 * Receipts of the author are ignored. Never reports less than 'sent'.
 */
export function deriveStatus(
  raw: any,
  myUserId?: string
): SupportMessage['status'] {
  const receipts: any[] = Array.isArray(raw?.receipts)
    ? raw.receipts
    : [];

  const others = receipts.filter(
    (r) => r?.userId && r.userId !== raw?.senderId
  );

  if (others.some((r) => r.readAt)) return 'read';

  if (others.some((r) => r.deliveredAt || r.readAt)) {
    return 'delivered';
  }

  return myUserId && raw?.senderId !== myUserId
    ? 'delivered'
    : 'sent';
}

/**
 * Normalize messages received through the backend or Ably.
 *
 * Prefer the sender role supplied by the backend.
 * When that role is unavailable, identify the sender using the
 * authenticated viewer's UUID and role.
 *
 * The fallback applies to customer/staff conversations only.
 * Explicit system messages remain system messages.
 */
export function normalizeMessage(
  raw: any,
  conversationId: string,
  myUserId?: string,
  viewerRole?: ViewerRole
): SupportMessage {
  const senderId = raw?.senderId
    ? String(raw.senderId)
    : undefined;

  const explicitRole = raw?.sender?.role ?? raw?.senderRole;

  let role: string | undefined = explicitRole;

  if (
    !role &&
    senderId &&
    myUserId &&
    viewerRole
  ) {
    const isOwnMessage = senderId === myUserId;

    role = isOwnMessage
      ? viewerRole
      : viewerRole === 'CUSTOMER'
        ? 'STAFF'
        : 'CUSTOMER';
  }

  const att = Array.isArray(raw?.attachments)
    ? normalizeAttachment(raw.attachments[0])
    : {};

  const deleted = Boolean(raw?.deletedAt);

  return {
    id: String(raw?.id || ''),

    conversationId: String(
      raw?.conversationId || conversationId
    ),

    sender:
      role === 'CUSTOMER'
        ? 'customer'
        : role === 'STAFF'
          ? 'agent'
          : 'system',

    senderId,

    text: deleted
      ? ''
      : String(raw?.content ?? ''),

    timestamp: formatClock(raw?.createdAt),

    createdAt: raw?.createdAt
      ? String(raw.createdAt)
      : undefined,

    status: deriveStatus(raw, myUserId),

    agentId:
      role === 'STAFF'
        ? senderId
        : undefined,

    agentName:
      role === 'STAFF'
        ? fullName(raw?.sender) || undefined
        : undefined,

    attachment: att.attachment,
    voiceNote: att.voiceNote,
  };
}

const sortKey = (m: SupportMessage) => m.createdAt || '';

/**
 * Idempotent upsert + chronological order.
 * Never downgrades delivery status.
 *
 * Preserve a previously identified sender when a later event
 * for the same message lacks sender-role metadata.
 */
export function mergeMessages(
  list: SupportMessage[],
  incoming: SupportMessage[]
): SupportMessage[] {
  const rank = {
    sent: 0,
    delivered: 1,
    read: 2,
  } as const;

  const byId = new Map<string, SupportMessage>();

  for (const m of list) {
    byId.set(m.id, m);
  }

  for (const m of incoming) {
    const prev = byId.get(m.id);

    if (!prev) {
      byId.set(m.id, m);
      continue;
    }

    const status =
      rank[m.status] >= rank[prev.status]
        ? m.status
        : prev.status;

    const sender =
      m.sender === 'system' &&
      prev.sender !== 'system' &&
      m.senderId === prev.senderId
        ? prev.sender
        : m.sender;

    byId.set(m.id, {
      ...prev,
      ...m,
      sender,
      status,
      pending: false,
    });
  }

  return [...byId.values()].sort((a, b) =>
    sortKey(a) === sortKey(b)
      ? a.id.localeCompare(b.id)
      : sortKey(a) < sortKey(b)
        ? -1
        : 1
  );
}

export function applyReceipts(
  list: SupportMessage[],
  receipts: Array<{
    messageId: string;
    userId: string;
    deliveredAt?: string | null;
    readAt?: string | null;
  }>,
  myUserId?: string
): SupportMessage[] {
  const map = new Map<string, SupportMessage['status']>();

  for (const r of receipts) {
    if (!r?.messageId || r.userId === myUserId) continue;

    const next = r.readAt
      ? 'read'
      : r.deliveredAt
        ? 'delivered'
        : 'sent';

    const cur = map.get(r.messageId);

    if (
      !cur ||
      next === 'read' ||
      (next === 'delivered' && cur === 'sent')
    ) {
      map.set(r.messageId, next);
    }
  }

  if (!map.size) return list;

  const rank = {
    sent: 0,
    delivered: 1,
    read: 2,
  } as const;

  return list.map((m) => {
    const s = map.get(m.id);

    return s && rank[s] > rank[m.status]
      ? { ...m, status: s }
      : m;
  });
}

export const conversationStatus = (
  s?: string
): SupportConversation['status'] =>
  s === 'CLOSED'
    ? 'resolved'
    : s === 'ACTIVE' || s === 'ASSIGNED'
      ? 'active'
      : 'pending';

const WAITING_AGENT = (): SupportAgent => ({
  id: '',
  name: 'Waiting for available specialist',
  initials: '…',
  role: 'Support Specialist',
  department: 'Private Wealth',
  specialization: '',
  status: 'offline',
  responseTime: '—',
  license: '',
  office: '',
  directPhone: '',
  email: '',
  activeConversationsCount: 0,
  availabilityLabel: 'WAITING',
});

export interface ConversationContext {
  customerId: string;
  customerName: string;
  customerTier: string;
  staffList?: SupportAgent[];
  subject?: string;
  category?: SupportConversation['category'];

  /** Authenticated viewer's UUID */
  viewerId?: string;

  /** Authenticated viewer's role */
  viewerRole?: ViewerRole;
}

/**
 * Works for both:
 * /support/conversations
 * /staff/conversations
 */
export function normalizeConversation(
  raw: any,
  ctx: ConversationContext
): SupportConversation {
  const participants: any[] = Array.isArray(raw?.participants)
    ? raw.participants
    : [];

  const customerP = participants.find(
    (p) => p?.user?.role === 'CUSTOMER'
  );

  const staffP = participants.find(
    (p) => p?.user?.role === 'STAFF'
  );

  const assignedId: string =
    raw?.assignedStaffId ||
    staffP?.userId ||
    '';

  const dir = ctx.staffList?.find(
    (s) => s.id === assignedId
  );

  const staffName = fullName(staffP?.user);

  const agent: SupportAgent = dir
    ? dir
    : assignedId
      ? {
          ...WAITING_AGENT(),
          id: assignedId,
          name: staffName || 'Assigned specialist',
          initials: initialsOf(staffName) || 'SS',
          status: 'online',
          availabilityLabel: 'ASSIGNED',
        }
      : WAITING_AGENT();

  const messages = (
    Array.isArray(raw?.messages)
      ? raw.messages
      : []
  ).map((m: any) =>
    normalizeMessage(
      m,
      String(raw?.id),
      ctx.viewerId,
      ctx.viewerRole
    )
  );

  const last = messages[messages.length - 1];

  const status = conversationStatus(raw?.status);

  return {
    id: String(raw?.id || ''),

    customerId: String(
      customerP?.userId || ctx.customerId
    ),

    customerName: customerP?.user
      ? fullName(customerP.user) || ctx.customerName
      : ctx.customerName,

    customerTier:
      customerP?.user?.clientTier ||
      ctx.customerTier,

    agent,

    assignedStaffId: assignedId || undefined,

    subject: ctx.subject || 'Support inquiry',

    category: ctx.category || 'General Support',

    department: agent.department,

    status,

    messages,

    lastMessage:
      last?.text ||
      last?.attachment?.name ||
      (last?.voiceNote ? 'Voice note' : '') ||
      (status === 'pending'
        ? 'Waiting for an available specialist'
        : 'Conversation opened'),

    lastMessageTimestamp:
      last?.timestamp ||
      formatClock(raw?.createdAt),

    unreadCount: Math.max(
      0,
      Number(raw?.unreadCount) || 0
    ),

    createdAt: raw?.createdAt,

    closedAt: raw?.closedAt || undefined,

    messageCount:
      typeof raw?._count?.messages === 'number'
        ? raw._count.messages
        : undefined,

    historyLoaded: false,
  };
}

// /**
//  * Pure normalizers: backend Prisma records -> existing frontend support types.
//  * Shared by the customer and staff services so both portals read the same shapes.
//  */
// import type {
//   SupportAgent,
//   SupportAttachment,
//   SupportConversation,
//   SupportMessage,
//   VoiceNoteData,
// } from '../types/support';

// export type BackendUser = {
//   id?: string;
//   firstName?: string;
//   lastName?: string;
//   role?: 'CUSTOMER' | 'STAFF' | 'ADMIN' | string;
//   clientTier?: string;
// };

// export function formatClock(iso?: string | Date | null): string {
//   if (!iso) return '';
//   const d = new Date(iso);
//   if (Number.isNaN(d.getTime())) return '';
//   return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
// }

// export function formatBytes(n: number): string {
//   if (!Number.isFinite(n) || n <= 0) return '0 B';
//   if (n < 1024) return `${n} B`;
//   if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
//   return `${(n / 1024 / 1024).toFixed(1)} MB`;
// }

// export const fullName = (u?: BackendUser | null): string =>
//   [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim();

// const initialsOf = (name: string): string =>
//   name.split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

// /** Voice notes are uploaded as `voice-note-<seconds>s.<ext>`; the backend stores no duration. */
// export function voiceFileName(seconds: number, mime: string): string {
//   const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
//   return `voice-note-${Math.max(1, Math.round(seconds))}s.${ext}`;
// }

// function parseVoiceSeconds(fileName: string): number {
//   const m = /^voice-note-(\d+)s\./i.exec(fileName || '');
//   return m ? Number(m[1]) : 0;
// }

// export function normalizeAttachment(raw: any): { attachment?: SupportAttachment; voiceNote?: VoiceNoteData } {
//   if (!raw?.id) return {};
//   const mime = String(raw.mimeType || '').toLowerCase();
//   if (mime.startsWith('audio/')) {
//     return {
//       voiceNote: {
//         attachmentId: String(raw.id),
//         mimeType: mime,
//         durationSeconds: parseVoiceSeconds(String(raw.fileName || '')),
//       },
//     };
//   }
//   return {
//     attachment: {
//       id: String(raw.id),
//       name: String(raw.fileName || 'Attachment'),
//       size: formatBytes(Number(raw.fileSize)),
//       type: mime === 'application/pdf' ? 'pdf' : mime.startsWith('image/') ? 'image' : 'document',
//       mimeType: mime,
//     },
//   };
// }

// /**
//  * Delivery status of a message *I* sent, derived from receipts written by other users.
//  * Receipts of the author are ignored. Never reports less than 'sent'.
//  */
// export function deriveStatus(raw: any, myUserId?: string): SupportMessage['status'] {
//   const receipts: any[] = Array.isArray(raw?.receipts) ? raw.receipts : [];
//   const others = receipts.filter((r) => r?.userId && r.userId !== raw?.senderId);
//   if (others.some((r) => r.readAt)) return 'read';
//   if (others.some((r) => r.deliveredAt || r.readAt)) return 'delivered';
//   return myUserId && raw?.senderId !== myUserId ? 'delivered' : 'sent';
// }
// export function normalizeMessage(
//   raw: any,
//   conversationId: string,
//   myUserId?: string,
//   viewerRole?: 'CUSTOMER' | 'STAFF'
// ): SupportMessage {
//   const senderId = raw?.senderId
//     ? String(raw.senderId)
//     : undefined;

//   let role = raw?.sender?.role;

//   if (!role && senderId && myUserId && viewerRole) {
//     const isOwnMessage = senderId === myUserId;

//     role = isOwnMessage
//       ? viewerRole
//       : viewerRole === 'CUSTOMER'
//         ? 'STAFF'
//         : 'CUSTOMER';
//   }

//   const att = Array.isArray(raw?.attachments)
//     ? normalizeAttachment(raw.attachments[0])
//     : {};

//   const deleted = Boolean(raw?.deletedAt);

//   return {
//     id: String(raw?.id || ''),
//     conversationId: String(raw?.conversationId || conversationId),
//     sender:
//       role === 'CUSTOMER'
//         ? 'customer'
//         : role === 'STAFF'
//           ? 'agent'
//           : 'system',
//     senderId,
//     text: deleted ? '' : String(raw?.content ?? ''),
//     timestamp: formatClock(raw?.createdAt),
//     createdAt: raw?.createdAt ? String(raw.createdAt) : undefined,
//     status: deriveStatus(raw, myUserId),
//     agentId: role === 'STAFF' ? senderId : undefined,
//     agentName:
//       role === 'STAFF'
//         ? fullName(raw?.sender) || undefined
//         : undefined,
//     attachment: att.attachment,
//     voiceNote: att.voiceNote,
//   };
// }
// const sortKey = (m: SupportMessage) => m.createdAt || '';

// /** Idempotent upsert + chronological order. Never downgrades delivery status. */
// export function mergeMessages(list: SupportMessage[], incoming: SupportMessage[]): SupportMessage[] {
//   const rank = { sent: 0, delivered: 1, read: 2 } as const;
//   const byId = new Map<string, SupportMessage>();
//   for (const m of list) byId.set(m.id, m);
//   for (const m of incoming) {
//     const prev = byId.get(m.id);
//     byId.set(
//       m.id,
//       prev ? { ...prev, ...m, status: rank[m.status] >= rank[prev.status] ? m.status : prev.status, pending: false } : m
//     );
//   }
//   return [...byId.values()].sort((a, b) =>
//     sortKey(a) === sortKey(b) ? a.id.localeCompare(b.id) : sortKey(a) < sortKey(b) ? -1 : 1
//   );
// }

// export function applyReceipts(
//   list: SupportMessage[],
//   receipts: Array<{ messageId: string; userId: string; deliveredAt?: string | null; readAt?: string | null }>,
//   myUserId?: string
// ): SupportMessage[] {
//   const map = new Map<string, SupportMessage['status']>();
//   for (const r of receipts) {
//     if (!r?.messageId || r.userId === myUserId) continue; // only other people's receipts matter
//     const next = r.readAt ? 'read' : r.deliveredAt ? 'delivered' : 'sent';
//     const cur = map.get(r.messageId);
//     if (!cur || next === 'read' || (next === 'delivered' && cur === 'sent')) map.set(r.messageId, next);
//   }
//   if (!map.size) return list;
//   const rank = { sent: 0, delivered: 1, read: 2 } as const;
//   return list.map((m) => {
//     const s = map.get(m.id);
//     return s && rank[s] > rank[m.status] ? { ...m, status: s } : m;
//   });
// }

// export const conversationStatus = (s?: string): SupportConversation['status'] =>
//   s === 'CLOSED' ? 'resolved' : s === 'ACTIVE' || s === 'ASSIGNED' ? 'active' : 'pending';

// const WAITING_AGENT = (): SupportAgent => ({
//   id: '', name: 'Waiting for available specialist', initials: '…', role: 'Support Specialist',
//   department: 'Private Wealth', specialization: '', status: 'offline', responseTime: '—',
//   license: '', office: '', directPhone: '', email: '', activeConversationsCount: 0, availabilityLabel: 'WAITING',
// });

// export interface ConversationContext {
//   customerId: string;
//   customerName: string;
//   customerTier: string;
//   staffList?: SupportAgent[];
//   subject?: string;
//   category?: SupportConversation['category'];
//   /** id of the signed-in user, used to derive delivery status of own messages */
//   viewerId?: string;
// }

// /** Works for both the customer list (`/support/conversations`) and staff list (`/staff/conversations`). */
// export function normalizeConversation(raw: any, ctx: ConversationContext): SupportConversation {
//   const participants: any[] = Array.isArray(raw?.participants) ? raw.participants : [];
//   const customerP = participants.find((p) => p?.user?.role === 'CUSTOMER');
//   const staffP = participants.find((p) => p?.user?.role === 'STAFF');
//   const assignedId: string = raw?.assignedStaffId || staffP?.userId || '';
//   const dir = ctx.staffList?.find((s) => s.id === assignedId);
//   const staffName = fullName(staffP?.user);
//   const agent: SupportAgent = dir
//     ? dir
//     : assignedId
//     ? { ...WAITING_AGENT(), id: assignedId, name: staffName || 'Assigned specialist',
//         initials: initialsOf(staffName) || 'SS', status: 'online', availabilityLabel: 'ASSIGNED' }
//     : WAITING_AGENT();
//   const messages = (Array.isArray(raw?.messages) ? raw.messages : []).map((m: any) =>
//     normalizeMessage(m, String(raw?.id), ctx.viewerId)
//   );
//   const last = messages[messages.length - 1];
//   const status = conversationStatus(raw?.status);
//   return {
//     id: String(raw?.id || ''),
//     customerId: String(customerP?.userId || ctx.customerId),
//     customerName: customerP?.user ? fullName(customerP.user) || ctx.customerName : ctx.customerName,
//     customerTier: customerP?.user?.clientTier || ctx.customerTier,
//     agent,
//     assignedStaffId: assignedId || undefined,
//     subject: ctx.subject || 'Support inquiry',
//     category: ctx.category || 'General Support',
//     department: agent.department,
//     status,
//     messages,
//     lastMessage: last?.text || last?.attachment?.name || (last?.voiceNote ? 'Voice note' : '') ||
//       (status === 'pending' ? 'Waiting for an available specialist' : 'Conversation opened'),
//     lastMessageTimestamp: last?.timestamp || formatClock(raw?.createdAt),
//     // Persisted server-side from message receipts (list endpoints add it).
//     unreadCount: Math.max(0, Number(raw?.unreadCount) || 0),
//     createdAt: raw?.createdAt,
//     closedAt: raw?.closedAt || undefined,
//     messageCount: typeof raw?._count?.messages === 'number' ? raw._count.messages : undefined,
//     historyLoaded: false,
//   };
// }
