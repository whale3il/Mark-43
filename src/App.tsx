import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  INITIAL_ACCOUNTS,
  INITIAL_TRANSACTIONS,
  INITIAL_BENEFICIARIES,
  INITIAL_BILLS,
  INITIAL_SESSIONS,
  USER_PROFILE,
  INITIAL_TICKETS
} from './data/mockData';
import {
  BankAccount,
  Transaction,
  Beneficiary,
  PaymentCard,
  BillPayment,
  SavingsGoal,
  CurrencyCode
} from './types/banking';
import {
  SupportAgent,
  SupportConversation,
  SupportTicket
} from './types/support';
import { Header } from './components/Header';
import { Sidebar, NavTab } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { AccountsView } from './components/AccountsView';
import { TransfersView } from './components/TransfersView';
import { CardsView } from './components/CardsView';
import { AnalyticsView } from './components/AnalyticsView';
import { SavingsBudgetsView } from './components/SavingsBudgetsView';
import { BillsView } from './components/BillsView';
import { SecurityView } from './components/SecurityView';
import { SupportView } from './components/SupportView';
import { MessagesView } from './components/MessagesView';
import { TransactionReceiptModal } from './components/TransactionReceiptModal';
import { OpenVaultModal } from './components/OpenVaultModal';
import { LoginView } from './components/auth/LoginView';
import { SignUpView } from './components/auth/SignUpView';
import { LandingPage } from './components/LandingPage';
import { WelcomeOnboardingView } from './components/onboarding/WelcomeOnboardingView';
import { AccountReadinessView } from './components/onboarding/AccountReadinessView';
import { PinReminderBanner } from './components/onboarding/PinReminderBanner';
import { UserProfileModal } from './components/UserProfileModal';
import { AuthService } from './services/authService';
import { BankingService } from './services/bankingService';
import { OnboardingService } from './services/onboardingService';
import { SupportService } from './services/supportService';
import { getSupportStaffDirectory } from './services/supportStaffDirectoryService';
import { realtimeClient } from './services/realtimeClient';
import { mergeMessages } from './services/supportNormalizers';
import { createInboxRealtime } from './services/ablyService';
import { buildApiUrl } from './services/apiClient';
import { customerCallManager, setCustomerPeerNameResolver } from './services/customerCallService';
import { messagesCallManager, setMessagesCallPeerNameResolver } from './services/messagesCallService';
import {
  MessagesService,
  mergeDirectMessages,
  subscribeCrossTabSync,
} from './services/messagesService';
import { DirectConversation } from './types/messages';
import {
  CUSTOMER_TAB_STORAGE_KEY,
  DASHBOARD_ROUTE,
  HistoryWindow,
  PublicAuthMode,
  buildCustomerPath,
  buildPublicAuthPath,
  createCustomerRouter,
  hasParent,
  makeRoute,
  parseCustomerLocation,
  parsePublicAuthPath,
  CustomerRoute,
} from './utils/customerNavigation';
import { CallOverlay } from './components/support/CallOverlay';
import { AuthUser } from './types/auth';
import { BackendOnboardingState } from './types/onboarding';
import { CheckCircle2, Menu, X, LogOut } from 'lucide-react';
import { isSupabaseAuthRedirect, supabase } from './lib/supbase';
import PrivyAuthBridge, { PrivyBridgeState } from './components/PrivyAuthBridge';
import { useAccountReadiness } from './hooks/useAccountReadiness';
import { useNotifications } from './hooks/useNotifications';
import { CardsService, CardCapabilities } from './services/cardsService';
import { classifySessionResponse } from './utils/sessionRestore';
import { ReadinessService } from './services/readinessService';

const READINESS_DONE_PREFIX = 'whalesVault:readiness-complete:';

// The URL is the source of truth for the current page (no guessing from storage). '/' and unknown paths mean "no page
// chosen yet": the dashboard is shown and the URL is normalised once the session is confirmed.
function readInitialRouteState(): CustomerRoute {
  if (typeof window === 'undefined') return DASHBOARD_ROUTE;
  return parseCustomerLocation(window.location.pathname, window.location.search) ?? DASHBOARD_ROUTE;
}

function readInitialAuthMode(): PublicAuthMode {
  if (typeof window === 'undefined') return 'landing';
  const publicMode = parsePublicAuthPath(window.location.pathname);
  if (publicMode) return publicMode;
  if (parseCustomerLocation(window.location.pathname, window.location.search)) return 'login';
  return 'landing';
}

function isReadinessMarkedComplete(userId: string): boolean {
  if (!userId) return false;
  try {
    return window.sessionStorage.getItem(`${READINESS_DONE_PREFIX}${userId}`) === '1';
  } catch {
    return false;
  }
}

function markReadinessComplete(userId: string): void {
  if (!userId) return;
  try {
    window.sessionStorage.setItem(`${READINESS_DONE_PREFIX}${userId}`, '1');
  } catch {
    // Ignore disabled storage.
  }
}

function clearReadinessMarker(userId: string): void {
  if (!userId) return;
  try {
    window.sessionStorage.removeItem(`${READINESS_DONE_PREFIX}${userId}`);
  } catch {
    // Ignore disabled storage.
  }
}

type PostAuthStage = 'idle' | 'resolving' | 'welcome' | 'readiness' | 'dashboard';

