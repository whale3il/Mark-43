import type { NavTab } from '../components/Sidebar';

export const CUSTOMER_TABS: readonly NavTab[] = [
  'dashboard',
  'accounts',
  'transfers',
  'messages',
  'cards',
  'analytics',
  'goals',
  'bills',
  'statements',
  'security',
  'support',
];

export const CUSTOMER_TAB_STORAGE_KEY = 'whalesVault:last-customer-tab';

export interface CustomerRouteState {
  tab: NavTab;
  threadId: string | null;
}

export function isValidCustomerTab(value: unknown): value is NavTab {
  return typeof value === 'string' && (CUSTOMER_TABS as readonly string[]).includes(value);
}

/**
 * Reads active tab & optional message thread from URL query parameters (`?tab=...&thread=...`),
 * falling back to sessionStorage when no URL tab is present.
 */
export function readCustomerRouteFromLocation(
  search: string = typeof window !== 'undefined' ? window.location.search : '',
  fallbackStorageTab?: string | null
): CustomerRouteState {
  try {
    const params = new URLSearchParams(search);
    const urlTab = params.get('tab');
    const urlThread = params.get('thread');

    if (isValidCustomerTab(urlTab)) {
      return {
        tab: urlTab,
        threadId: urlTab === 'messages' && urlThread ? urlThread.trim() : null,
      };
    }

    if (isValidCustomerTab(fallbackStorageTab)) {
      return {
        tab: fallbackStorageTab,
        threadId: null,
      };
    }
  } catch {
    // Ignore malformed query string
  }

  return { tab: 'dashboard', threadId: null };
}

export function buildCustomerRouteSearch(
  state: CustomerRouteState,
  existingSearch: string = typeof window !== 'undefined' ? window.location.search : ''
): string {
  const params = new URLSearchParams(existingSearch);
  params.set('tab', state.tab);
  if (state.tab === 'messages' && state.threadId) {
    params.set('thread', state.threadId);
  } else {
    params.delete('thread');
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function pushOrReplaceCustomerRoute(
  state: CustomerRouteState,
  mode: 'push' | 'replace' = 'push'
): void {
  if (typeof window === 'undefined' || !window.history) return;
  const pathname = window.location.pathname === '/auth/callback' ? '/' : window.location.pathname;
  const nextSearch = buildCustomerRouteSearch(state, window.location.search);
  const nextUrl = `${pathname}${nextSearch}${window.location.hash || ''}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash || ''}`;

  if (nextUrl === currentUrl) return;

  try {
    if (mode === 'replace') {
      window.history.replaceState(state, '', nextUrl);
    } else {
      window.history.pushState(state, '', nextUrl);
    }
  } catch {
    // Ignore history API restrictions in embedded contexts
  }
}
