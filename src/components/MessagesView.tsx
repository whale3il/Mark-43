import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronRight,
  Clock,
  FileText,
  Landmark,
  Loader2,
  MessageSquare,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pause,
  Phone,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  UserPlus,
  Video,
  Wallet,
  X,
} from 'lucide-react';
import { RealtimeState } from '../services/ablyService';
import {
  MessagesService,
  applyDirectReceipts,
  broadcastCrossTabSync,
  formatAccountPurposeLabel,
  mergeDirectMessages,
  paymentRecordToTransaction,
} from '../services/messagesService';
import { messagesCallManager } from '../services/messagesCallService';
import { voiceFileName } from '../services/supportNormalizers';
import {
  ResizableSplitDivider,
  useResizablePaneWidth,
} from './support/ResizableMessagingSplit';
import { DirectTransferModal } from './messages/DirectTransferModal';
import {
  DirectConversation,
  DirectMessage,
  DirectUser,
} from '../types/messages';
import { Transaction } from '../types/banking';

export interface MessagesViewProps {
  currentUser: {
    id: string;
    username?: string;
    name: string;
    avatarUrl?: string;
  };
  conversations: DirectConversation[];
  onConversationsChange: React.Dispatch<React.SetStateAction<DirectConversation[]>>;
  selectedConversationId: string | null;
  onSelectConversation: (conversationId: string | null) => void;
  onSelectTransaction?: (transaction: Transaction) => void;
  onRefreshInbox: () => Promise<void>;
  onShowToast?: (message: string) => void;
  inboxLoading?: boolean;
  inboxError?: string | null;
  inboxUnavailable?: boolean;
  theme?: 'dark' | 'light';
}

function makeClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cli-${crypto.randomUUID()}`;
  }
  return `cli-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function formatPaymentAmount(amount: string, currency: 'NGN' | 'USDC'): string {
  const num = Number(amount);
  if (!Number.isFinite(num)) return currency === 'USDC' ? `${amount} USDC` : `₦${amount}`;
  return currency === 'USDC'
    ? `${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })} USDC`
    : `₦${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const MessagesView: React.FC<MessagesViewProps> = ({
  currentUser,
  conversations,
  onConversationsChange,
  selectedConversationId,
  onSelectConversation,
  onSelectTransaction,
  onRefreshInbox,
  onShowToast,
  inboxLoading = false,
  inboxError = null,
  inboxUnavailable = false,
  theme = 'dark',
}) => {
  const isLight = theme === 'light';
  const myUserId = currentUser.id;
  const myDisplayName = currentUser.name || (currentUser.username ? `@${currentUser.username}` : 'You');

  // Desktop sidebar collapse + resizable width (matches SupportView)
  const [isInnerSidebarCollapsed, setIsInnerSidebarCollapsed] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const {
    width: listWidth,
    isDragging: isResizingList,
    handlePointerDown: handleSplitPointerDown,
    handleKeyDown: handleSplitKeyDown,
    handleResetWidth: handleSplitReset,
  } = useResizablePaneWidth({
    storageKey: 'whalesvault_messages_list_width',
    defaultWidth: 330,
    minWidth: 250,
    maxWidth: 520,
    minRemainingWidth: 380,
    containerRef: splitContainerRef,
  });

  // Mobile behavior: show inbox list first, then conversation after user selects one (or URL restores a thread)
  const mobilePane: 'list' | 'chat' = selectedConversationId ? 'chat' : 'list';

  // Search conversations + @username directory search
  const [searchQuery, setSearchQuery] = useState('');
  const [directoryUsers, setDirectoryUsers] = useState<DirectUser[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [startingUserId, setStartingUserId] = useState<string | null>(null);

  // Thread loading & pagination
  const [threadLoading, setThreadLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);

  // Realtime state & peer typing/presence
  const [realtimeState, setRealtimeState] = useState<RealtimeState>('idle');
  const [onlinePeerIds, setOnlinePeerIds] = useState<string[]>([]);
  const [isPeerTyping, setIsPeerTyping] = useState(false);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSentRef = useRef<number>(0);
  const typingUnsupportedRef = useRef(false);

  // Composer & media state
  const [inputText, setInputText] = useState('');
  const [composerError, setComposerError] = useState<string | null>(null);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const [showSendMoneyModal, setShowSendMoneyModal] = useState(false);

  // Voice recording & playback
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingSecondsRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const messagesFeedRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const shouldScrollToBottomRef = useRef<boolean>(true);
  const acknowledgedDeliveredRef = useRef<Set<string>>(new Set());
  const acknowledgedReadRef = useRef<Set<string>>(new Set());

  const activeConversation = useMemo(
    () =>
      selectedConversationId
        ? conversations.find((c) => c.id === selectedConversationId) || null
        : null,
    [conversations, selectedConversationId]
  );

  const upsertMessages = useCallback(
    (
      conversationId: string,
      incoming: DirectMessage[],
      opts?: { hasMoreHistory?: boolean; nextCursor?: string | null; markHistoryLoaded?: boolean }
    ) => {
      onConversationsChange((prev) =>
        prev.map((conv) => {
          if (conv.id !== conversationId) return conv;
          const merged = mergeDirectMessages(conv.messages, incoming);
          const last = merged[merged.length - 1];
          return {
            ...conv,
            messages: merged,
            ...(typeof opts?.hasMoreHistory === 'boolean'
              ? { hasMoreHistory: opts.hasMoreHistory }
              : {}),
            ...(opts?.nextCursor !== undefined ? { nextCursor: opts.nextCursor } : {}),
            ...(opts?.markHistoryLoaded ? { historyLoaded: true } : {}),
            ...(last
              ? {
                  lastMessage: last.payment
                    ? `Payment ${formatPaymentAmount(last.payment.amount, last.payment.currency)}`
                    : last.text || last.attachment?.name || (last.voiceNote ? 'Voice note' : conv.lastMessage),
                  lastMessageTimestamp: last.timestamp,
                  lastMessageAt: last.createdAt,
                }
              : {}),
          };
        })
      );
    },
    [onConversationsChange]
  );

  // Debounced @username user search via GET /api/messages/users/search?q=
  useEffect(() => {
    const cleaned = searchQuery.trim().replace(/^@+/, '');
    if (cleaned.length < 2) {
      setDirectoryUsers([]);
      setDirectoryLoading(false);
      setDirectoryError(null);
      return;
    }

    let cancelled = false;
    setDirectoryLoading(true);
    setDirectoryError(null);

    const timer = setTimeout(() => {
      void MessagesService.searchUsers(cleaned).then((res) => {
        if (cancelled) return;
        setDirectoryLoading(false);
        if (res.success && res.data) {
          setDirectoryUsers(res.data.filter((u) => u.id !== myUserId));
        } else {
          setDirectoryUsers([]);
          setDirectoryError(
            res.unavailable
              ? 'Username search endpoint is not available yet.'
              : res.error || 'Could not search users.'
          );
        }
      });
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, myUserId]);

  // Acknowledge delivered & read receipts for incoming messages
  const acknowledgeIncomingReceipts = useCallback(
    async (convId: string, messages: DirectMessage[]) => {
      const peerMessages = messages.filter((m) => !m.isOwn && !m.isSystem && m.id && !m.id.startsWith('tmp-'));
      if (!peerMessages.length) return;

      const toDeliver = peerMessages
        .filter((m) => !acknowledgedDeliveredRef.current.has(m.id))
        .map((m) => m.id);
      if (toDeliver.length > 0) {
        toDeliver.forEach((id) => acknowledgedDeliveredRef.current.add(id));
        void MessagesService.sendDeliveredReceipts(convId, toDeliver);
      }

      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        const toRead = peerMessages
          .filter((m) => !acknowledgedReadRef.current.has(m.id))
          .map((m) => m.id);
        if (toRead.length > 0) {
          toRead.forEach((id) => acknowledgedReadRef.current.add(id));
          const readRes = await MessagesService.sendReadReceipts(convId, toRead);
          if (readRes.success) {
            onConversationsChange((prev) =>
              prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
            );
            broadcastCrossTabSync({
              type: 'thread:read',
              conversationId: convId,
              unreadCount: 0,
              userId: myUserId,
            });
          }
        }
      }
    },
    [myUserId, onConversationsChange]
  );

  // Load thread messages when conversation is opened
  useEffect(() => {
    if (!selectedConversationId) {
      setThreadError(null);
      setThreadLoading(false);
      return;
    }

    let cancelled = false;
    shouldScrollToBottomRef.current = true;
    setThreadLoading(true);
    setThreadError(null);
    setIsPeerTyping(false);

    void MessagesService.getMessages(selectedConversationId, myUserId, { limit: 30 }).then(
      (res) => {
        if (cancelled) return;
        setThreadLoading(false);
        if (!res.success || !res.data) {
          setThreadError(res.error || 'Could not load messages.');
          return;
        }
        upsertMessages(selectedConversationId, res.data.messages, {
          hasMoreHistory: res.data.hasMore,
          nextCursor: res.data.nextCursor,
          markHistoryLoaded: true,
        });
        void acknowledgeIncomingReceipts(selectedConversationId, res.data.messages);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [selectedConversationId, myUserId, upsertMessages, acknowledgeIncomingReceipts]);

  // Also acknowledge receipts when switching back to a visible tab
  useEffect(() => {
    const onVisible = () => {
      if (
        document.visibilityState === 'visible' &&
        activeConversation &&
        activeConversation.messages.length > 0
      ) {
        void acknowledgeIncomingReceipts(activeConversation.id, activeConversation.messages);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [activeConversation, acknowledgeIncomingReceipts]);

  // Subscribe to Ably DM conversation channel (with automatic fallback notice)
  useEffect(() => {
    if (!selectedConversationId) {
      setRealtimeState('idle');
      setOnlinePeerIds([]);
      return;
    }

    const rt = MessagesService.createConversationRealtime({
      conversationId: selectedConversationId,
      myUserId,
      displayName: myDisplayName,
      avatarUrl: currentUser.avatarUrl,
      onMessage: (msg) => {
        shouldScrollToBottomRef.current = true;
        upsertMessages(selectedConversationId, [msg]);
        if (!msg.isOwn) {
          setIsPeerTyping(false);
          void acknowledgeIncomingReceipts(selectedConversationId, [msg]);
        }
      },
      onTyping: (userId, isTyping) => {
        if (userId !== myUserId) setIsPeerTyping(isTyping);
      },
      onReceipt: (payload) => {
        onConversationsChange((prev) =>
          prev.map((conv) =>
            conv.id === payload.conversationId
              ? {
                  ...conv,
                  messages: applyDirectReceipts(conv.messages, payload.receipts, myUserId),
                }
              : conv
          )
        );
      },
      onPresence: (onlineIds) => {
        setOnlinePeerIds(onlineIds);
      },
      onState: (next) => {
        setRealtimeState(next);
      },
      onResync: () => {
        void MessagesService.getMessages(selectedConversationId, myUserId, { limit: 30 }).then(
          (res) => {
            if (res.success && res.data) {
              upsertMessages(selectedConversationId, res.data.messages, {
                hasMoreHistory: res.data.hasMore,
                nextCursor: res.data.nextCursor,
              });
            }
          }
        );
      },
    });

    rt.start();
    return () => {
      rt.stop();
    };
  }, [
    selectedConversationId,
    myUserId,
    myDisplayName,
    currentUser.avatarUrl,
    upsertMessages,
    acknowledgeIncomingReceipts,
    onConversationsChange,
  ]);

  // Auto-scroll when new messages arrive (not when loading older history)
  useEffect(() => {
    if (shouldScrollToBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeConversation?.messages?.length, isPeerTyping]);

  // Cleanup timers
  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      audioRef.current?.pause();
    };
  }, []);

  const handleLoadOlderHistory = async () => {
    if (!activeConversation || loadingOlder || !activeConversation.hasMoreHistory) return;
    const beforeCursor =
      activeConversation.nextCursor || activeConversation.messages[0]?.id || undefined;
    if (!beforeCursor) return;

    const feed = messagesFeedRef.current;
    const prevScrollHeight = feed?.scrollHeight ?? 0;
    const prevScrollTop = feed?.scrollTop ?? 0;

    shouldScrollToBottomRef.current = false;
    setLoadingOlder(true);
    const res = await MessagesService.getMessages(activeConversation.id, myUserId, {
      before: beforeCursor,
      limit: 30,
    });
    setLoadingOlder(false);

    if (!res.success || !res.data) {
      setThreadError(res.error || 'Could not load older messages.');
      return;
    }

    upsertMessages(activeConversation.id, res.data.messages, {
      hasMoreHistory: res.data.hasMore,
      nextCursor: res.data.nextCursor,
    });

    requestAnimationFrame(() => {
      if (feed) {
        const delta = feed.scrollHeight - prevScrollHeight;
        feed.scrollTop = prevScrollTop + delta;
      }
    });
  };

  const handleStartConversationWithUser = async (user: DirectUser) => {
    if (startingUserId) return;
    const existing = conversations.find(
      (c) =>
        (user.id && c.peer.id === user.id) ||
        (user.username && c.peer.username.toLowerCase() === user.username.toLowerCase())
    );
    if (existing) {
      onSelectConversation(existing.id);
      setSearchQuery('');
      setDirectoryUsers([]);
      return;
    }

    setStartingUserId(user.id || user.username);
    const res = await MessagesService.createOrOpenConversation(user, myUserId);
    setStartingUserId(null);

    if (!res.success || !res.data) {
      setDirectoryError(res.error || 'Unable to start conversation.');
      return;
    }

    const created = res.data;
    onConversationsChange((prev) => {
      if (prev.some((c) => c.id === created.id)) return prev;
      return [created, ...prev];
    });
    setSearchQuery('');
    setDirectoryUsers([]);
    onSelectConversation(created.id);
  };

  const handleSelectThread = (convId: string) => {
    onSelectConversation(convId);
    const target = conversations.find((c) => c.id === convId);
    if (target && target.unreadCount > 0) {
      onConversationsChange((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
      );
      if (target.messages.length > 0) {
        void acknowledgeIncomingReceipts(convId, target.messages);
      }
    }
  };

  // Slash command detection (`/` opens command menu showing `Send money`)
  const slashQuery = inputText.startsWith('/') ? inputText.slice(1).trim().toLowerCase() : null;
  const slashCommands = useMemo(() => {
    if (slashQuery === null) return [];
    const items = [
      {
        id: 'send-money' as const,
        command: '/send',
        title: 'Send money',
        description: activeConversation
          ? `Transfer NGN or USDC to @${activeConversation.peer.username || 'recipient'}`
          : 'Transfer NGN or USDC in chat',
      },
    ];
    if (!slashQuery) return items;
    return items.filter(
      (cmd) =>
        cmd.title.toLowerCase().includes(slashQuery) ||
        cmd.command.slice(1).includes(slashQuery) ||
        'money'.includes(slashQuery) ||
        'pay'.includes(slashQuery)
    );
  }, [slashQuery, activeConversation]);

  const showSlashMenu = Boolean(activeConversation && slashCommands.length > 0);

  const openSendMoneyFromSlash = () => {
    setInputText('');
    setSlashSelectedIndex(0);
    setShowSendMoneyModal(true);
  };

  const handleComposerChange = (value: string) => {
    setInputText(value);
    setSlashSelectedIndex(0);

    if (!activeConversation || typingUnsupportedRef.current) return;
    const convId = activeConversation.id;

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);

    if (!value.trim() || value.startsWith('/')) {
      lastTypingSentRef.current = 0;
      void MessagesService.sendTyping(convId, false).then((r) => {
        if (r.unavailable) typingUnsupportedRef.current = true;
      });
      return;
    }

    const now = Date.now();
    if (now - lastTypingSentRef.current >= 1200) {
      lastTypingSentRef.current = now;
      void MessagesService.sendTyping(convId, true).then((r) => {
        if (r.unavailable) typingUnsupportedRef.current = true;
      });
    }

    typingTimeoutRef.current = setTimeout(() => {
      lastTypingSentRef.current = 0;
      void MessagesService.sendTyping(convId, false);
    }, 2500);
  };

  const dispatchMessage = async (
    text: string,
    existingTempId?: string,
    existingClientId?: string
  ) => {
    if (!activeConversation) return;
    const convId = activeConversation.id;
    const clientMessageId = existingClientId || makeClientMessageId();
    const tempId = existingTempId || `tmp-${clientMessageId}`;
    const now = new Date();

    const optimistic: DirectMessage = {
      id: tempId,
      clientMessageId,
      conversationId: convId,
      senderId: myUserId,
      senderDisplayName: myDisplayName,
      isOwn: true,
      text,
      timestamp: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      createdAt: now.toISOString(),
      sendState: 'sending',
      errorMessage: undefined,
    };

    shouldScrollToBottomRef.current = true;
    setComposerError(null);
    upsertMessages(convId, [optimistic]);

    const res = await MessagesService.sendMessage(convId, text, myUserId, clientMessageId);
    if (res.success && res.data) {
      onConversationsChange((prev) =>
        prev.map((conv) => {
          if (conv.id !== convId) return conv;
          const withoutTemp = conv.messages.filter((m) => m.id !== tempId);
          const merged = mergeDirectMessages(withoutTemp, [res.data!]);
          const last = merged[merged.length - 1];
          return {
            ...conv,
            messages: merged,
            ...(last
              ? {
                  lastMessage: last.text || conv.lastMessage,
                  lastMessageTimestamp: last.timestamp,
                  lastMessageAt: last.createdAt,
                }
              : {}),
          };
        })
      );
    } else {
      const errMsg = res.error || 'Message failed to send.';
      onConversationsChange((prev) =>
        prev.map((conv) => {
          if (conv.id !== convId) return conv;
          return {
            ...conv,
            messages: conv.messages.map((m) =>
              m.id === tempId ? { ...m, sendState: 'failed', errorMessage: errMsg } : m
            ),
          };
        })
      );
      setComposerError(errMsg);
    }
  };

  const handleSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (showSlashMenu) {
      const picked = slashCommands[slashSelectedIndex] || slashCommands[0];
      if (picked?.id === 'send-money') {
        openSendMoneyFromSlash();
      }
      return;
    }

    const trimmed = inputText.trim();
    if (!trimmed || !activeConversation) return;
    setInputText('');
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    lastTypingSentRef.current = 0;
    if (!typingUnsupportedRef.current) {
      void MessagesService.sendTyping(activeConversation.id, false);
    }
    await dispatchMessage(trimmed);
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showSlashMenu) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSlashSelectedIndex((i) => (i + 1) % slashCommands.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSlashSelectedIndex((i) => (i - 1 + slashCommands.length) % slashCommands.length);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setInputText('');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      openSendMoneyFromSlash();
    }
  };

  const handleRetryMessage = (msg: DirectMessage) => {
    if (!msg.text) return;
    void dispatchMessage(msg.text, msg.id, msg.clientMessageId);
  };

  // Attachments & Voice Notes
  const uploadMediaFile = async (file: File | Blob, fileName: string) => {
    if (!activeConversation) return;
    setComposerError(null);
    const res = await MessagesService.uploadAttachment(
      activeConversation.id,
      file,
      fileName,
      myUserId
    );
    if (res.success && res.data) {
      shouldScrollToBottomRef.current = true;
      upsertMessages(activeConversation.id, [res.data]);
    } else {
      setComposerError(
        res.unavailable
          ? 'Media attachments and voice notes require POST /api/messages/conversations/:id/attachments on the backend.'
          : res.error || 'Could not upload attachment.'
      );
    }
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setComposerError('Files must be 10 MB or smaller.');
      return;
    }
    await uploadMediaFile(file, file.name);
  };

  const handleToggleVoiceRecording = async () => {
    if (isRecordingVoice) {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      setIsRecordingVoice(false);
      mediaRecorderRef.current?.stop();
      return;
    }
    if (!activeConversation) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setComposerError('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ['audio/webm', 'audio/ogg', 'audio/mp4'].find((t) =>
        MediaRecorder.isTypeSupported(t)
      );
      const recorder = preferred
        ? new MediaRecorder(stream, { mimeType: preferred })
        : new MediaRecorder(stream);
      const convId = activeConversation.id;
      audioChunksRef.current = [];
      recordingSecondsRef.current = 0;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = (recorder.mimeType || preferred || 'audio/webm').split(';')[0];
        const seconds = recordingSecondsRef.current;
        const blob = new Blob(audioChunksRef.current, { type: mime });
        audioChunksRef.current = [];
        if (seconds < 1 || blob.size === 0) return;
        if (convId !== selectedConversationId) return;
        void uploadMediaFile(blob, voiceFileName(seconds, mime));
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecordingSeconds(0);
      setIsRecordingVoice(true);
      recordingTimerRef.current = setInterval(() => {
        recordingSecondsRef.current += 1;
        setRecordingSeconds(recordingSecondsRef.current);
      }, 1000);
    } catch {
      setComposerError('Microphone permission was denied or no microphone is available.');
    }
  };

  const handleOpenAttachment = async (attachmentId?: string) => {
    if (!attachmentId) return;
    const res = await MessagesService.getAttachmentUrl(attachmentId);
    if (res.success && res.data?.url) {
      window.open(res.data.url, '_blank', 'noopener,noreferrer');
    } else {
      setComposerError(res.error || 'Attachment is unavailable.');
    }
  };

  const handlePlayVoice = async (msg: DirectMessage) => {
    if (playingVoiceId === msg.id) {
      audioRef.current?.pause();
      setPlayingVoiceId(null);
      return;
    }
    const attachmentId = msg.voiceNote?.attachmentId;
    if (!attachmentId) return;
    const res = await MessagesService.getAttachmentUrl(attachmentId);
    if (!res.success || !res.data?.url) {
      setComposerError(res.error || 'Voice note is unavailable.');
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(res.data.url);
    audio.onended = () => setPlayingVoiceId(null);
    audio.onerror = () => setPlayingVoiceId(null);
    audioRef.current = audio;
    setPlayingVoiceId(msg.id);
    void audio.play().catch(() => setPlayingVoiceId(null));
  };

  const handleStartCall = async (type: 'AUDIO' | 'VIDEO') => {
    if (!activeConversation) return;
    setComposerError(null);
    await messagesCallManager.startCall(
      activeConversation.id,
      type,
      activeConversation.peer.displayName || `@${activeConversation.peer.username}`
    );
    const callState = messagesCallManager.getState();
    if (callState.phase === 'ended' && callState.message) {
      setComposerError(callState.message);
    }
  };

  const q = searchQuery.trim().toLowerCase().replace(/^@+/, '');
  const filteredConversations = useMemo(
    () =>
      conversations.filter(
        (c) =>
          !q ||
          c.peer.username.toLowerCase().includes(q) ||
          c.peer.displayName.toLowerCase().includes(q) ||
          c.lastMessage.toLowerCase().includes(q)
      ),
    [conversations, q]
  );

  const totalUnread = conversations.reduce((sum, c) => sum + c.unreadCount, 0);

  const isPeerOnline = (conv: DirectConversation) =>
    Boolean(conv.peer.id && onlinePeerIds.includes(conv.peer.id)) ||
    conv.peer.presence === 'online';

  const presenceDotClass = (conv: DirectConversation) => {
    if (isPeerOnline(conv)) return 'bg-emerald-500';
    if (conv.peer.presence === 'away') return 'bg-amber-500';
    if (conv.peer.presence === 'offline') return 'bg-neutral-500';
    return null;
  };

  return (
    <div className="flex flex-col h-full min-h-0 space-y-1.5 sm:space-y-2 w-full animate-in fade-in duration-200">
      {/* Compact Workspace Header Bar (mirrors SupportView) */}
      <div
        className={`px-2.5 sm:px-3.5 py-2 rounded-xl border shadow-sm flex items-center justify-between gap-2 shrink-0 ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-neutral-900 border-neutral-800 text-neutral-100'
        }`}
      >
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 flex items-center justify-center shrink-0">
            <MessageSquare className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-xs sm:text-sm md:text-base font-bold tracking-tight truncate">
              Messages
            </h1>
            {currentUser.username && (
              <span className="hidden sm:inline-block text-[11px] font-mono text-emerald-500 truncate">
                @{currentUser.username.replace(/^@+/, '')}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {totalUnread > 0 && (
            <span className="text-[11px] font-mono font-semibold text-emerald-400 tabular-nums">
              {totalUnread} unread
            </span>
          )}
          <button
            type="button"
            onClick={() => void onRefreshInbox()}
            disabled={inboxLoading}
            title="Refresh conversations"
            aria-label="Refresh conversations"
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
              isLight
                ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                : 'border-neutral-800 bg-neutral-950 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${inboxLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div
        ref={splitContainerRef}
        className={`flex-1 min-h-0 rounded-2xl border shadow-xl overflow-hidden flex flex-col lg:flex-row ${
          isLight ? 'bg-white border-slate-200' : 'bg-neutral-900 border-neutral-800'
        }`}
      >
        {/* LEFT PANE: INBOX & USERNAME SEARCH */}
        <div
          style={
            !isInnerSidebarCollapsed
              ? ({ '--messages-list-w': `${listWidth}px` } as React.CSSProperties)
              : undefined
          }
          className={`${
            mobilePane === 'list' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex'
          } ${
            isInnerSidebarCollapsed
              ? 'w-full lg:w-[68px] lg:border-r'
              : 'w-full lg:w-[var(--messages-list-w)]'
          } shrink-0 flex-col min-h-0 ${
            isResizingList ? 'transition-none' : 'transition-[width] duration-200'
          } overflow-hidden ${
            isLight ? 'border-slate-200 bg-slate-50/70' : 'border-neutral-800 bg-neutral-950/40'
          }`}
        >
          {/* Inbox Header */}
          <div
            className={`p-3 border-b flex items-center justify-between gap-2 shrink-0 ${
              isLight ? 'border-slate-200 bg-slate-100/60' : 'border-neutral-800/80 bg-neutral-950/70'
            }`}
          >
            {!isInnerSidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-xs font-semibold tracking-tight truncate">
                  Direct Inbox
                </div>
                <div className="text-[10px] font-mono text-neutral-500 truncate">
                  {conversations.length} {conversations.length === 1 ? 'thread' : 'threads'}
                </div>
              </div>
            )}

            {activeConversation && (
              <button
                type="button"
                onClick={() => onSelectConversation(activeConversation.id)}
                className={`lg:hidden px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer ${
                  isLight
                    ? 'bg-white border-slate-200 text-emerald-600'
                    : 'bg-neutral-900 border-neutral-800 text-emerald-400'
                }`}
              >
                <span>Open Thread</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsInnerSidebarCollapsed((prev) => !prev)}
              title={isInnerSidebarCollapsed ? 'Expand Inbox' : 'Collapse Inbox'}
              aria-label={isInnerSidebarCollapsed ? 'Expand Inbox' : 'Collapse Inbox'}
              className={`hidden lg:inline-flex p-1.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
                isInnerSidebarCollapsed ? 'mx-auto' : ''
              } ${
                isLight
                  ? 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800'
              }`}
            >
              {isInnerSidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4 text-emerald-500" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          </div>

          {isInnerSidebarCollapsed ? (
            <div className="flex-1 min-h-0 overflow-y-auto py-3 px-2 flex lg:flex-col items-center gap-2.5">
              {conversations.map((conv) => {
                const isSelected = conv.id === activeConversation?.id;
                const dot = presenceDotClass(conv);
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => handleSelectThread(conv.id)}
                    title={`${conv.peer.displayName} (@${conv.peer.username})`}
                    className={`relative w-10 h-10 rounded-xl flex items-center justify-center text-xs font-bold shrink-0 border transition-all cursor-pointer ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400 shadow-sm'
                        : isLight
                        ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                        : 'border-neutral-800 bg-neutral-900 text-neutral-300 hover:bg-neutral-800'
                    }`}
                  >
                    {conv.peer.avatarUrl ? (
                      <img
                        src={conv.peer.avatarUrl}
                        alt={conv.peer.displayName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full rounded-xl object-cover"
                      />
                    ) : (
                      conv.peer.initials
                    )}
                    {dot && (
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 ${
                          isLight ? 'border-white' : 'border-neutral-950'
                        } ${dot}`}
                      />
                    )}
                    {conv.unreadCount > 0 && (
                      <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-0.5 rounded-full bg-emerald-500 text-neutral-950 text-[9px] font-mono font-bold flex items-center justify-center">
                        {conv.unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <>
              {/* Search Bar */}
              <div
                className={`p-3 border-b shrink-0 ${
                  isLight ? 'border-slate-200' : 'border-neutral-800/70'
                }`}
              >
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="search"
                    placeholder="Search @username or messages..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search users by @username or filter conversations"
                    className={`w-full pl-9 pr-3 py-2 rounded-xl text-xs border focus:outline-none focus:ring-1 focus:ring-emerald-500 ${
                      isLight
                        ? 'bg-white border-slate-200 text-slate-900'
                        : 'bg-neutral-900 border-neutral-800 text-neutral-100'
                    }`}
                  />
                </div>
              </div>

              {/* Scrollable Conversations & Username Directory Results */}
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-neutral-800/30">
                {(inboxError || inboxUnavailable) && (
                  <div className="p-3">
                    <div
                      role="alert"
                      className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-300 space-y-1.5"
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {inboxUnavailable
                            ? 'Messaging Endpoint Unavailable'
                            : 'Connection Notice'}
                        </span>
                      </div>
                      <p className="text-[11px] opacity-90">
                        {inboxUnavailable
                          ? 'Direct messaging requires GET /api/messages/conversations on the backend.'
                          : inboxError}
                      </p>
                    </div>
                  </div>
                )}

                {/* Directory User Search Results */}
                {q.length >= 2 && (
                  <div className="p-2.5 space-y-1.5">
                    <div className="px-1 py-1 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-neutral-500">
                      <span>WhalesVault Directory</span>
                      {directoryLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                    </div>

                    {directoryError && (
                      <div className="px-2 py-1.5 text-[11px] text-rose-400">
                        {directoryError}
                      </div>
                    )}

                    {!directoryLoading && !directoryError && directoryUsers.length === 0 && (
                      <div className="px-2 py-2 text-[11px] text-neutral-500">
                        No members found for @{q}.
                      </div>
                    )}

                    {directoryUsers.map((user) => (
                      <button
                        key={user.id || user.username}
                        type="button"
                        disabled={Boolean(startingUserId)}
                        onClick={() => void handleStartConversationWithUser(user)}
                        className={`w-full p-2.5 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                          isLight
                            ? 'border-slate-200 bg-white hover:bg-slate-50'
                            : 'border-neutral-800/80 bg-neutral-900/60 hover:bg-neutral-800/50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {user.avatarUrl ? (
                            <img
                              src={user.avatarUrl}
                              alt={user.displayName}
                              referrerPolicy="no-referrer"
                              className="w-8 h-8 rounded-full object-cover border border-neutral-700 shrink-0"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-emerald-500/15 text-emerald-400 font-bold text-xs flex items-center justify-center shrink-0">
                              {user.initials}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">
                              {user.displayName}
                            </div>
                            <div className="text-[11px] font-mono text-emerald-500 truncate">
                              @{user.username}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-emerald-400 flex items-center gap-1 shrink-0">
                          {startingUserId === (user.id || user.username) ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <>
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Message</span>
                            </>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Existing Direct Conversations */}
                <div className="p-2.5 space-y-1.5">
                  <div className="px-1 py-1 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-neutral-500">
                    <span>Conversations</span>
                    <span>{filteredConversations.length}</span>
                  </div>

                  {inboxLoading && conversations.length === 0 ? (
                    <div className="p-6 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
                      <span>Loading conversations…</span>
                    </div>
                  ) : filteredConversations.length === 0 ? (
                    <div className="p-5 text-center text-xs text-neutral-500 space-y-1">
                      <p>
                        {q
                          ? 'No matching conversations.'
                          : 'No direct conversations yet.'}
                      </p>
                      <p className="text-[11px] text-neutral-500">
                        Search by @username above to start messaging another WhalesVault member.
                      </p>
                    </div>
                  ) : (
                    filteredConversations.map((conv) => {
                      const isSelected = conv.id === activeConversation?.id;
                      const dot = presenceDotClass(conv);
                      return (
                        <button
                          key={conv.id}
                          type="button"
                          onClick={() => handleSelectThread(conv.id)}
                          className={`w-full text-left p-3 rounded-xl border cursor-pointer transition-all flex items-start gap-3 ${
                            isSelected
                              ? isLight
                                ? 'bg-white shadow-sm border-emerald-500 ring-1 ring-emerald-500/30'
                                : 'bg-neutral-900 border-emerald-500/70 shadow-sm'
                              : isLight
                              ? 'bg-white/60 border-slate-200/80 hover:bg-white'
                              : 'bg-neutral-900/40 border-neutral-800/70 hover:bg-neutral-800/40'
                          }`}
                        >
                          <div className="relative shrink-0 mt-0.5">
                            {conv.peer.avatarUrl ? (
                              <img
                                src={conv.peer.avatarUrl}
                                alt={conv.peer.displayName}
                                referrerPolicy="no-referrer"
                                className="w-9 h-9 rounded-full object-cover border border-neutral-700"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-full bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 font-bold text-xs flex items-center justify-center">
                                {conv.peer.initials}
                              </div>
                            )}
                            {dot && (
                              <span
                                className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 ${
                                  isLight ? 'border-white' : 'border-neutral-950'
                                } ${dot}`}
                              />
                            )}
                          </div>

                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-xs font-semibold truncate ${
                                  isLight ? 'text-slate-900' : 'text-neutral-100'
                                }`}
                              >
                                {conv.peer.displayName}
                              </span>
                              <span className="text-[10px] font-mono text-neutral-400 shrink-0 tabular-nums">
                                {conv.lastMessageTimestamp}
                              </span>
                            </div>

                            {conv.peer.username && (
                              <div className="text-[10px] font-mono text-emerald-500 truncate">
                                @{conv.peer.username}
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2 pt-0.5">
                              <span className="text-[11px] text-neutral-400 truncate">
                                {conv.lastMessage}
                              </span>
                              {conv.unreadCount > 0 && (
                                <span className="px-1.5 py-0.2 rounded-full bg-emerald-500 text-neutral-950 font-bold text-[10px] font-mono tabular-nums shrink-0">
                                  {conv.unreadCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {!isInnerSidebarCollapsed && (
          <ResizableSplitDivider
            isDragging={isResizingList}
            onPointerDown={handleSplitPointerDown}
            onKeyDown={handleSplitKeyDown}
            onDoubleClick={handleSplitReset}
            currentWidth={listWidth}
            minWidth={250}
            maxWidth={520}
            breakpoint="lg"
            isLight={isLight}
            ariaLabel="Resize direct messages list and thread panels"
          />
        )}

        {/* RIGHT PANE: ACTIVE CONVERSATION THREAD */}
        <div
          className={`${
            mobilePane === 'chat' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden relative`}
        >
          {activeConversation ? (
            <>
              {/* Thread Header */}
              <div
                className={`py-2 sm:py-2.5 px-2.5 sm:px-4 border-b flex items-center justify-between gap-2 shrink-0 ${
                  isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-neutral-950/80 border-neutral-800'
                }`}
              >
                <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectConversation(null)}
                    title="Back to Messages inbox"
                    aria-label="Back to Messages inbox"
                    className={`lg:hidden p-1.5 rounded-lg border flex items-center gap-1 text-[11px] font-semibold shrink-0 cursor-pointer ${
                      isLight
                        ? 'bg-white border-slate-200 text-slate-700'
                        : 'bg-neutral-900 border-neutral-800 text-neutral-200'
                    }`}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Inbox</span>
                  </button>

                  <div className="relative shrink-0">
                    {activeConversation.peer.avatarUrl ? (
                      <img
                        src={activeConversation.peer.avatarUrl}
                        alt={activeConversation.peer.displayName}
                        referrerPolicy="no-referrer"
                        className="w-8 h-8 sm:w-10 sm:h-10 rounded-full object-cover border border-neutral-700"
                      />
                    ) : (
                      <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-emerald-500/20 text-emerald-500 font-bold flex items-center justify-center text-xs sm:text-sm border border-emerald-500/30">
                        {activeConversation.peer.initials}
                      </div>
                    )}
                    {presenceDotClass(activeConversation) && (
                      <span
                        className={`absolute bottom-0 right-0 w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full border-2 ${
                          isLight ? 'border-white' : 'border-neutral-950'
                        } ${presenceDotClass(activeConversation)}`}
                      />
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <span
                        className={`text-xs sm:text-sm font-semibold truncate ${
                          isLight ? 'text-slate-900' : 'text-neutral-100'
                        }`}
                      >
                        {activeConversation.peer.displayName}
                      </span>
                      {activeConversation.peer.username && (
                        <span className="text-[11px] font-mono text-emerald-500 truncate">
                          @{activeConversation.peer.username}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] sm:text-[11px] text-neutral-400 truncate">
                      {isPeerTyping
                        ? 'Typing…'
                        : isPeerOnline(activeConversation)
                        ? 'Online'
                        : activeConversation.peer.presence === 'away'
                        ? 'Away'
                        : activeConversation.peer.presence === 'offline'
                        ? 'Offline'
                        : 'Direct message'}
                      {realtimeState === 'unavailable' && ' · Live channel unavailable'}
                      {realtimeState === 'disconnected' && ' · Reconnecting…'}
                    </div>
                  </div>
                </div>

                {/* Call & In-Chat Transfer Actions */}
                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleStartCall('AUDIO')}
                    className={`p-1.5 sm:p-2 rounded-xl border text-neutral-400 hover:text-emerald-500 transition-colors cursor-pointer ${
                      isLight ? 'border-slate-200 hover:bg-slate-100' : 'border-neutral-800 hover:bg-neutral-800'
                    }`}
                    title="Voice Call"
                    aria-label="Start voice call"
                  >
                    <Phone className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStartCall('VIDEO')}
                    className={`p-1.5 sm:p-2 rounded-xl border text-neutral-400 hover:text-emerald-500 transition-colors cursor-pointer ${
                      isLight ? 'border-slate-200 hover:bg-slate-100' : 'border-neutral-800 hover:bg-neutral-800'
                    }`}
                    title="Video Call"
                    aria-label="Start video call"
                  >
                    <Video className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  </button>
                </div>
              </div>

              {/* Scrollable Messages Feed */}
              <div
                ref={messagesFeedRef}
                className="flex-1 min-h-0 p-3 sm:p-5 overflow-y-auto space-y-3.5 sm:space-y-4"
              >
                {activeConversation.hasMoreHistory && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      disabled={loadingOlder}
                      onClick={() => void handleLoadOlderHistory()}
                      className={`px-3.5 py-1.5 rounded-xl border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                        isLight
                          ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                          : 'bg-neutral-800/70 border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                      }`}
                    >
                      {loadingOlder && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{loadingOlder ? 'Loading older messages…' : 'Load older messages'}</span>
                    </button>
                  </div>
                )}

                {threadLoading && activeConversation.messages.length === 0 && (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-neutral-400">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
                    <span>Loading messages…</span>
                  </div>
                )}

                {threadError && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-400 flex items-center justify-between gap-2"
                  >
                    <span>{threadError}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setThreadError(null);
                        void MessagesService.getMessages(activeConversation.id, myUserId, {
                          limit: 30,
                        }).then((res) => {
                          if (res.success && res.data) {
                            upsertMessages(activeConversation.id, res.data.messages, {
                              hasMoreHistory: res.data.hasMore,
                              nextCursor: res.data.nextCursor,
                            });
                          } else {
                            setThreadError(res.error || 'Could not load messages.');
                          }
                        });
                      }}
                      className="text-[11px] font-semibold underline shrink-0 cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {activeConversation.messages.map((msg) => {
                  if (msg.isSystem) {
                    return (
                      <div key={msg.id} className="flex justify-center my-2">
                        <div
                          className={`text-[11px] px-3.5 py-1 rounded-full border font-mono text-center max-w-lg ${
                            isLight
                              ? 'bg-slate-100 border-slate-200 text-slate-600'
                              : 'bg-neutral-800/60 border-neutral-700/40 text-neutral-400'
                          }`}
                        >
                          {msg.text}
                        </div>
                      </div>
                    );
                  }

                  const senderLabel = msg.isOwn
                    ? myDisplayName
                    : activeConversation.peer.displayName;

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${msg.isOwn ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-1.5 mb-1 text-[10px] text-neutral-400 font-mono">
                        <span>{senderLabel}</span>
                        <span>·</span>
                        <span className="tabular-nums">{msg.timestamp}</span>
                      </div>

                      {/* Confirmed Payment Card (strictly backend-confirmed only) */}
                      {msg.payment && (
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            const tx =
                              msg.payment!.transaction ||
                              paymentRecordToTransaction(msg.payment!, msg.isOwn);
                            onSelectTransaction?.(tx);
                          }}
                          onKeyDown={(ev) => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault();
                              const tx =
                                msg.payment!.transaction ||
                                paymentRecordToTransaction(msg.payment!, msg.isOwn);
                              onSelectTransaction?.(tx);
                            }
                          }}
                          className={`mb-1.5 w-full max-w-[300px] rounded-2xl border p-3.5 text-left transition-all cursor-pointer shadow-sm ${
                            isLight
                              ? 'bg-emerald-50/80 border-emerald-200 hover:border-emerald-400 text-slate-900'
                              : 'bg-neutral-950/90 border-emerald-500/35 hover:border-emerald-400 text-neutral-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                              {msg.payment.currency === 'USDC' ? (
                                <Wallet className="w-3 h-3" />
                              ) : (
                                <Landmark className="w-3 h-3" />
                              )}
                              <span>
                                {msg.isOwn ? 'Payment Sent' : 'Payment Received'}
                              </span>
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 text-[10px] font-mono">
                              Confirmed
                            </span>
                          </div>

                          <div className="text-lg font-bold font-mono tabular-nums text-emerald-400">
                            {formatPaymentAmount(msg.payment.amount, msg.payment.currency)}
                          </div>

                          <div className="mt-1.5 text-[11px] text-neutral-400 flex items-center justify-between gap-2">
                            <span className="truncate">
                              {formatAccountPurposeLabel(msg.payment.sourceAccount)} →{' '}
                              {formatAccountPurposeLabel(msg.payment.destinationAccount)}
                            </span>
                            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          </div>

                          <div className="mt-2 pt-2 border-t border-neutral-800/50 flex items-center justify-between text-[10px] font-mono text-neutral-500">
                            <span className="truncate">
                              {msg.payment.transactionHash || msg.payment.reference}
                            </span>
                            <span className="text-emerald-400 shrink-0 ml-2">Receipt</span>
                          </div>
                        </div>
                      )}

                      {/* Standard Text / Attachment / Voice Note Bubble */}
                      {(msg.text || msg.attachment || msg.voiceNote) && (
                        <div
                          className={`max-w-[88%] sm:max-w-[78%] rounded-2xl p-2.5 sm:p-3 text-xs leading-relaxed shadow-sm wrap-break-word ${
                            msg.isOwn
                              ? 'bg-emerald-600 text-neutral-950 font-medium rounded-br-xs'
                              : isLight
                              ? 'bg-slate-100 text-slate-900 border border-slate-200 rounded-bl-xs'
                              : 'bg-neutral-800 text-neutral-100 border border-neutral-700/60 rounded-bl-xs'
                          }`}
                        >
                          {msg.text && <p className="whitespace-pre-line">{msg.text}</p>}

                          {msg.attachment && (
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => void handleOpenAttachment(msg.attachment?.id)}
                              onKeyDown={(ev) => {
                                if (ev.key === 'Enter') {
                                  void handleOpenAttachment(msg.attachment?.id);
                                }
                              }}
                              className="mt-2 pt-2 border-t border-black/10 flex items-center gap-2 text-[11px] cursor-pointer"
                            >
                              <FileText className="w-4 h-4 shrink-0" />
                              <span className="font-semibold underline truncate">
                                {msg.attachment.name}
                              </span>
                              <span className="opacity-70">({msg.attachment.size})</span>
                            </div>
                          )}

                          {msg.voiceNote && (
                            <div className="mt-2 p-2 rounded-xl bg-black/15 flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => void handlePlayVoice(msg)}
                                aria-label={playingVoiceId === msg.id ? 'Pause voice note' : 'Play voice note'}
                                className="w-7 h-7 rounded-full bg-emerald-500 text-neutral-950 flex items-center justify-center shrink-0 cursor-pointer"
                              >
                                {playingVoiceId === msg.id ? (
                                  <Pause className="w-3.5 h-3.5" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 ml-0.5" />
                                )}
                              </button>
                              <div className="flex-1 min-w-[80px]">
                                <div className="h-1.5 bg-black/20 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full bg-emerald-300 rounded-full ${
                                      playingVoiceId === msg.id
                                        ? 'w-full transition-all duration-1000'
                                        : 'w-1/3'
                                    }`}
                                  />
                                </div>
                              </div>
                              <span className="font-mono text-[10px] tabular-nums">
                                {msg.voiceNote.durationSeconds
                                  ? `${msg.voiceNote.durationSeconds}s`
                                  : '—'}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Own Message Send Status / Delivery / Read Receipt / Retry */}
                      {msg.isOwn && (
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-neutral-500 font-mono">
                          {msg.sendState === 'sending' && (
                            <>
                              <Clock className="w-3 h-3 text-neutral-400" />
                              <span>sending</span>
                            </>
                          )}
                          {msg.sendState === 'sent' && (
                            <>
                              <Check className="w-3 h-3 text-neutral-400" />
                              <span>sent</span>
                            </>
                          )}
                          {msg.sendState === 'delivered' && (
                            <>
                              <CheckCheck className="w-3 h-3 text-neutral-400" />
                              <span>delivered</span>
                            </>
                          )}
                          {msg.sendState === 'read' && (
                            <>
                              <CheckCheck className="w-3 h-3 text-emerald-500" />
                              <span className="text-emerald-500">read</span>
                            </>
                          )}
                          {msg.sendState === 'failed' && (
                            <div className="flex items-center gap-2 text-rose-400">
                              <span>failed</span>
                              <button
                                type="button"
                                onClick={() => handleRetryMessage(msg)}
                                className="inline-flex items-center gap-1 underline hover:text-rose-300 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Retry</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {isPeerTyping && (
                  <div className="flex items-center gap-2 text-xs text-neutral-400 italic">
                    <div className="flex gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce" />
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce delay-100" />
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-bounce delay-200" />
                    </div>
                    <span>{activeConversation.peer.displayName} is typing…</span>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Message Composer Footer (Slash Command Menu anchored above) */}
              <div
                className={`relative p-2 sm:p-2.5 px-2.5 sm:px-3.5 border-t shrink-0 ${
                  isLight ? 'bg-slate-50 border-slate-200' : 'bg-neutral-950/80 border-neutral-800'
                }`}
              >
                {/* Slash `/` Command Menu */}
                {showSlashMenu && (
                  <div
                    role="listbox"
                    aria-label="Slash commands"
                    className={`absolute left-2.5 right-2.5 bottom-full mb-2 rounded-xl border p-1.5 shadow-2xl z-20 ${
                      isLight
                        ? 'bg-white border-slate-200 text-slate-900'
                        : 'bg-neutral-900 border-neutral-800 text-neutral-100'
                    }`}
                  >
                    <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-neutral-500">
                      Commands
                    </div>
                    {slashCommands.map((cmd, idx) => (
                      <button
                        key={cmd.id}
                        type="button"
                        role="option"
                        aria-selected={idx === slashSelectedIndex}
                        onClick={openSendMoneyFromSlash}
                        className={`w-full px-3 py-2 rounded-lg text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          idx === slashSelectedIndex
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'hover:bg-neutral-800/50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                            <Send className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold">{cmd.title}</div>
                            <div className="text-[11px] text-neutral-400 truncate">
                              {cmd.description}
                            </div>
                          </div>
                        </div>
                        <span className="text-[10px] font-mono text-neutral-500 shrink-0">
                          {cmd.command}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {composerError && (
                  <div
                    role="alert"
                    className="mb-1.5 px-2.5 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-[11px] text-rose-400 flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{composerError}</span>
                    <button
                      type="button"
                      onClick={() => setComposerError(null)}
                      aria-label="Dismiss error"
                      className="cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}

                <form onSubmit={handleSendSubmit} className="space-y-1.5 sm:space-y-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    className="hidden"
                    onChange={handleFilePicked}
                  />

                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach Document"
                      aria-label="Attach document"
                      className={`p-1.5 sm:p-2 rounded-xl text-neutral-400 hover:text-neutral-200 transition-colors cursor-pointer shrink-0 ${
                        isLight ? 'hover:bg-slate-200 hover:text-slate-700' : 'hover:bg-neutral-800'
                      }`}
                    >
                      <Paperclip className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleVoiceRecording()}
                      title={isRecordingVoice ? 'Stop and send voice note' : 'Record Voice Note'}
                      aria-label={isRecordingVoice ? 'Stop and send voice note' : 'Record Voice Note'}
                      className={`p-1.5 sm:p-2 rounded-xl transition-all cursor-pointer shrink-0 ${
                        isRecordingVoice
                          ? 'bg-rose-500 text-white animate-pulse'
                          : isLight
                          ? 'text-neutral-500 hover:bg-slate-200'
                          : 'text-neutral-400 hover:bg-neutral-800'
                      }`}
                    >
                      <Mic className="w-4 h-4" />
                    </button>

                    <input
                      type="text"
                      placeholder={
                        isRecordingVoice
                          ? `Recording (${recordingSeconds}s)…`
                          : `Message @${activeConversation.peer.username || activeConversation.peer.displayName} (type / for Send money)…`
                      }
                      value={inputText}
                      onChange={(e) => handleComposerChange(e.target.value)}
                      onKeyDown={handleComposerKeyDown}
                      className={`flex-1 min-w-0 px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-colors ${
                        isLight
                          ? 'bg-white border-slate-300 text-slate-900'
                          : 'bg-neutral-900 border-neutral-800 text-neutral-100'
                      }`}
                    />

                    <button
                      type="submit"
                      disabled={!inputText.trim()}
                      className="px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-neutral-950 font-semibold text-xs transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm shrink-0"
                    >
                      <span className="hidden sm:inline">Send</span>
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[10px] sm:text-[11px] text-neutral-500 px-1">
                    <span className="truncate">
                      Type <span className="font-mono text-emerald-500">/</span> for Send money
                    </span>
                    <span className="font-mono truncate shrink-0">
                      {realtimeState === 'connected'
                        ? 'Realtime connected'
                        : realtimeState === 'connecting'
                        ? 'Connecting…'
                        : realtimeState === 'unavailable'
                        ? 'REST sync mode'
                        : 'Ready'}
                    </span>
                  </div>
                </form>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-neutral-400 p-6 sm:p-8 space-y-3 text-center">
              <MessageSquare className="w-11 h-11 text-emerald-500/40" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-neutral-200">
                  Select a conversation or search by @username
                </p>
                <p className="text-xs text-neutral-500 max-w-sm">
                  Message other WhalesVault members privately or send NGN and USDC directly inside a thread.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Dedicated In-Chat P2P Transfer Modal (PIN & Privy Approval strictly outside composer) */}
      {activeConversation && (
        <DirectTransferModal
          isOpen={showSendMoneyModal}
          onClose={() => setShowSendMoneyModal(false)}
          conversationId={activeConversation.id}
          peer={activeConversation.peer}
          customerId={myUserId}
          theme={theme}
          onConfirmedMessage={(msg) => {
            shouldScrollToBottomRef.current = true;
            upsertMessages(activeConversation.id, [msg]);
          }}
          onRefreshThread={() => {
            void MessagesService.getMessages(activeConversation.id, myUserId, { limit: 30 }).then(
              (res) => {
                if (res.success && res.data) {
                  upsertMessages(activeConversation.id, res.data.messages, {
                    hasMoreHistory: res.data.hasMore,
                    nextCursor: res.data.nextCursor,
                  });
                }
              }
            );
            void onRefreshInbox();
          }}
          onShowToast={onShowToast}
        />
      )}
    </div>
  );
};