export default function App() {
  // Customer navigation + History API state (Back, Forward, reload). One URL per page; see utils/customerNavigation.ts
  const initialRoute = useRef(readInitialRouteState()).current;
  const router = useRef(
    createCustomerRouter(
      (typeof window !== 'undefined' ? window : { location: { pathname: '/', search: '' }, history: {} }) as unknown as HistoryWindow
    )
  ).current;
  // A protected link opened while signed out: remember the (validated, internal) destination so sign-in lands there.
  const intendedRouteRef = useRef<CustomerRoute | null>(
    typeof window !== 'undefined' ? parseCustomerLocation(window.location.pathname, window.location.search) : null
  );
  const [activeTab, setActiveTabState] = useState<NavTab>(initialRoute.tab);
  const [activeMessageThreadId, setActiveMessageThreadId] = useState<string | null>(initialRoute.threadId);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(initialRoute.accountId);
  const [analyticsRange, setAnalyticsRange] = useState<string | null>(initialRoute.range);
  const [maskBalance, setMaskBalance] = useState<boolean>(false);
  const [currency] = useState<CurrencyCode>('USD');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const theme = 'dark' as const;

  const applyRoute = useCallback((route: CustomerRoute) => {
    setActiveTabState(route.tab);
    setActiveMessageThreadId(route.threadId);
    setActiveAccountId(route.accountId);
    setAnalyticsRange(route.range);
  }, []);

  /** Normal navigation PUSHES one history entry; pass historyMode:'replace' for corrections that must not add one. */
  const setActiveTab = useCallback(
    (
      nextTab: NavTab,
      options?: { threadId?: string | null; accountId?: string | null; range?: string | null; historyMode?: 'push' | 'replace' }
    ) => {
      const route = makeRoute(nextTab, {
        threadId: options?.threadId ?? null,
        accountId: options?.accountId ?? null,
        range: options?.range ?? null,
      });
      applyRoute(route);
      router.navigate(route, options?.historyMode ?? 'push');
    },
    [applyRoute, router]
  );

  const navigateToMessageThread = useCallback(
    (threadId: string | null) => setActiveTab('messages', { threadId }),
    [setActiveTab]
  );
  const navigateToAccount = useCallback(
    (accountId: string | null) => setActiveTab('accounts', { accountId }),
    [setActiveTab]
  );
  const changeAnalyticsRange = useCallback(
    // A filter change is a refinement of the same page: replace, so Back leaves the page instead of stepping through filters.
    (range: string) => setActiveTab('analytics', { range, historyMode: 'replace' }),
    [setActiveTab]
  );

  /** In-app Back: identical to the browser Back when an in-app entry exists, otherwise the parent page. */
  const goBack = useCallback(() => {
    const parent = router.back();
    if (parent) applyRoute(parent);
  }, [applyRoute, router]);

  useEffect(() => {
    const onPopState = () => {
      if (!currentUserRef.current) {
        const publicMode = parsePublicAuthPath(window.location.pathname);
        if (publicMode) {
          setAuthMode(publicMode);
          return;
        }
        if (parseCustomerLocation(window.location.pathname, window.location.search)) {
          setAuthMode('login');
          return;
        }
        setAuthMode('landing');
        return;
      }
      const next = router.current();
      if (next) applyRoute(next);
      else applyRoute(DASHBOARD_ROUTE); // '/' or an unknown path: no page chosen
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [applyRoute, router]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('light');
    root.classList.add('dark');
    try {
      localStorage.removeItem('aureus_theme');
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const [supportUnreadCount, setSupportUnreadCount] = useState<number>(0);
  const [staffList, setStaffList] = useState<SupportAgent[]>([]);
  const [supportConversations, setSupportConversations] = useState<SupportConversation[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>(INITIAL_TICKETS);

  const [directConversations, setDirectConversations] = useState<DirectConversation[]>([]);
  const [directInboxLoading, setDirectInboxLoading] = useState<boolean>(false);
  const [directInboxError, setDirectInboxError] = useState<string | null>(null);
  const [directInboxUnavailable, setDirectInboxUnavailable] = useState<boolean>(false);
  const messagesUnreadCount = directConversations.reduce((sum, c) => sum + c.unreadCount, 0);

  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const currentUserRef = useRef<AuthUser | null>(null);
  currentUserRef.current = currentUser;
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authAttempt, setAuthAttempt] = useState(0);
  const [showAuthStatus, setShowAuthStatus] = useState(false);
  const googleRedirectHandled = useRef(false);
  const wasGoogleRedirectRef = useRef(false);
  const sessionRestore = useRef<ReturnType<typeof AuthService.restoreCustomerSession> | null>(null);
  const [authMode, setAuthMode] = useState<PublicAuthMode>(() => readInitialAuthMode());

  const navigateAuth = useCallback((nextMode: PublicAuthMode, historyMode: 'push' | 'replace' = 'push') => {
    setAuthMode(nextMode);
    if (typeof window === 'undefined') return;
    const target = buildPublicAuthPath(nextMode);
    const current = `${window.location.pathname}${window.location.search}`;
    if (current === target) return;
    const rawIdx = (window.history.state as { wv?: number; idx?: number } | null)?.idx;
    const idx = Number.isInteger(rawIdx) ? (rawIdx as number) : 0;
    try {
      if (historyMode === 'replace') {
        window.history.replaceState({ wv: 1, idx }, '', target);
      } else {
        window.history.pushState({ wv: 1, idx: idx + 1 }, '', target);
      }
    } catch {
      // Ignore History API restrictions in embedded contexts.
    }
  }, []);

  const [postAuthStage, setPostAuthStage] = useState<PostAuthStage>('idle');
  const [onboardingState, setOnboardingState] = useState<BackendOnboardingState | null>(null);
  const [sessionConfirmedInitially, setSessionConfirmedInitially] = useState<boolean>(false);
  const [privyState, setPrivyState] = useState<PrivyBridgeState | null>(null);
  const [privyRetryTrigger, setPrivyRetryTrigger] = useState<number>(0);
  const [pinReminderVisible, setPinReminderVisible] = useState<boolean>(false);
  const [pinReminderBusy, setPinReminderBusy] = useState<boolean>(false);
  const postAuthAttemptRef = useRef<number>(0);
  const pinStatusCheckedUserRef = useRef<string | null>(null);

  const handleTriggerPrivyRetry = useCallback(() => {
    setPrivyRetryTrigger((n) => n + 1);
  }, []);

  const readiness = useAccountReadiness({
    customerId: currentUser?.id ?? null,
    sessionConfirmedInitially,
    isReadinessVisible: postAuthStage === 'readiness',
    privyState,
    onTriggerPrivyRetry: handleTriggerPrivyRetry,
  });

  // Real, backend-persisted notifications (bell list + unread count + Clear). No demo or locally derived entries.
  const notificationsApi = useNotifications(currentUser?.id ?? null, postAuthStage === 'dashboard');

  const beginPostAuthFlow = useCallback(
    async (
      user: AuthUser,
      origin: 'signup' | 'login' | 'google' | 'session_restore'
    ) => {
      const attemptId = ++postAuthAttemptRef.current;
      if (origin !== 'session_restore') {
        clearReadinessMarker(user.id);
        // Land on the page the customer asked for (or the dashboard) by REPLACING the sign-in entry, so Back never
        // returns to a temporary sign-in/callback state while the session is valid.
        const target = intendedRouteRef.current ?? DASHBOARD_ROUTE;
        intendedRouteRef.current = null;
        applyRoute(target);
        router.navigate(target, 'replace');
      }

      setCurrentUser(user);
      // Only a flow that just completed GET /api/auth/me (session restore, Google redirect sync) may start at 25%.
      // Email signup/OTP and password sign-in return a user object but have NOT been confirmed by /me yet,
      // so the readiness hook must call /me itself before Privy is allowed to request a wallet token.
      setSessionConfirmedInitially(origin === 'session_restore' || origin === 'google');
      setPrivyState(null);
      setPrivyRetryTrigger(0);
      setPinReminderVisible(false);
      pinStatusCheckedUserRef.current = null;
      setPostAuthStage('resolving');

      const obRes = await OnboardingService.getOnboardingState(user, origin);
      if (postAuthAttemptRef.current !== attemptId) return;

      if (!obRes.success) {
        // Never guess whether a customer is new or returning. Offer a retry instead.
        setCurrentUser(null);
        setPostAuthStage('idle');
        setAuthError(obRes.error || 'Unable to check your account setup. Please retry.');
        return;
      }

      setOnboardingState(obRes.data);
      if (!obRes.data.completed) {
        setPostAuthStage('welcome');
        return;
      }

      if (origin === 'session_restore' && isReadinessMarkedComplete(user.id)) {
        // A browser marker alone is not proof: confirm against the real auth, wallet and account state first.
        const server = await ReadinessService.get();
        if (attemptId !== postAuthAttemptRef.current) return;
        if (server?.complete) {
          setPostAuthStage('dashboard');
          return;
        }
        if (server) clearReadinessMarker(user.id); // state regressed (e.g. account no longer ACTIVE): rebuild from the real milestone
        else {
          // Backend unreachable: do not guess. Show the existing retry screen instead of opening the dashboard blind.
          throw new Error('Unable to confirm your account status. Please retry.');
        }
      }

      setPostAuthStage('readiness');
    },
    []
  );

  const handleOpenDashboard = useCallback(() => {
    if (currentUser?.id) {
      markReadinessComplete(currentUser.id);
    }
    setPostAuthStage('dashboard');
  }, [currentUser?.id]);

  // Backend-backed customer inbox. Never substitute simulated conversations.
  // The list endpoint only returns each conversation's last message, so refreshes MERGE into
  // existing state (keeping loaded history) instead of replacing it. There is no global
  // assignment channel, so assignment/closure changes are picked up by periodic refresh.
  const customerName = `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim() || 'Private Client';
  const customerTierForSupport = currentUser?.clientTier || 'STANDARD';
  const staffListRef = useRef<SupportAgent[]>([]);
  staffListRef.current = staffList;
  const refreshSupportRef = useRef<null | (() => Promise<void>)>(null);
  const supportConversationsRef = useRef<SupportConversation[]>([]);
  supportConversationsRef.current = supportConversations;
  useEffect(() => {
    if (!currentUser?.id || postAuthStage !== 'dashboard') return;
    const userId = currentUser.id;
    let cancelled = false;
    const refresh = async () => {
      const response = await SupportService.getConversations({
        customerId: userId,
        customerName,
        customerTier: customerTierForSupport,
        staffList: staffListRef.current,
      });
      if (cancelled) return;
      if (!(response.success && response.data)) {
        console.error('Could not load customer support inbox:', response.error);
        return;
      }
      const fetched = response.data;
      setSupportConversations((prev) => {
        const known = new Map(prev.map((c) => [c.id, c]));
        const merged = fetched.map((next) => {
          const old = known.get(next.id);
          if (!old) return next;
          return {
            ...old,
            ...next,
            // keep subject/category the customer typed and any loaded history
            subject: old.subject !== 'Support inquiry' ? old.subject : next.subject,
            category: old.category,
            messages: mergeMessages(old.messages, next.messages),
            historyLoaded: old.historyLoaded,
            // Unread is persisted server-side (receipts); the list endpoint is authoritative.
            unreadCount: next.unreadCount,
          };
        });
        // Keep conversations created locally that the server list does not include yet.
        const fetchedIds = new Set(fetched.map((c) => c.id));
        const localOnly = prev.filter((c) => !fetchedIds.has(c.id) && c.id);
        return [...merged, ...localOnly];
      });
    };
    refreshSupportRef.current = refresh;
    void refresh();
    // Push (inbox channel) drives updates; this slow poll is only a safety net.
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void refresh();
    }, 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
      refreshSupportRef.current = null;
    };
  }, [currentUser?.id, postAuthStage, staffList.length]);

  const refreshDirectInboxRef = useRef<null | (() => Promise<void>)>(null);
  const directConversationsRef = useRef<DirectConversation[]>([]);
  directConversationsRef.current = directConversations;

  const refreshDirectInbox = useCallback(async () => {
    if (!currentUser?.id) return;
    const userId = currentUser.id;
    setDirectInboxLoading(true);
    const res = await MessagesService.getConversations(userId);
    setDirectInboxLoading(false);

    if (!res.success || !res.data) {
      setDirectInboxUnavailable(Boolean(res.unavailable));
      setDirectInboxError(res.error || 'Unable to load direct messages.');
      return;
    }

    setDirectInboxUnavailable(false);
    setDirectInboxError(null);
    const fetched = res.data;
    setDirectConversations((prev) => {
      const known = new Map(prev.map((c) => [c.id, c]));
      const merged = fetched.map((next) => {
        const old = known.get(next.id);
        if (!old) return next;
        return {
          ...old,
          ...next,
          messages: mergeDirectMessages(old.messages, next.messages),
          hasMoreHistory: old.historyLoaded ? old.hasMoreHistory : next.hasMoreHistory,
          nextCursor: old.historyLoaded ? old.nextCursor : next.nextCursor,
          historyLoaded: old.historyLoaded,
          unreadCount: next.unreadCount,
        };
      });
      const fetchedIds = new Set(fetched.map((c) => c.id));
      const localOnly = prev.filter((c) => !fetchedIds.has(c.id) && c.id);
      return [...merged, ...localOnly];
    });
  }, [currentUser?.id]);

  refreshDirectInboxRef.current = refreshDirectInbox;

  useEffect(() => {
    if (!currentUser?.id || postAuthStage !== 'dashboard') return;
    void refreshDirectInbox();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void refreshDirectInboxRef.current?.();
      }
    }, 30000);
    return () => {
      clearInterval(timer);
    };
  }, [currentUser?.id, postAuthStage, refreshDirectInbox]);

  // Keep unread counts consistent when another tab reads a thread or tab regains focus
  useEffect(() => {
    if (!currentUser?.id || postAuthStage !== 'dashboard') return;
    const unsubCrossTab = subscribeCrossTabSync((ev) => {
      if (ev.type === 'thread:read' && ev.conversationId) {
        setDirectConversations((prev) =>
          prev.map((c) => (c.id === ev.conversationId ? { ...c, unreadCount: 0 } : c))
        );
        void notificationsApi.refresh();
        void refreshDirectInboxRef.current?.();
      } else if (ev.type === 'conversation:updated') {
        if (ev.conversationId) {
          setSupportConversations((prev) =>
            prev.map((c) => (c.id === ev.conversationId ? { ...c, unreadCount: 0 } : c))
          );
          void notificationsApi.refresh();
        }
        void refreshSupportRef.current?.();
        void refreshDirectInboxRef.current?.();
      }
    });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshDirectInboxRef.current?.();
        void refreshSupportRef.current?.();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubCrossTab();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [currentUser?.id, postAuthStage]);

  // Keep Support badge synced directly from authoritative supportConversations
  useEffect(() => {
    const total = supportConversations.reduce((sum, c) => sum + c.unreadCount, 0);
    setSupportUnreadCount(total);
  }, [supportConversations]);

  // Private realtime inbox: assignment, closure, new messages and incoming calls reach the customer
  // wherever they are in the app, without a manual refresh.
  useEffect(() => {
    if (!currentUser?.id || postAuthStage !== 'dashboard') return;
    customerCallManager.setSelf(currentUser.id);
    messagesCallManager.setSelf(currentUser.id);
    const inbox = createInboxRealtime({
      userId: currentUser.id,
      tokenUrl: buildApiUrl('/ably/token'),
      portal: 'customer',
      onEvent: (name, data) => {
        if (name.startsWith('call:')) {
          const convId = String(data?.conversationId || '');
          const callId = String(data?.callId || '');
          const isDirectCall =
            data?.scope === 'messages' ||
            directConversationsRef.current.some((c) => c.id === convId) ||
            (callId && messagesCallManager.getState().callId === callId);
          if (isDirectCall) {
            messagesCallManager.handleInboxEvent(name, data);
          } else {
            customerCallManager.handleInboxEvent(name, data);
          }
          return;
        }
        // notification:changed (another tab/device read or cleared, or a new event was recorded)
        if (name === 'notification:changed') {
          void notificationsApi.refresh();
          return;
        }
        // conversation:assigned | updated | closed | message
        void notificationsApi.refresh();
        void refreshSupportRef.current?.();
        void refreshDirectInboxRef.current?.();
      },
      onResync: () => {
        void refreshSupportRef.current?.();
        void refreshDirectInboxRef.current?.();
      },
    });
    inbox.start();
    return () => inbox.stop();
  }, [currentUser?.id, postAuthStage]);

  useEffect(() => {
    setCustomerPeerNameResolver(
      (conversationId) =>
        supportConversationsRef.current.find((c) => c.id === conversationId)?.agent.name || 'Your specialist'
    );
    setMessagesCallPeerNameResolver(
      (conversationId) =>
        directConversationsRef.current.find((c) => c.id === conversationId)?.peer.displayName || 'WhalesVault Member'
    );
  }, []);

  // Staff availability/capacity changes have no push channel: refresh the directory periodically.
  useEffect(() => {
    if (!currentUser?.id || postAuthStage !== 'dashboard') return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void getSupportStaffDirectory().then((res) => {
        if (res.success && res.data) setStaffList(res.data);
      });
    }, 30000);
    return () => clearInterval(timer);
  }, [currentUser?.id, postAuthStage]);

  const [showProfileModal, setShowProfileModal] = useState<boolean>(false);
  const [profileFocus, setProfileFocus] = useState<'photo' | undefined>(undefined);

  useEffect(() => {
    let active = true;
    const statusTimer = window.setTimeout(() => setShowAuthStatus(true), 300);

    async function loadCustomerSession() {
      if (isSupabaseAuthRedirect && !googleRedirectHandled.current && supabase) {
        wasGoogleRedirectRef.current = true;
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;

        const session = data.session;
        if (session) {
          const response = await AuthService.syncGoogleUser(
            session.access_token,
            session.refresh_token
          );
          if (!response.success || !response.data) {
            throw new Error('Unable to complete Google sign-in. Please retry.');
          }
        }
        googleRedirectHandled.current = true;
        if (window.location.pathname === '/auth/callback') {
          window.history.replaceState({}, '', '/');
        }
      }

      return AuthService.restoreCustomerSession();
    }

    async function restoreSession() {
      try {
        const response = await (sessionRestore.current ??= loadCustomerSession());
        if (!active) return;

        const verdict = classifySessionResponse(response);
        if (verdict === 'signed_out') return; // confirmed missing/expired: the sign-in screen shows at the same URL
        if (verdict === 'retry') throw new Error('Unable to check your session. Please retry.');

        const origin = wasGoogleRedirectRef.current ? 'google' : 'session_restore';
        wasGoogleRedirectRef.current = false;
        await beginPostAuthFlow(response.data, origin);
      } catch (err) {
        if (active) {
          setAuthError(err instanceof Error ? err.message : 'Unable to check your session.');
        }
      } finally {
        window.clearTimeout(statusTimer);
        if (active) {
          sessionRestore.current = null;
          setAuthLoading(false);
        }
      }
    }

    void restoreSession();
    return () => {
      active = false;
      window.clearTimeout(statusTimer);
    };
  }, [authAttempt, beginPostAuthFlow]);

  // Once the session is confirmed and the dashboard is open, make the URL canonical IN PLACE (replace, never push):
  // '/', '/auth/callback' and legacy ?tab= links become the real page URL, so Back can never return to a
  // temporary sign-in/callback entry.
  useEffect(() => {
    if (!currentUser || postAuthStage !== 'dashboard') return;
    router.normalize(makeRoute(activeTab, { threadId: activeMessageThreadId, accountId: activeAccountId, range: analyticsRange }));
  }, [currentUser?.id, postAuthStage, router]);

  const [accounts, setAccounts] = useState<BankAccount[]>(INITIAL_ACCOUNTS);
  const [transactions, setTransactions] = useState<Transaction[]>(INITIAL_TRANSACTIONS);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>(INITIAL_BENEFICIARIES);
  const [cards, setCards] = useState<PaymentCard[]>([]);
  const [cardCapabilities, setCardCapabilities] = useState<CardCapabilities | null>(null);
  const [cardsLoading, setCardsLoading] = useState<boolean>(false);
  const [cardsError, setCardsError] = useState<string | null>(null);

  const loadCards = useCallback(async () => {
    setCardsLoading(true);
    const res = await CardsService.list();
    setCardsLoading(false);
    if (res.success && res.data) {
      setCards(res.data.cards);
      setCardCapabilities(res.data.capabilities);
      setCardsError(null);
    } else {
      setCardsError(res.error || 'Unable to load your cards.');
    }
  }, []);

  // Cards come only from GET /api/cards for the signed-in customer (never demo data).
  useEffect(() => {
    if (!currentUser?.id || postAuthStage !== 'dashboard') {
      setCards([]);
      setCardCapabilities(null);
      return;
    }
    void loadCards();
  }, [currentUser?.id, postAuthStage, loadCards]);
  const [bills, setBills] = useState<BillPayment[]>(INITIAL_BILLS);
  const [sessions, setSessions] = useState(INITIAL_SESSIONS);

  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [showNewVaultModal, setShowNewVaultModal] = useState(false);

  // One-time transaction PIN reminder. The backend decides (POST /api/security/transaction-pin/reminder/claim):
  // it answers show:true exactly once per customer, only when no PIN exists and welcome is finished, so a refresh,
  // a second tab or another device never shows it again. Nothing about the reminder is stored in the browser.
  useEffect(() => {
    if (postAuthStage !== 'dashboard' || !currentUser?.id) return;
    const userId = currentUser.id;
    if (pinStatusCheckedUserRef.current === userId) return;
    pinStatusCheckedUserRef.current = userId;

    void OnboardingService.claimPinReminder().then((res) => {
      // Ignore the answer if the customer signed out meanwhile (the ref is reset on sign-out).
      if (pinStatusCheckedUserRef.current !== userId) return;
      if (res.success && res.show) setPinReminderVisible(true);
    });
  }, [postAuthStage, currentUser?.id]);

  const dismissPinReminderBanner = useCallback(
    (navigateToSecurity: boolean) => {
      // "Later" only hides the banner; PIN setup stays available under Security.
      setPinReminderVisible(false);
      if (navigateToSecurity) setActiveTab('security');
    },
    []
  );

  // Retains existing sign-out approach, including Supabase signOut and AuthService.logout.
  const handleLogout = () => {
    const signingOutUserId = currentUser?.id;
    postAuthAttemptRef.current += 1;
    void supabase?.auth.signOut();
    void AuthService.logout();
    localStorage.removeItem('whales_token');
    localStorage.removeItem('aureus_token');
    if (signingOutUserId) {
      clearReadinessMarker(signingOutUserId);
    }
    try {
      window.sessionStorage.removeItem(CUSTOMER_TAB_STORAGE_KEY);
    } catch {
      // Session storage may be disabled.
    }
    setAuthError(null);
    intendedRouteRef.current = null;
    applyRoute(DASHBOARD_ROUTE);
    router.reset(); // '/' replaces the protected URL: Back/Forward can never show customer data after sign-out
    setCurrentUser(null);
    setPostAuthStage('idle');
    setOnboardingState(null);
    setSessionConfirmedInitially(false);
    setPrivyState(null);
    setPrivyRetryTrigger(0);
    setPinReminderVisible(false);
    setPinReminderBusy(false);
    pinStatusCheckedUserRef.current = null;
    setAuthMode('landing');
    setMobileMenuOpen(false);
    showToast('Session locked. Signed out successfully.');
  };

  useEffect(() => {
    const fetchServerData = async () => {
      try {
        const [bankRes, staffRes] = await Promise.all([
          BankingService.getDashboard(),
          getSupportStaffDirectory()
        ]);

        if (bankRes.success && bankRes.data) {
          if (bankRes.data.accounts) setAccounts(bankRes.data.accounts);
          if (bankRes.data.transactions) setTransactions(bankRes.data.transactions);
          if (bankRes.data.beneficiaries) setBeneficiaries(bankRes.data.beneficiaries);
          if (bankRes.data.bills) setBills(bankRes.data.bills);
          if (bankRes.data.sessions) setSessions(bankRes.data.sessions);
        }

        if (staffRes.success && staffRes.data) {
          setStaffList(staffRes.data);
        } else {
          // Never display fabricated staff if the real API is unavailable.
          setStaffList([]);
          console.error('Could not load real staff directory:', staffRes.error);
        }
      } catch (err) {
        console.error('Initial dashboard sync error:', err);
      }
    };

    // Only subscribe and load customer data when signed in and past onboarding readiness.
    if (!currentUser || postAuthStage !== 'dashboard') return;
    void fetchServerData();

    const unsubscribe = realtimeClient.subscribe((eventType, payload) => {
      if (eventType === 'account:created') {
        setAccounts((prev) => {
          if (prev.some((a) => a.id === payload.id)) return prev;
          return [...prev, payload];
        });
      } else if (eventType === 'account:updated') {
        setAccounts((prev) => prev.map((a) => (a.id === payload.id ? { ...a, ...payload } : a)));
      } else if (eventType === 'transaction:created') {
        setTransactions((prev) => {
          if (prev.some((t) => t.id === payload.id)) return prev;
          return [payload, ...prev];
        });
      } else if (eventType === 'transfer:executed') {
        if (payload.account) {
          setAccounts((prev) => prev.map((a) => (a.id === payload.account.id ? { ...a, ...payload.account } : a)));
        }
        if (payload.transaction) {
          setTransactions((prev) => [payload.transaction, ...prev.filter((t) => t.id !== payload.transaction.id)]);
        }
      } else if (eventType === 'card:updated') {
        setCards((prev) => prev.map((c) => (c.id === payload.id ? { ...c, ...payload } : c)));
      } else if (eventType === 'card:created') {
        setCards((prev) => [...prev, payload]);
      } else if (eventType === 'bill:paid') {
        if (payload.bill) {
          setBills((prev) => prev.map((b) => (b.id === payload.bill.id ? { ...b, ...payload.bill } : b)));
        }
        if (payload.account) {
          setAccounts((prev) => prev.map((a) => (a.id === payload.account.id ? { ...a, ...payload.account } : a)));
        }
      } else if (eventType === 'bill:updated') {
        setBills((prev) => prev.map((b) => (b.id === payload.id ? { ...b, ...payload } : b)));
      } else if (eventType === 'bill:created') {
        setBills((prev) => [...prev, payload]);
      } else if (eventType === 'session:revoked') {
        setSessions((prev) => prev.filter((s) => s.id !== payload.id));
      } else if (eventType === 'beneficiary:created') {
        setBeneficiaries((prev) => [...prev, payload]);
      } else if (eventType === 'beneficiary:deleted') {
        setBeneficiaries((prev) => prev.filter((b) => b.id !== payload.id));
      }
    });

    return () => { unsubscribe(); };
  }, [currentUser?.id, postAuthStage]);

  const handleExecuteTransfer = async (transfer: {
    sourceAccountId: string;
    beneficiaryId: string;
    amount: number;
    memo: string;
    speed: string;
  }) => {
    try {
      const res = await BankingService.executeTransfer(transfer);
      if (res.success && res.data) {
        setTransactions((prev) => [res.data!, ...prev.filter((t) => t.id !== res.data!.id)]);
        // Balance is refreshed from authoritative server events, rather than deducted twice.
        showToast(`Disbursement of $${transfer.amount.toLocaleString()} transmitted via Fedwire.`);
      } else {
        showToast('Transfer was not confirmed. Please check the transaction status.');
      }
    } catch (err) {
      console.error('Transfer failed:', err);
      showToast('Transfer failed. Your displayed balance has not been changed.');
    }
  };

  const handleAddBeneficiary = async (newBen: Omit<Beneficiary, 'id'>) => {
    try {
      const res = await BankingService.addBeneficiary(newBen);
      if (res.success && res.data) {
        setBeneficiaries((prev) => [...prev.filter((b) => b.id !== res.data!.id), res.data!]);
        showToast(`Added ${res.data.name} to verified counterparty directory.`);
      } else {
        showToast('Unable to add counterparty.');
      }
    } catch (err) {
      console.error('Add beneficiary failed:', err);
      showToast('Unable to add counterparty.');
    }
  };

  const handleDeleteBeneficiary = async (id: string) => {
    try {
      const res = await BankingService.deleteBeneficiary(id);
      if (!res.success) {
        showToast('Unable to remove counterparty.');
        return;
      }
      setBeneficiaries((prev) => prev.filter((b) => b.id !== id));
      showToast('Counterparty removed.');
    } catch (err) {
      console.error('Delete beneficiary failed:', err);
      showToast('Unable to remove counterparty.');
    }
  };

  // Card changes are applied only after the backend confirms them. Today every card action needs a card-issuing
  // provider that is not connected, so the controls are disabled and these handlers only explain why.
  const handleUpdateCard = async (_updatedCard: PaymentCard) => {
    showToast('Card controls are unavailable until a card-issuing provider is connected.');
  };

  const handleIssueNewCard = async (_newCard: PaymentCard) => {
    showToast('Issuing cards is unavailable until a card-issuing provider is connected.');
  };

  const handlePayBill = async (billId: string) => {
    try {
      const res = await BankingService.payBill(billId);
      if (res.success) {
        showToast('Invoice settled.');
      } else {
        showToast('Invoice payment could not be confirmed.');
      }
    } catch (err) {
      console.error('Bill payment failed:', err);
      showToast('Invoice payment failed.');
    }
  };

  const handleToggleAutopay = async (billId: string) => {
    const target = bills.find((b) => b.id === billId);
    if (!target) return;
    const newStatus = !target.autoPay;
    try {
      const res = await BankingService.toggleAutopay(billId, newStatus);
      if (!res.success) {
        showToast('Unable to update autopay.');
        return;
      }
      setBills((prev) => prev.map((b) => (b.id === billId ? { ...b, autoPay: newStatus } : b)));
    } catch (err) {
      console.error('Toggle autopay failed:', err);
      showToast('Unable to update autopay.');
    }
  };

  const handleAddNewBill = async (bill: BillPayment) => {
    try {
      const res = await BankingService.addBill(bill);
      if (res.success && res.data) {
        setBills((prev) => [...prev.filter((b) => b.id !== res.data!.id), res.data!]);
        showToast(`Scheduled invoice added for ${res.data.billerName}.`);
      } else {
        showToast('Unable to schedule invoice.');
      }
    } catch (err) {
      console.error('Add bill failed:', err);
      showToast('Unable to schedule invoice.');
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    try {
      const res = await BankingService.revokeSession(sessionId);
      if (!res.success) {
        showToast('Unable to revoke device session.');
        return;
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      showToast('Device session revoked immediately.');
    } catch (err) {
      console.error('Session revocation failed:', err);
      showToast('Unable to revoke device session.');
    }
  };

  const handleCreateAccount = async (newAcc: BankAccount) => {
    try {
      const res = await BankingService.createAccount({
        accountCategoryTitle: newAcc.name,
        accountNickname: newAcc.name,
        accountType: newAcc.type,
        currency: newAcc.currency,
        dailyTransferLimit: 100000,
        initialDeposit: newAcc.balance
      });
      if (res.success && res.data) {
        setAccounts((prev) => {
          if (prev.some((a) => a.id === res.data!.id)) return prev;
          return [...prev, res.data!];
        });
        showToast(`Segregated vault "${res.data.name}" provisioned.`);
        if (res.data.currency === 'USD' && res.data.walletAddress) {
          showToast(`Linked USD Wallet provisioned: ${res.data.walletAddress.slice(0, 10)}...`);
        }
      } else {
        showToast('Unable to create account.');
      }
    } catch (err) {
      console.error('Create account failed:', err);
      showToast('Unable to create account.');
    }
  };

  const handleCreateTicket = async (ticket: SupportTicket) => {
    try {
      const res = await SupportService.createTicket({
        subject: ticket.subject,
        category: ticket.category,
        priority: ticket.priority,
        description: ticket.description,
        assignedAgent: ticket.assignedAgent,
        assignedAgentId: ticket.assignedAgentId,
        customerId: ticket.customerId,
        customerName: ticket.customerName
      });
      if (res.success) {
        setSupportTickets((prev) => [ticket, ...prev.filter((t) => t.id !== ticket.id)]);
        showToast(`Support ticket ${ticket.id} logged with desk.`);
      } else {
        showToast('Unable to submit support ticket.');
      }
    } catch (err) {
      console.error('Ticket creation failed:', err);
      showToast('Unable to submit support ticket.');
    }
  };

  const withPrivy = (content: React.ReactNode) => (
    <>
      {!authLoading && currentUser?.id && (
        <PrivyAuthBridge
          key={currentUser.id}
          customerId={currentUser.id}
          authReady={readiness.sessionConfirmed || sessionConfirmedInitially}
          retryTrigger={privyRetryTrigger}
          onStateChange={setPrivyState}
        />
      )}
      {content}
    </>
  );

  if (authLoading || authError) {
    return (
      <div
        className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center bg-neutral-950 text-neutral-300"
        aria-busy={authLoading}
      >
        {authLoading
          ? showAuthStatus && <p role="status">Checking your session…</p>
          : <>
              <p role="alert">{authError}</p>
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setAuthLoading(true);
                  setShowAuthStatus(false);
                  setAuthAttempt((attempt) => attempt + 1);
                }}
                className="rounded-lg bg-emerald-500 px-4 py-2 font-medium text-neutral-950"
              >
                Retry
              </button>
            </>}
      </div>
    );
  }

  if (!currentUser) {
    if (authMode === 'signup') {
      return withPrivy(
        <SignUpView
          onSuccess={(user) => {
            setAccounts(INITIAL_ACCOUNTS);
            void beginPostAuthFlow(user, 'signup');
          }}
          onNavigateToLogin={() => navigateAuth('login')}
          onBackToLanding={() => navigateAuth('landing')}
          theme={theme}
        />
      );
    }

    if (authMode === 'login') {
      return withPrivy(
        <LoginView
          onSuccess={(user) => {
            setAccounts(INITIAL_ACCOUNTS);
            void beginPostAuthFlow(user, 'login');
          }}
          onNavigateToSignUp={() => navigateAuth('signup')}
          onBackToLanding={() => navigateAuth('landing')}
          theme={theme}
        />
      );
    }

    return withPrivy(
      <LandingPage
        onGetStarted={() => navigateAuth('signup')}
        onSignIn={() => navigateAuth('login')}
      />
    );
  }

  if (postAuthStage === 'resolving') {
    return withPrivy(
      <div
        className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center bg-neutral-950 text-neutral-300"
        aria-busy={true}
      >
        <p role="status" className="text-sm">
          Checking your sign-in…
        </p>
      </div>
    );
  }

  if (postAuthStage === 'welcome') {
    return withPrivy(
      <WelcomeOnboardingView
        user={currentUser}
        initialOnboardingState={
          onboardingState ?? {
            completed: false,
            isNewCustomer: true,
            currentStep: 'WELCOME',
            pinReminderDismissed: false,
            pendingBackendIntegration: false,
          }
        }
        theme={theme}
        onUserUpdated={(updates) => {
          setCurrentUser((prev) => (prev ? { ...prev, ...updates } : prev));
        }}
        onComplete={() => {
          setPostAuthStage('readiness');
        }}
        onLogout={handleLogout}
      />
    );
  }

  if (postAuthStage === 'readiness') {
    return withPrivy(
      <AccountReadinessView
        readiness={readiness}
        theme={theme}
        onOpenDashboard={handleOpenDashboard}
        onLogout={handleLogout}
      />
    );
  }

  const isSupportWorkspace = activeTab === 'support';
  const isMessagesWorkspace = activeTab === 'messages';
  const isFullHeightWorkspace = isSupportWorkspace || isMessagesWorkspace;

  return withPrivy(
    <div className="h-dvh flex flex-col overflow-hidden bg-neutral-950 text-neutral-100 font-sans antialiased selection:bg-emerald-500/20 selection:text-emerald-300">
      {/* Customer Support gets the full viewport height without the header; Messages keeps header for Notification Bell access. */}
      {!isSupportWorkspace && (
        <Header
          maskBalance={maskBalance}
          setMaskBalance={setMaskBalance}
          notifications={notificationsApi.notifications}
          unreadCount={notificationsApi.unreadCount}
          onMarkNotificationRead={(id) => void notificationsApi.markRead(id)}
          onMarkNotificationUnread={(id) => void notificationsApi.markUnread(id)}
          onClearNotifications={() => void notificationsApi.clearAll()}
          onOpenTransfer={() => setActiveTab('transfers')}
          onNavigateSupport={() => setActiveTab('support')}
          supportUnreadCount={supportUnreadCount}
          user={currentUser}
          onLogout={handleLogout}
          onOpenProfile={(focus) => {
            setProfileFocus(focus);
            setShowProfileModal(true);
          }}
        />
      )}

      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-xl bg-neutral-900 border border-emerald-500/40 text-neutral-100 text-xs shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-5">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      <div className="flex-1 flex w-full min-h-0 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          setActiveTab={(tab) => setActiveTab(tab)}
          supportUnreadCount={supportUnreadCount}
          messagesUnreadCount={messagesUnreadCount}
          onLogout={handleLogout}
          theme={theme}
        />

        <main
          className={`flex-1 min-w-0 min-h-0 h-full max-w-full ${
            isFullHeightWorkspace
              ? 'p-1.5 sm:p-3 overflow-hidden flex flex-col'
              : 'p-4 md:p-8 overflow-y-auto'
          }`}
        >
          {currentUser && hasParent({ tab: activeTab, accountId: activeAccountId, threadId: activeMessageThreadId, range: analyticsRange }) &&
            (activeAccountId || (!router.canGoBack() && !isMessagesWorkspace)) && (
              <button
                type="button"
                onClick={goBack}
                aria-label="Back"
                className="mb-3 inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-neutral-200"
              >
                <span aria-hidden="true">←</span> Back
              </button>
            )}
          <div className={`md:hidden ${isFullHeightWorkspace ? 'mb-1.5 pb-1.5' : 'mb-2.5 pb-2'} flex items-center justify-between border-b shrink-0 border-neutral-800`}>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold capitalize text-neutral-300">
                {activeTab === 'support' ? 'Customer Support' : activeTab === 'messages' ? 'Messages' : activeTab}
              </span>
              {activeTab === 'support' && supportUnreadCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-emerald-500 text-neutral-950 font-bold">
                  {supportUnreadCount} unread
                </span>
              )}
              {activeTab === 'messages' && messagesUnreadCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-emerald-500 text-neutral-950 font-bold">
                  {messagesUnreadCount} unread
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className="p-1.5 rounded-lg border bg-neutral-900 border-neutral-800 text-neutral-400"
                title="Open navigation"
                aria-label="Open navigation"
                aria-expanded={mobileMenuOpen}
              >
                {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {mobileMenuOpen && (
            <div className={`md:hidden ${isFullHeightWorkspace ? 'mb-2' : 'mb-6'} p-3 rounded-xl border grid grid-cols-2 gap-2 text-xs shrink-0 max-h-[65dvh] overflow-y-auto bg-neutral-900 border-neutral-800`}>
              {[
                { id: 'dashboard', label: 'Dashboard' },
                { id: 'accounts', label: 'Accounts' },
                { id: 'transfers', label: 'Transfers' },
                { id: 'messages', label: `Messages (${messagesUnreadCount})` },
                { id: 'cards', label: 'Cards' },
                { id: 'analytics', label: 'Analytics' },
                { id: 'goals', label: 'Goals & Budgets' },
                { id: 'bills', label: 'Bills' },
                { id: 'security', label: 'Security' },
                { id: 'support', label: `Support (${supportUnreadCount})` }
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id as NavTab);
                    setMobileMenuOpen(false);
                  }}
                  className={`p-2 rounded-lg text-left transition-colors flex items-center justify-between ${
                    activeTab === tab.id
                      ? 'bg-emerald-500/10 text-emerald-400 font-semibold'
                      : 'text-neutral-400 hover:bg-neutral-800/50'
                  }`}
                >
                  <span>{tab.label}</span>
                  {((tab.id === 'support' && supportUnreadCount > 0) ||
                    (tab.id === 'messages' && messagesUnreadCount > 0)) && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  )}
                </button>
              ))}
              <button
                type="button"
                onClick={handleLogout}
                className="col-span-2 p-2 rounded-lg text-center bg-red-500/10 hover:bg-red-500/20 text-red-400 font-medium border border-red-500/25 flex items-center justify-center gap-2"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Log Out / Sign In</span>
              </button>
            </div>
          )}

          <>
             {activeTab === 'dashboard' && (
                <div className="space-y-6">
                  {pinReminderVisible && (
                    <PinReminderBanner
                      theme={theme}
                      busy={pinReminderBusy}
                      onSetPin={() => dismissPinReminderBanner(true)}
                      onLater={() => dismissPinReminderBanner(false)}
                    />
                  )}
                  <DashboardView
                    accounts={accounts}
                    transactions={transactions}
                    bills={bills}
                    maskBalance={maskBalance}
                    currency={currency}
                    onOpenTransfer={() => setActiveTab('transfers')}
                    onSelectTransaction={(tx) => setSelectedTransaction(tx)}
                    onNavigateTab={(tab) => setActiveTab(tab)}
                    onPayBillQuick={handlePayBill}
                    theme={theme}
                  />
                </div>
              )}

              {activeTab === 'accounts' && (
                <AccountsView
                  accounts={accounts}
                  transactions={transactions}
                  maskBalance={maskBalance}
                  currency={currency}
                  onOpenTransfer={() => setActiveTab('transfers')}
                  selectedAccountId={activeAccountId}
                  onSelectAccount={navigateToAccount}
                  onOpenNewVaultModal={() => setShowNewVaultModal(true)}
                  onSelectTransaction={(tx) => setSelectedTransaction(tx)}
                  theme={theme}
                />
              )}

              {activeTab === 'transfers' && (
                <TransfersView
                  customerId={currentUser.id}
                  accounts={accounts}
                  beneficiaries={beneficiaries}
                  currency={currency}
                  onExecuteTransfer={handleExecuteTransfer}
                  onAddBeneficiary={handleAddBeneficiary}
                  onDeleteBeneficiary={handleDeleteBeneficiary}
                />
              )}

              {activeTab === 'cards' && (
                <CardsView
                  cards={cards}
                  capabilities={cardCapabilities}
                  loading={cardsLoading}
                  loadError={cardsError}
                  onRetry={() => void loadCards()}
                  onUpdateCard={handleUpdateCard}
                  onIssueNewCard={handleIssueNewCard}
                  theme={theme}
                />
              )}

              {activeTab === 'analytics' && (
                <AnalyticsView range={analyticsRange} onRangeChange={changeAnalyticsRange} />
              )}

              {activeTab === 'goals' && (
                <SavingsBudgetsView />
              )}

              {activeTab === 'bills' && (
                <BillsView
                  bills={bills}
                  currency={currency}
                  onPayBill={handlePayBill}
                  onToggleAutopay={handleToggleAutopay}
                  onAddNewBill={handleAddNewBill}
                />
              )}

              {activeTab === 'security' && (
                <SecurityView
                  user={currentUser}
                  onOpenProfile={() => {
                    setProfileFocus(undefined);
                    setShowProfileModal(true);
                  }}
                  sessions={sessions}
                  onRevokeSession={handleRevokeSession}
                  onPinConfigured={() => {
                    setPinReminderVisible(false);
                    showToast('Transaction PIN configured.');
                  }}
                />
              )}

              {activeTab === 'messages' && (
                <div className="flex-1 min-h-0 flex flex-col">
                  <MessagesView
                    currentUser={{
                      id: currentUser.id,
                      username: currentUser.username,
                      name: currentUser.name || customerName || currentUser.email || 'WhalesVault Client',
                      avatarUrl: currentUser.avatarUrl,
                    }}
                    conversations={directConversations}
                    onConversationsChange={setDirectConversations}
                    selectedConversationId={activeMessageThreadId}
                    onSelectConversation={navigateToMessageThread}
                    onSelectTransaction={(tx) => setSelectedTransaction(tx)}
                    onRefreshInbox={refreshDirectInbox}
                    onShowToast={showToast}
                    inboxLoading={directInboxLoading}
                    inboxError={directInboxError}
                    inboxUnavailable={directInboxUnavailable}
                    theme={theme}
                  />
                </div>
              )}

              {activeTab === 'support' && (
                <div className="flex-1 min-h-0 flex flex-col">
                  <SupportView
                    staffList={staffList}
                    conversations={supportConversations}
                    tickets={supportTickets}
                    currentCustomer={{
                      id: currentUser.id === 'usr-demo-alexander' ? USER_PROFILE.id : currentUser.id,
                      name: currentUser.name || customerName || currentUser.email || 'WhalesVault Client',
                      clientTier: currentUser.clientTier || USER_PROFILE.clientTier,
                      avatarUrl: currentUser.avatarUrl
                    }}
                    onUnreadChange={(count) => setSupportUnreadCount(count)}
                    onUpdateConversations={(convs) => setSupportConversations(convs)}
                    onCreateTicket={handleCreateTicket}
                    theme={theme}
                  />
                </div>
              )}
            </>
        </main>
      </div>

      {selectedTransaction && (
        <TransactionReceiptModal
          transaction={selectedTransaction}
          onClose={() => setSelectedTransaction(null)}
          currency={currency}
        />
      )}

      {showNewVaultModal && (
        <OpenVaultModal
          onClose={() => setShowNewVaultModal(false)}
          onCreateAccount={handleCreateAccount}
        />
      )}

      <CallOverlay manager={customerCallManager} theme={theme} />
      <CallOverlay manager={messagesCallManager} theme={theme} />

      {showProfileModal && currentUser && (
        <UserProfileModal
          user={currentUser}
          focus={profileFocus}
          onOpenSecurity={() => setActiveTab('security')}
          onProfileSaved={(updates) => setCurrentUser((prev) => (prev ? { ...prev, ...updates } : prev))}
          onClose={() => {
            setShowProfileModal(false);
            setProfileFocus(undefined);
          }}
          onLogout={() => {
            setShowProfileModal(false);
            handleLogout();
          }}
          onOpenSupport={() => {
            setShowProfileModal(false);
            setActiveTab('support');
          }}
        />
      )}
    </div>
  );
}
