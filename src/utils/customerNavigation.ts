import type { NavTab } from '../components/Sidebar';

/**
 * Customer URL scheme and History API router.
 *
 *   /dashboard            /accounts            /accounts/:accountId      (current | savings | bills | usd-wallet)
 *   /transfers            /messages            /messages/:threadId
 *   /cards                /analytics?range=    /goals     /bills     /security     /support
 *
 * Rules
 *  - Every in-app navigation PUSHES one entry, so Back/Forward walk the real path (Dashboard > Accounts > Savings).
 *  - Programmatic corrections (login/callback clean-up, legacy URL upgrade, sign-out) REPLACE the entry.
 *  - history.state carries { wv: 1, idx } so the app knows whether an in-app previous entry exists. A page opened
 *    directly (idx 0) gets a sensible in-app Back destination: its parent route.
 *  - The URL never carries secrets. Only safe internal paths are accepted as a post-sign-in destination.
 */

export const CUSTOMER_TABS: readonly NavTab[] = [
  'dashboard', 'accounts', 'transfers', 'messages', 'cards', 'analytics', 'goals', 'bills', 'security', 'support',
];

/** Legacy key. The tab is no longer persisted: the URL is the source of truth. Still cleared on sign-out. */
export const CUSTOMER_TAB_STORAGE_KEY = 'whalesVault:last-customer-tab';

export const ACCOUNT_IDS = ['current', 'savings', 'bills', 'usd-wallet'] as const;
export const ANALYTICS_RANGES = ['30d', '90d', 'ytd'] as const;

export interface CustomerRoute {
  tab: NavTab;
  /** /accounts/:accountId */
  accountId: string | null;
  /** /messages/:threadId */
  threadId: string | null;
  /** /analytics?range= (shareable filter) */
  range: string | null;
}

/** Kept for existing callers. */
export type CustomerRouteState = CustomerRoute;

export const DASHBOARD_ROUTE: CustomerRoute = { tab: 'dashboard', accountId: null, threadId: null, range: null };

export function isValidCustomerTab(value: unknown): value is NavTab {
  return typeof value === 'string' && (CUSTOMER_TABS as readonly string[]).includes(value);
}

const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

export function makeRoute(tab: NavTab, extra: Partial<Omit<CustomerRoute, 'tab'>> = {}): CustomerRoute {
  return {
    tab,
    accountId: tab === 'accounts' ? extra.accountId ?? null : null,
    threadId: tab === 'messages' ? extra.threadId ?? null : null,
    range: tab === 'analytics' ? extra.range ?? null : null,
  };
}

/**
 * Parse a location. Returns null for paths that are not a customer page (so the caller can fall back).
 * Also understands the legacy `/?tab=accounts&thread=abc` format so old links keep working.
 */
export function parseCustomerLocation(pathname: string, search: string = ''): CustomerRoute | null {
  const params = new URLSearchParams(search);
  const parts = pathname.split('/').filter(Boolean);

  if (parts.length === 0) {
    const legacyTab = params.get('tab');
    if (isValidCustomerTab(legacyTab)) {
      const thread = params.get('thread');
      return makeRoute(legacyTab, { threadId: thread && SEGMENT.test(thread.trim()) ? thread.trim() : null });
    }
    return null;
  }

  const [head, id, ...rest] = parts;
  if (!isValidCustomerTab(head) || rest.length > 0) return null;

  if (head === 'accounts') {
    if (id !== undefined && !(ACCOUNT_IDS as readonly string[]).includes(id)) return null;
    return makeRoute('accounts', { accountId: id ?? null });
  }
  if (head === 'messages') {
    if (id !== undefined && !SEGMENT.test(id)) return null;
    return makeRoute('messages', { threadId: id ?? null });
  }
  if (id !== undefined) return null; // other pages have no nested segment
  const range = head === 'analytics' ? params.get('range') : null;
  return makeRoute(head, { range: range && (ANALYTICS_RANGES as readonly string[]).includes(range) ? range : null });
}

export function buildCustomerPath(route: CustomerRoute): string {
  let path = `/${route.tab}`;
  if (route.tab === 'accounts' && route.accountId) path += `/${encodeURIComponent(route.accountId)}`;
  if (route.tab === 'messages' && route.threadId) path += `/${encodeURIComponent(route.threadId)}`;
  if (route.tab === 'analytics' && route.range) path += `?range=${encodeURIComponent(route.range)}`;
  return path;
}

export function routesEqual(a: CustomerRoute, b: CustomerRoute): boolean {
  return buildCustomerPath(a) === buildCustomerPath(b);
}

/** Where an in-app Back goes when there is no in-app history (page opened directly in a new tab). */
export function parentRoute(route: CustomerRoute): CustomerRoute {
  if (route.tab === 'accounts' && route.accountId) return makeRoute('accounts');
  if (route.tab === 'messages' && route.threadId) return makeRoute('messages');
  if (route.tab === 'dashboard') return DASHBOARD_ROUTE;
  return DASHBOARD_ROUTE;
}

export function hasParent(route: CustomerRoute): boolean {
  return route.tab !== 'dashboard';
}

