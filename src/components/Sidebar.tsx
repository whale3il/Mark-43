import React, { useState } from 'react';
import {
  LayoutDashboard,
  Landmark,
  ArrowRightLeft,
  MessageSquare,
  CreditCard,
  PieChart,
  Target,
  CalendarCheck,
  FileText,
  ShieldCheck,
  Headphones,
  LogOut,
} from 'lucide-react';
import {
  CollapsedSidebarTooltip,
  SidebarDisplayControl,
  SidebarDisplayMode,
  readStoredSidebarMode,
  useCollapsedSidebarTooltip,
  writeStoredSidebarMode,
} from './SidebarDisplayControl';

export type NavTab =
  | 'dashboard'
  | 'accounts'
  | 'transfers'
  | 'messages'
  | 'cards'
  | 'analytics'
  | 'goals'
  | 'bills'
  | 'statements'
  | 'security'
  | 'support';

const CUSTOMER_SIDEBAR_MODE_KEY = 'aureus_customer_sidebar_mode';

interface SidebarProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  supportUnreadCount?: number;
  messagesUnreadCount?: number;
  onLogout?: () => void;
  theme?: 'dark' | 'light';
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  supportUnreadCount = 0,
  messagesUnreadCount = 0,
  onLogout,
  theme = 'dark',
}) => {
  const isLight = theme === 'light';
  const [sidebarMode, setSidebarMode] = useState<SidebarDisplayMode>(() =>
    readStoredSidebarMode(CUSTOMER_SIDEBAR_MODE_KEY, 'hover')
  );
  const [isHovered, setIsHovered] = useState(false);
  const [sidebarMenuOpen, setSidebarMenuOpen] = useState(false);

  const isCollapsed =
    sidebarMode === 'collapsed' ||
    (sidebarMode === 'hover' && !isHovered && !sidebarMenuOpen);
  const isExpanded = !isCollapsed;

  const { tooltip, showTooltip, hideTooltip } = useCollapsedSidebarTooltip(
    sidebarMode === 'collapsed' && !sidebarMenuOpen
  );

  const handleChangeSidebarMode = (nextMode: SidebarDisplayMode) => {
    setSidebarMode(nextMode);
    writeStoredSidebarMode(CUSTOMER_SIDEBAR_MODE_KEY, nextMode);
    hideTooltip();
  };

  const navItems: {
    id: NavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'accounts', label: 'Accounts & Vaults', icon: Landmark },
    { id: 'transfers', label: 'Transfers & Payees', icon: ArrowRightLeft },
    {
      id: 'messages',
      label: 'Messages',
      icon: MessageSquare,
      badge: messagesUnreadCount,
    },
    { id: 'cards', label: 'Cards & Controls', icon: CreditCard },
    { id: 'analytics', label: 'Spending Analytics', icon: PieChart },
    { id: 'goals', label: 'Goals & Budgets', icon: Target },
    { id: 'bills', label: 'Scheduled Bills', icon: CalendarCheck },
    { id: 'statements', label: 'Statements & Tax', icon: FileText },
    { id: 'security', label: 'Security & Access', icon: ShieldCheck },
    {
      id: 'support',
      label: 'Support & Concierge',
      icon: Headphones,
      badge: supportUnreadCount,
    },
  ];

  const handleSelectClientTab = (tabId: NavTab) => {
    setActiveTab(tabId);
    hideTooltip();
  };

  return (
    <>
      <aside
        onMouseEnter={() => {
          if (sidebarMode === 'hover') setIsHovered(true);
        }}
        onMouseLeave={() => {
          if (sidebarMode === 'hover') setIsHovered(false);
          hideTooltip();
        }}
        className={`${
          isExpanded ? 'w-64 px-4' : 'w-[72px] px-2.5'
        } shrink-0 border-r hidden md:flex flex-col justify-between py-4 h-full min-h-0 transition-[width,padding] duration-200 ease-out select-none relative z-20 ${
          isLight
            ? 'border-slate-200 bg-white/95 text-slate-800'
            : 'border-neutral-800/80 bg-neutral-950/90 text-neutral-100'
        }`}
        aria-label="Primary Navigation Sidebar"
      >
        <div className="space-y-5 flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-0.5">
          {/* Portfolio Management Section */}
          <div>
            {isExpanded ? (
              <div
                className={`px-3 pb-2 text-[11px] font-mono uppercase tracking-wider whitespace-nowrap ${
                  isLight ? 'text-slate-400' : 'text-neutral-500'
                }`}
              >
                Portfolio Management
              </div>
            ) : (
              <div className="pb-2 flex justify-center">
                <span
                  className={`w-6 h-px ${
                    isLight ? 'bg-slate-200' : 'bg-neutral-800'
                  }`}
                />
              </div>
            )}

            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    title={isCollapsed ? item.label : undefined}
                    aria-label={item.label}
                    onMouseEnter={(e) =>
                      isCollapsed && showTooltip(item.label, e.currentTarget)
                    }
                    onMouseLeave={hideTooltip}
                    onClick={() => handleSelectClientTab(item.id)}
                    className={`w-full flex items-center ${
                      isExpanded ? 'justify-between px-3' : 'justify-center px-0'
                    } py-2.5 rounded-lg text-xs font-medium transition-all relative cursor-pointer ${
                      isActive
                        ? isLight
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold shadow-xs'
                          : 'bg-neutral-900 text-neutral-100 border border-neutral-800 shadow-sm'
                        : isLight
                        ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70 border border-transparent'
                        : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900/50 border border-transparent'
                    }`}
                  >
                    <div
                      className={`flex items-center ${
                        isExpanded ? 'gap-3 min-w-0' : 'justify-center'
                      }`}
                    >
                      <div className="relative shrink-0">
                        <Icon
                          className={`w-4 h-4 ${
                            isActive
                              ? isLight
                                ? 'text-emerald-700'
                                : 'text-emerald-400'
                              : isLight
                              ? 'text-slate-500'
                              : 'text-neutral-400'
                          }`}
                        />
                        {!isExpanded && item.badge && item.badge > 0 ? (
                          <span className="absolute -top-1.5 -right-1.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-emerald-500 text-neutral-950 text-[9px] font-mono font-bold flex items-center justify-center leading-none">
                            {item.badge}
                          </span>
                        ) : !isExpanded && item.id === 'support' ? (
                          <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        ) : null}
                      </div>

                      {isExpanded && (
                        <span className="truncate whitespace-nowrap">
                          {item.label}
                        </span>
                      )}
                    </div>

                    {isExpanded && (
                      <>
                        {item.badge && item.badge > 0 ? (
                          <span
                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold shrink-0 ${
                              isLight
                                ? 'bg-emerald-600 text-white'
                                : 'bg-emerald-500 text-neutral-950'
                            }`}
                          >
                            {item.badge}
                          </span>
                        ) : item.id === 'support' ? (
                          <span className="flex h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
                        ) : null}
                      </>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        {/* Bottom Section: Log Out and Sidebar Display Mode Settings */}
        <div
          className={`pt-3 mt-3 border-t shrink-0 space-y-2.5 relative ${
            isLight ? 'border-slate-200' : 'border-neutral-800/80'
          }`}
        >
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title={isCollapsed ? 'Log Out' : 'Log out and return to sign in'}
              aria-label="Log Out"
              onMouseEnter={(e) =>
                isCollapsed && showTooltip('Log Out', e.currentTarget)
              }
              onMouseLeave={hideTooltip}
              className={`w-full flex items-center ${
                isExpanded ? 'justify-between px-3.5' : 'justify-center px-0'
              } py-2.5 rounded-xl text-xs font-medium transition-all duration-150 group shadow-xs active:scale-[0.99] border cursor-pointer ${
                isLight
                  ? 'text-red-700 hover:text-red-800 bg-red-50 hover:bg-red-100/70 border-red-200'
                  : 'text-red-400 hover:text-red-300 bg-red-500/10 hover:bg-red-500/15 border-red-500/25 hover:border-red-500/40'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <LogOut className="w-4 h-4 text-red-500 group-hover:-translate-x-0.5 transition-transform shrink-0" />
                {isExpanded && (
                  <span className="font-semibold tracking-tight whitespace-nowrap">
                    Log Out
                  </span>
                )}
              </div>
              {isExpanded && (
                <span
                  className={`text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${
                    isLight
                      ? 'text-red-700 bg-white border-red-200'
                      : 'text-red-400/80 bg-red-500/10 border-red-500/20'
                  }`}
                >
                  Sign In
                </span>
              )}
            </button>
          )}

          {/* Bottom Sidebar Display Mode Settings */}
          <SidebarDisplayControl
            mode={sidebarMode}
            onChangeMode={handleChangeSidebarMode}
            collapsed={isCollapsed}
            isLight={isLight}
            isOpen={sidebarMenuOpen}
            onSetOpen={setSidebarMenuOpen}
            onShowTooltip={showTooltip}
            onHideTooltip={hideTooltip}
          />
        </div>
      </aside>

      <CollapsedSidebarTooltip tooltip={tooltip} isLight={isLight} />
    </>
  );
};
