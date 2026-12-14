import React, { useState } from 'react';
import {
  Bell,
  Camera,
  Eye,
  EyeOff,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  Headphones,
  LogOut,
  Search,
  User as UserIcon
} from 'lucide-react';
import { BankNotification } from '../types/banking';
import { AuthUser } from '../types/auth';

interface HeaderProps {
  maskBalance: boolean;
  setMaskBalance: (val: boolean | ((prev: boolean) => boolean)) => void;
  notifications: BankNotification[];
  /** Authoritative unread count from GET /api/notifications (never recomputed from the visible page). */
  unreadCount: number;
  onMarkNotificationRead: (id: string) => void;
  onMarkNotificationUnread: (id: string) => void;
  /** Clear: marks every received notification as read and keeps it in the list. */
  onClearNotifications: () => void;
  onOpenTransfer: () => void;
  onNavigateSupport?: () => void;
  supportUnreadCount?: number;
  user?: AuthUser | null;
  onLogout?: () => void;
  /** Opens the profile panel. 'photo' opens it ready to choose a new photo. */
  onOpenProfile?: (focus?: 'photo') => void;
}

export const Header: React.FC<HeaderProps> = ({
  maskBalance,
  setMaskBalance,
  notifications,
  unreadCount,
  onMarkNotificationRead,
  onMarkNotificationUnread,
  onClearNotifications,
  onOpenTransfer,
  onNavigateSupport,
  user,
  onLogout,
  onOpenProfile
}) => {
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all');

  const displayName =
    user?.name ||
    `${user?.firstName || ''} ${user?.lastName || ''}`.trim() ||
    user?.email ||
    'WhalesVault Client';
  const displayEmail = user?.email || '';
  const displayTier = user?.clientTier || 'Standard';
  const initials =
    ((user?.firstName?.[0] || '') + (user?.lastName?.[0] || '')) ||
    (user?.username || displayName || 'WV').slice(0, 2).toUpperCase();

  const markAllAsRead = onClearNotifications;
  const clearAllNotifications = onClearNotifications;
  const markSingleAsRead = onMarkNotificationRead;

  const filteredNotifs = notifications.filter(
    (n) => notifFilter === 'all' || !n.read
  );

  return (
    <header className="sticky top-0 z-30 flex h-13 w-full shrink-0 items-center justify-between gap-2 sm:gap-4 border-b border-neutral-800/80 bg-neutral-950/90 px-3 sm:px-4 md:px-6 text-neutral-100 backdrop-blur-md">
      {/* Brand & Wordmark */}
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-neutral-800 bg-neutral-900 text-emerald-400 shadow-inner">
          <span className="text-sm font-bold tracking-wider font-mono">WV</span>
        </div>
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm sm:text-base font-semibold tracking-tight font-sans text-neutral-100 whitespace-nowrap">
            WhalesVault
          </span>
        </div>
      </div>

      {/* Center / Right Main Navigation Elements */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 md:gap-3 min-w-0 shrink-0">
        {/* Future Search (desktop / tablet field) */}
        <div
          className="hidden sm:flex items-center relative"
          role="search"
          aria-label="Search"
        >
          <label htmlFor="navbar-search-input" className="sr-only">
            Search
          </label>
          <Search
            aria-hidden="true"
            className="w-3.5 h-3.5 text-neutral-500 absolute left-3 pointer-events-none"
          />
          <input
            id="navbar-search-input"
            type="search"
            disabled
            aria-disabled="true"
            aria-label="Search"
            placeholder="Search"
            title="Search is not available yet"
            className="w-40 md:w-52 lg:w-64 h-9 pl-8 pr-3 rounded-lg border border-neutral-800/80 bg-neutral-900/40 text-xs text-neutral-500 placeholder:text-neutral-500 opacity-60 cursor-not-allowed select-none"
          />
        </div>

        {/* Future Search (compact icon on narrow mobile viewports) */}
        <button
          type="button"
          disabled
          aria-disabled="true"
          aria-label="Search"
          title="Search is not available yet"
          className="sm:hidden flex items-center justify-center p-2 rounded-lg border border-neutral-800/80 bg-neutral-900/40 text-neutral-500 opacity-60 cursor-not-allowed shrink-0"
        >
          <Search className="w-4 h-4" aria-hidden="true" />
        </button>

        {/* Balance Privacy Toggle */}
        <button
          type="button"
          onClick={() => setMaskBalance((prev) => !prev)}
          className="p-2 rounded-lg text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900 border border-transparent hover:border-neutral-800 transition-colors shrink-0"
          title={maskBalance ? 'Reveal Balances' : 'Disguise Balances'}
          aria-label={maskBalance ? 'Reveal Balances' : 'Disguise Balances'}
        >
          {maskBalance ? (
            <EyeOff className="w-4 h-4 text-amber-400" />
          ) : (
            <Eye className="w-4 h-4" />
          )}
        </button>

        {/* Quick Transfer Action */}
        <button
          type="button"
          onClick={onOpenTransfer}
          className="hidden lg:flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 text-neutral-950 font-medium text-xs hover:bg-emerald-400 transition-colors shadow-sm whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Quick Transfer</span>
        </button>

        {(showNotifications || showProfileMenu) && (
          <div
            className="fixed inset-0 z-40"
            aria-hidden="true"
            onClick={() => {
              setShowNotifications(false);
              setShowProfileMenu(false);
            }}
          />
        )}

        {/* Notification Bell & Dropdown */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowNotifications((prev) => !prev);
              setShowProfileMenu(false);
            }}
            className="relative p-2 rounded-lg text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900 border border-transparent hover:border-neutral-800 transition-colors"
            aria-label="Notifications"
            aria-expanded={showNotifications}
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
            )}
          </button>

          {showNotifications && (
            <div className="absolute right-0 mt-2 w-[min(22rem,calc(100vw-1.5rem))] sm:w-96 rounded-xl border border-neutral-800 bg-neutral-900/95 p-4 shadow-2xl backdrop-blur-xl z-50">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-800">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-sm font-semibold text-neutral-100 whitespace-nowrap">
                    Notifications
                  </span>
                  {unreadCount > 0 && (
                    <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 whitespace-nowrap">
                      {unreadCount} new
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setNotifFilter(notifFilter === 'all' ? 'unread' : 'all')
                    }
                    className="text-xs text-neutral-400 hover:text-neutral-200 whitespace-nowrap"
                  >
                    {notifFilter === 'all' ? 'Unread only' : 'Show all'}
                  </button>
                  <span className="text-neutral-700" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={markAllAsRead}
                    className="text-xs text-emerald-400 hover:text-emerald-300 whitespace-nowrap"
                  >
                    Mark read
                  </button>
                  <span className="text-neutral-700" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={clearAllNotifications}
                    disabled={notifications.length === 0 || unreadCount === 0}
                    className="text-xs text-neutral-400 hover:text-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="mt-3 max-h-80 overflow-y-auto space-y-2">
                {filteredNotifs.length === 0 ? (
                  <div className="py-8 text-center text-xs text-neutral-500">
                    {notifications.length === 0
                      ? 'No notifications.'
                      : 'No unread security or transaction alerts.'}
                  </div>
                ) : (
                  filteredNotifs.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => {
                        if (!n.read) markSingleAsRead(n.id);
                      }}
                      className={`p-2.5 rounded-lg border transition-colors cursor-pointer ${
                        n.read
                          ? 'border-neutral-800/50 bg-neutral-900/40 text-neutral-400'
                          : 'border-neutral-700/60 bg-neutral-800/40 text-neutral-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {n.type === 'security' && (
                            <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          )}
                          {n.type === 'transaction' && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          )}
                          {n.type === 'yield' && (
                            <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          )}
                          {n.type === 'welcome_credit' && (
                            <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          )}
                          {n.type === 'incoming_money' && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          )}
                          {n.type === 'support_reply' && (
                            <Headphones className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          )}
                          {n.type === 'system' && (
                            <AlertCircle className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                          )}
                          <span className="text-xs font-medium text-neutral-100 truncate">
                            {n.title}
                          </span>
                        </div>
                        <span className="text-[10px] text-neutral-500 whitespace-nowrap shrink-0">
                          {n.timestamp}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-neutral-400 leading-relaxed">
                        {n.message}
                      </p>
                      {n.read && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onMarkNotificationUnread(n.id);
                          }}
                          className="mt-1 text-[10px] text-neutral-500 hover:text-neutral-300"
                        >
                          Mark unread
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* User Profile Avatar & Dropdown */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowProfileMenu((prev) => !prev);
              setShowNotifications(false);
            }}
            aria-label="Account profile menu"
            aria-expanded={showProfileMenu}
            className="flex items-center gap-2 pl-1.5 sm:pl-2 pr-1.5 py-1 rounded-lg hover:bg-neutral-900 border border-transparent hover:border-neutral-800 transition-colors"
          >
            {user?.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full object-cover border border-neutral-700 shrink-0"
              />
            ) : (
              <div className="w-7 h-7 rounded-full border border-emerald-500/30 bg-emerald-500/15 text-emerald-400 text-[11px] font-mono font-semibold flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}
            <div className="hidden md:block text-left min-w-0">
              <div className="text-xs font-medium text-neutral-200 leading-none truncate max-w-[140px]">
                {displayName}
              </div>
              <div className="text-[10px] text-emerald-400 font-mono mt-0.5 whitespace-nowrap">
                {displayTier}
              </div>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
          </button>

          {showProfileMenu && (
            <div className="absolute right-0 mt-2 w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border border-neutral-800 bg-neutral-900/95 p-3 shadow-2xl backdrop-blur-xl z-50 animate-in fade-in">
              <div className="p-2 border-b border-neutral-800">
                <div className="text-xs font-semibold text-neutral-100 truncate">
                  {displayName}
                </div>
                {displayEmail && (
                  <div className="text-xs text-neutral-400 truncate">
                    {displayEmail}
                  </div>
                )}
                {user?.username && (
                  <div className="mt-1 text-[11px] font-mono text-emerald-400 truncate">
                    @{user.username.replace(/^@+/, '')}
                  </div>
                )}
              </div>
              <div className="py-2 space-y-1 text-xs text-neutral-300">
                <div className="px-2 py-1 flex items-center justify-between text-neutral-400">
                  <span>Client Tier</span>
                  <span className="font-mono text-emerald-400 text-[11px]">
                    {displayTier}
                  </span>
                </div>
              </div>
              <div className="pt-2 border-t border-neutral-800 space-y-1">
                {onOpenProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenProfile();
                      setShowProfileMenu(false);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded text-xs text-neutral-200 hover:bg-neutral-800 transition-colors flex items-center gap-2"
                  >
                    <UserIcon className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Profile</span>
                  </button>
                )}
                {onOpenProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenProfile('photo');
                      setShowProfileMenu(false);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded text-xs text-neutral-200 hover:bg-neutral-800 transition-colors flex items-center gap-2"
                  >
                    <Camera className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Change photo</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onNavigateSupport?.();
                    setShowProfileMenu(false);
                  }}
                  className="w-full text-left px-2 py-1.5 rounded text-xs text-emerald-400 hover:bg-neutral-800 transition-colors flex items-center gap-2"
                >
                  <Headphones className="w-3.5 h-3.5" />
                  <span>Customer Support Desk</span>
                </button>
                {onLogout && (
                  <button
                    type="button"
                    onClick={() => {
                      onLogout();
                      setShowProfileMenu(false);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded text-xs text-red-400 hover:bg-red-500/10 transition-colors flex items-center gap-2 pt-1 border-t border-neutral-800/80 mt-1"
                  >
                    <LogOut className="w-3.5 h-3.5 text-red-400" />
                    <span>Sign Out / Lock Session</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