/**
 * Only same-origin customer paths may be used as a post-sign-in destination (no open redirects, no auth pages).
 * Returns the canonical path or null.
 */
export function safeInternalPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  const [path, query = ''] = value.split('?');
  const route = parseCustomerLocation(path, query ? `?${query}` : '');
  return route ? buildCustomerPath(route) : null;
}

export type PublicAuthMode = 'landing' | 'login' | 'signup';

export const CREATE_ACCOUNT_PATH = '/create-account';
export const SIGN_IN_PATH = '/login';

export function parsePublicAuthPath(pathname: string): PublicAuthMode | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') return 'landing';
  if (clean === CREATE_ACCOUNT_PATH || clean === '/signup') return 'signup';
  if (clean === SIGN_IN_PATH || clean === '/signin') return 'login';
  return null;
}

export function buildPublicAuthPath(mode: PublicAuthMode): string {
  if (mode === 'signup') return CREATE_ACCOUNT_PATH;
  if (mode === 'login') return SIGN_IN_PATH;
  return '/';
}

// ---- History API wrapper ---------------------------------------------------------------------------------------------

export interface HistoryWindow {
  location: { pathname: string; search: string; hash?: string };
  history: {
    state: unknown;
    pushState(state: unknown, title: string, url: string): void;
    replaceState(state: unknown, title: string, url: string): void;
    back(): void;
  };
}

interface WvState { wv: 1; idx: number }
const readIdx = (state: unknown): number =>
  state && typeof state === 'object' && (state as WvState).wv === 1 && Number.isInteger((state as WvState).idx) ? (state as WvState).idx : 0;

export interface CustomerRouter {
  /** The current route from the URL, or null when the URL is not a customer page. */
  current(): CustomerRoute | null;
  /** Push (default) a new entry, or replace the current one. Identical targets are ignored (no duplicate entries). */
  navigate(route: CustomerRoute, mode?: 'push' | 'replace'): void;
  /** true when an in-app previous entry exists (idx > 0). */
  canGoBack(): boolean;
  /** Browser-consistent Back: history.back() when possible, otherwise replace with the parent route. Returns the route it ends on (or null if it went through history.back()). */
  back(): CustomerRoute | null;
  /** Replace the URL with a canonical form (legacy ?tab= links, '/', '/auth/callback'). Never adds an entry. */
  normalize(fallback?: CustomerRoute): CustomerRoute;
  /** Replace any URL with '/' (sign-out). */
  reset(): void;
}

export function createCustomerRouter(win: HistoryWindow): CustomerRouter {
  const here = () => `${win.location.pathname}${win.location.search}`;
  const router: CustomerRouter = {
    current() {
      return parseCustomerLocation(win.location.pathname, win.location.search);
    },
    navigate(route, mode = 'push') {
      const target = buildCustomerPath(route);
      if (target === here()) return;
      const idx = readIdx(win.history.state);
      try {
        if (mode === 'replace') win.history.replaceState({ wv: 1, idx } satisfies WvState, '', target);
        else win.history.pushState({ wv: 1, idx: idx + 1 } satisfies WvState, '', target);
      } catch {
        // History API can be restricted in embedded contexts; the in-memory route still works.
      }
    },
    canGoBack() {
      return readIdx(win.history.state) > 0;
    },
    back() {
      if (router.canGoBack()) {
        win.history.back();
        return null;
      }
      const parent = parentRoute(router.current() ?? DASHBOARD_ROUTE);
      router.navigate(parent, 'replace');
      return parent;
    },
    normalize(fallback = DASHBOARD_ROUTE) {
      const parsed = router.current() ?? fallback;
      const idx = readIdx(win.history.state);
      const target = buildCustomerPath(parsed);
      if (target !== here() || readIdx(win.history.state) !== idx || !(win.history.state as WvState | null)?.wv) {
        try { win.history.replaceState({ wv: 1, idx } satisfies WvState, '', target); } catch { /* ignore */ }
      }
      return parsed;
    },
    reset() {
      try { win.history.replaceState({ wv: 1, idx: 0 } satisfies WvState, '', '/'); } catch { /* ignore */ }
    },
  };
  return router;
}

// ---- Backwards-compatible helpers (older call sites) -----------------------------------------------------------------

export function readCustomerRouteFromLocation(
  search: string = typeof window !== 'undefined' ? window.location.search : '',
  fallbackStorageTab?: string | null,
  pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/'
): CustomerRoute {
  void fallbackStorageTab; // the URL is the source of truth now; storage is never used to guess a page
  return parseCustomerLocation(pathname, search) ?? DASHBOARD_ROUTE;
}

export function pushOrReplaceCustomerRoute(state: CustomerRoute | { tab: NavTab; threadId?: string | null }, mode: 'push' | 'replace' = 'push'): void {
  if (typeof window === 'undefined') return;
  const route = makeRoute(state.tab, { threadId: (state as CustomerRoute).threadId ?? null, accountId: (state as CustomerRoute).accountId ?? null, range: (state as CustomerRoute).range ?? null });
  createCustomerRouter(window as unknown as HistoryWindow).navigate(route, mode);
}
