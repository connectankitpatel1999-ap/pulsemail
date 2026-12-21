import React from 'react';
import { apiRequest, prefetchTab, pendingRequests, subscribeRequests } from '../lib/api';
import {
  Bell,
  Bot,
  Building2,
  ChevronsLeft,
  ChevronsRight,
  ChevronDown,
  ChevronRight,
  EyeOff,
  FileText,
  Home,
  Inbox as InboxIcon,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  Repeat,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Undo2,
  UserCog,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Modal } from './Modal';
import { StatusBadge } from './StatusBadge';
import { Logo } from './Logo';
import { HealthStatus, User } from '../types';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  detail: string;
  createdAt: string;
}

const SEEN_NOTIFICATIONS_KEY = 'pulsemail_seen_notifications_at';
const IGNORE_AUTO_REMOVE_MS = 5000;

export type NavTab = 'home' | 'analytics' | 'dashboard' | 'automation' | 'autopilot' | 'inbox' | 'templates' | 'audiences' | 'campaigns' | 'validator' | 'policy' | 'suppression' | 'logs' | 'companies' | 'users' | 'notifications' | 'settings';

interface LayoutProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  user: User;
  health: HealthStatus | null;
  onRefreshHealth?: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

const NAV_SECTIONS: Array<{
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  items: Array<{ id: NavTab; label: string; icon: LucideIcon }>;
}> = [
  {
    id: 'Workspace',
    label: 'Workspace',
    description: 'Create & send email campaigns and templates',
    icon: Send,
    items: [
      { id: 'automation', label: 'Automation Bot', icon: Bot },
      { id: 'autopilot', label: 'Autopilot Engine', icon: Repeat },
      { id: 'inbox', label: 'Inbox', icon: InboxIcon },
      { id: 'campaigns', label: 'Campaigns', icon: Send },
      { id: 'templates', label: 'Templates', icon: FileText },
    ],
  },
  {
    id: 'analyze',
    label: 'Analyze',
    description: 'Unified analytics, domains & send logs',
    icon: LayoutDashboard,
    items: [
      { id: 'analytics', label: 'Analytics', icon: LayoutDashboard },
    ],
  },
  {
    id: 'Collaboration',
    label: 'Collaboration',
    description: 'Manage contacts, lists and companies',
    icon: Users,
    items: [
      { id: 'audiences', label: 'Persons', icon: Users },
      { id: 'companies', label: 'Companies', icon: Building2 },
    ],
  },
  {
    id: 'our-team',
    label: 'Our Team',
    description: 'Manage team access and activity notifications',
    icon: UserCog,
    items: [
      { id: 'users', label: 'Team users', icon: UserCog },
      { id: 'notifications', label: 'Notifications', icon: Bell },
    ],
  },
  {
    id: 'safety',
    label: 'Safety',
    description: 'Validate lists, configure delivery caps, and manage suppressions',
    icon: ShieldAlert,
    items: [
      { id: 'validator', label: 'Email Validator', icon: ShieldCheck },
      { id: 'policy', label: 'Delivery Policy', icon: SlidersHorizontal },
      { id: 'suppression', label: 'Suppression List', icon: ShieldAlert },
      { id: 'settings', label: 'Admin Settings', icon: Settings2 },
    ],
  },
];

export const Layout: React.FC<LayoutProps> = ({
  activeTab,
  onTabChange,
  user,
  health,
  onRefreshHealth,
  onLogout,
  children,
}) => {
  const pending = React.useSyncExternalStore(subscribeRequests, pendingRequests);
  const [syncedMode, setSyncedMode] = React.useState<'sandbox' | 'production' | undefined>(undefined);
  const mode = syncedMode ?? health?.deliveryConfig.emailMode;
  const isAdmin = user.role === 'ADMIN';
  const [expandedSections, setExpandedSections] = React.useState<Record<string, boolean>>({
    Workspace: false,
    analyze: false,
    Collaboration: false,
    'our-team': false,
    safety: false,
  });
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [preference, setCollapsed] = React.useState(() =>
    typeof window !== 'undefined' && window.localStorage.getItem('pulsemail_sidebar_collapsed') === 'true'
  );
  const collapsed = preference && !mobileOpen;
  const [hoveredSection, setHoveredSection] = React.useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = React.useState(false);
  const [confirmProduction, setConfirmProduction] = React.useState(false);
  const [modeBusy, setModeBusy] = React.useState(false);
  const [modeError, setModeError] = React.useState<string | null>(null);
  const [notifOpen, setNotifOpen] = React.useState(false);
  const [notifications, setNotifications] = React.useState<NotificationItem[]>([]);
  const [notifLoading, setNotifLoading] = React.useState(false);
  const [ignoredIds, setIgnoredIds] = React.useState<Set<string>>(() => new Set());
  const [dismissedIds, setDismissedIds] = React.useState<Set<string>>(() => new Set());
  const ignoreTimersRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [seenAt, setSeenAt] = React.useState<number>(() => {
    if (typeof window === 'undefined') return 0;
    const raw = window.localStorage.getItem(SEEN_NOTIFICATIONS_KEY);
    return raw ? Number(raw) || 0 : 0;
  });

  React.useEffect(() => {
    const timers = ignoreTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const ignoreNotification = React.useCallback((id: string) => {
    if (ignoreTimersRef.current.has(id)) return;

    setIgnoredIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    const timer = setTimeout(() => {
      ignoreTimersRef.current.delete(id);
      setIgnoredIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setDismissedIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      setNotifications((prev) => prev.filter((item) => item.id !== id));
    }, IGNORE_AUTO_REMOVE_MS);

    ignoreTimersRef.current.set(id, timer);
  }, []);

  const revokeNotification = React.useCallback((id: string) => {
    const timer = ignoreTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      ignoreTimersRef.current.delete(id);
    }
    setIgnoredIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const loadNotifications = React.useCallback(async () => {
    setNotifLoading(true);
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/api/notifications');
      setNotifications(res.notifications);
    } catch {
      // Non-fatal if notifications temporarily fail
    } finally {
      setNotifLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  React.useEffect(() => {
    if (!notifOpen) return;
    const onOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('[data-notif-menu]'))) {
        setNotifOpen(false);
      }
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onEscape);
    };
  }, [notifOpen]);

  const visibleNotifications = React.useMemo(
    () => notifications.filter((item) => !dismissedIds.has(item.id)),
    [notifications, dismissedIds]
  );

  const unreadCount = visibleNotifications.filter(
    (item) => !ignoredIds.has(item.id) && new Date(item.createdAt).getTime() > seenAt
  ).length;

  const toggleNotifications = () => {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next) {
      const now = Date.now();
      setSeenAt(now);
      window.localStorage.setItem(SEEN_NOTIFICATIONS_KEY, String(now));
      void loadNotifications();
    }
  };

  React.useEffect(() => {
    setSyncedMode(undefined);
  }, [health?.deliveryConfig.emailMode]);

  React.useEffect(() => {
    const onModeChanged = (event: Event) => {
      const detail = (
        event as CustomEvent<{ emailMode?: 'sandbox' | 'production'; source?: string }>
      ).detail;
      if (detail?.emailMode === 'sandbox' || detail?.emailMode === 'production') {
        setSyncedMode(detail.emailMode);
      }
      if (detail?.source !== 'layout') {
        onRefreshHealth?.();
      }
    };
    window.addEventListener('pulsemail:email-mode-changed', onModeChanged);
    return () => window.removeEventListener('pulsemail:email-mode-changed', onModeChanged);
  }, [onRefreshHealth]);

  const toggleDeliveryMode = async (nextMode: 'sandbox' | 'production') => {
    if (!isAdmin || modeBusy) return;
    setModeBusy(true);
    setModeError(null);
    try {
      const res = await apiRequest<{ policy?: { emailMode?: 'sandbox' | 'production' } }>(
        '/api/delivery-policy/mode',
        {
          method: 'PUT',
          body: JSON.stringify({ emailMode: nextMode }),
        }
      );
      const confirmedMode = res?.policy?.emailMode ?? nextMode;
      setSyncedMode(confirmedMode);
      window.dispatchEvent(
        new CustomEvent('pulsemail:email-mode-changed', {
          detail: { emailMode: confirmedMode, source: 'layout' },
        })
      );
      onRefreshHealth?.();
    } catch (err) {
      setModeError(err instanceof Error ? err.message : 'Failed to update delivery mode');
    } finally {
      setModeBusy(false);
    }
  };

  const visibleSections = React.useMemo(
    () =>
      NAV_SECTIONS.map((section) => ({
        ...section,
        items: section.items.filter((item) => item.id !== 'settings' || isAdmin),
      })),
    [isAdmin]
  );

  const activeLabel =
    activeTab === 'home'
      ? 'Home'
      : visibleSections.flatMap((section) => section.items).find((item) => item.id === activeTab)
          ?.label || 'Workspace';

  React.useEffect(() => {
    const activeSection = NAV_SECTIONS.find(section => section.items.some(item => item.id === activeTab))?.id;
    setExpandedSections(
      Object.fromEntries(NAV_SECTIONS.map((section) => [section.id, section.id === activeSection]))
    );
  }, [activeTab]);

  const closeTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelClose = () => clearTimeout(closeTimer.current);
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setHoveredSection(null), 2000);
  };
  const openSection = (id: string) => {
    cancelClose();
    setHoveredSection(id);
  };
  React.useEffect(() => {
    if (!hoveredSection) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('[data-flyout-group]'))) setHoveredSection(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => { cancelClose(); document.removeEventListener('pointerdown', outside); };
  }, [hoveredSection]);

  const toggleSection = (sectionId: string) => {
    setExpandedSections(current => Object.fromEntries(NAV_SECTIONS.map(section => [
      section.id,
      section.id === sectionId ? !current[sectionId] : false,
    ])));
  };

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    setHoveredSection(null);
    window.localStorage.setItem('pulsemail_sidebar_collapsed', String(next));
  };

  const navigate = (tab: NavTab) => {
    onTabChange(tab);
    setMobileOpen(false);
    setHoveredSection(null);
  };

  const initials = user.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'U';

  return (
    <div className="workspace-glass flex min-h-screen flex-col text-slate-900 md:flex-row">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:hidden">
        <button type="button" onClick={() => navigate('home')} className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Logo variant="full" size={28} aria-hidden />
          PulseMail
        </button>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Go to Home" onClick={() => navigate('home')} className={`rounded-lg p-2 ${activeTab === 'home' ? 'bg-teal-50 text-teal-700' : 'text-slate-600 hover:bg-slate-100'}`}>
            <Home className="h-5 w-5" />
          </button>
          <button type="button" aria-label="Open navigation" onClick={() => setMobileOpen(value => !value)} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100">
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </div>
      <aside className={`${mobileOpen ? 'flex' : 'hidden'} sidebar-glass relative z-[60] overflow-visible shrink-0 flex-col border-r border-slate-200 transition-[width] duration-300 ease-in-out md:sticky md:top-0 md:flex md:h-dvh ${collapsed ? 'md:w-[72px]' : 'md:w-[252px]'} w-full`}>
        <div className={`relative flex shrink-0 items-center border-b border-white/70 py-5 ${collapsed ? 'justify-center px-2' : 'gap-2.5 px-5'}`}>
          <button
            type="button"
            onClick={() => navigate('home')}
            title="PulseMail Home"
            className={`flex min-w-0 items-center gap-2.5 text-left ${collapsed ? 'justify-center' : ''}`}
          >
            <Logo variant={collapsed ? 'full' : 'horizontal'} size="md" aria-label={collapsed ? 'PulseMail Home' : undefined} />
          </button>
          <button type="button" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggleCollapsed} className="absolute -right-3 top-5 z-50 hidden h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-md transition hover:scale-105 hover:text-teal-700 md:flex">
            {collapsed ? <ChevronsRight className="h-3.5 w-3.5" /> : <ChevronsLeft className="h-3.5 w-3.5" />}
          </button>
        </div>

        <nav className={`min-h-0 flex-1 px-3 py-5 ${collapsed ? 'overflow-visible space-y-3' : 'overflow-y-auto space-y-4'}`}>
          <button
            type="button"
            onMouseEnter={() => prefetchTab('home')}
            onFocus={() => prefetchTab('home')}
            onClick={() => navigate('home')}
            aria-current={activeTab === 'home' ? 'page' : undefined}
            title="Home"
            aria-label={collapsed ? 'Home' : undefined}
            className={`flex w-full items-center rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
              collapsed ? 'justify-center py-3' : 'gap-2.5'
            } ${
              activeTab === 'home'
                ? 'border-teal-200 bg-gradient-to-r from-[#c9eee7] to-[#e4e7fc] text-teal-900 shadow-sm'
                : 'border-transparent text-slate-600 hover:border-white/80 hover:bg-white/60 hover:text-slate-900'
            }`}
          >
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
                activeTab === 'home'
                  ? 'bg-gradient-to-br from-[#146c70] to-[#4c438b] text-white shadow-sm'
                  : 'bg-teal-100/80 text-teal-700'
              }`}
            >
              <Home className="h-3.5 w-3.5" />
            </span>
            {!collapsed && <span>Home</span>}
          </button>
          {visibleSections.map((section) => {
            const SectionIcon = section.icon;
            const expanded = expandedSections[section.id];
            const sectionHasActiveTab = section.items.some((item) => item.id === activeTab);

            return (
              <div key={section.id} data-flyout-group className="relative" onMouseEnter={() => { prefetchTab(section.items[0].id); if (collapsed) openSection(section.id); }} onMouseLeave={() => collapsed && closeSoon()}>
                <button
                  type="button"
                  aria-expanded={collapsed ? hoveredSection === section.id : expanded}
                  aria-label={collapsed ? section.label : undefined}
                  title={section.description}
                  onFocus={() => collapsed && openSection(section.id)}
                  onClick={() => collapsed ? (hoveredSection === section.id ? setHoveredSection(null) : openSection(section.id)) : toggleSection(section.id)}
                  className={`flex w-full items-center rounded-xl border px-3 py-2.5 text-sm font-medium transition ${collapsed ? 'justify-center py-3' : 'justify-between'} ${sectionHasActiveTab ? 'border-teal-200 bg-gradient-to-r from-teal-50 to-indigo-50 text-slate-900 shadow-sm' : 'border-transparent text-slate-500 hover:border-white/80 hover:bg-white/60 hover:text-slate-900'}`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <SectionIcon className={`h-5 w-5 shrink-0 ${sectionHasActiveTab ? 'text-teal-700' : ''}`} />
                    {!collapsed && <span className="truncate">{section.label}</span>}
                  </span>
                  {!collapsed && (expanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />)}
                </button>

                {!collapsed && (
                  <div className={`grid transition-[grid-template-rows,opacity] duration-200 ${expanded ? 'grid-rows-[1fr] opacity-100' : 'pointer-events-none grid-rows-[0fr] opacity-0'}`}>
                    <div className="min-h-0 overflow-hidden">
                      <div className="ml-5 mt-1 space-y-1 border-l border-slate-300/70 pl-3">
                    {section.items.map((item) => {
                      const ItemIcon = item.icon;
                      const active = activeTab === item.id;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => prefetchTab(item.id)} onFocus={() => prefetchTab(item.id)} onClick={() => navigate(item.id)}
                          aria-current={active ? 'page' : undefined}
                          className={`flex w-full items-center gap-2 rounded-md border-l-2 px-3 py-2 text-sm transition ${
                            active
                              ? 'border-emerald-600 bg-slate-100 font-medium text-slate-900'
                              : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                          }`}
                        >
                          <ItemIcon className="h-4 w-4" />
                          {item.label}
                        </button>
                      );
                    })}
                      </div>
                    </div>
                  </div>
                )}

                {collapsed && hoveredSection === section.id && (
                  <div onMouseEnter={cancelClose} onMouseLeave={closeSoon} className="absolute left-full top-0 z-[70] w-72 pl-3">
                    <div className="rounded-2xl border border-white/80 bg-white/95 p-3 shadow-2xl shadow-slate-900/15 backdrop-blur-xl">
                      <div className="border-b border-slate-100 px-2 pb-2">
                        <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-teal-700">{section.label}</div>
                        <p className="mt-1 text-xs leading-5 text-slate-500">{section.description}</p>
                      </div>
                      <div className="mt-2 space-y-1">
                        {section.items.map((item) => {
                          const ItemIcon = item.icon;
                          const active = activeTab === item.id;
                          return <button key={item.id} type="button" onMouseEnter={() => prefetchTab(item.id)} onFocus={() => prefetchTab(item.id)} aria-current={active ? 'page' : undefined} onClick={() => navigate(item.id)} className={`flex w-full items-center gap-2.5 rounded-lg border-l-2 px-3 py-2.5 text-left text-sm transition ${active ? 'border-teal-600 bg-teal-50 font-medium text-teal-900' : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}><ItemIcon className={`h-4 w-4 ${active ? 'text-teal-700' : ''}`} />{item.label}</button>;
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className={`shrink-0 border-t border-white/70 p-3 ${collapsed ? 'flex justify-center' : ''}`}>
          {collapsed ? (
            <div className="flex flex-col items-center gap-2" title={`${user.name} · ${user.email}`}>
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-teal-600 to-indigo-600 text-xs font-bold text-white shadow-sm">{initials}</div>
              <button type="button" onClick={() => setConfirmLogout(true)} title="Log out" aria-label="Log out" className="rounded-lg p-2 text-slate-500 hover:bg-white/80 hover:text-slate-900"><LogOut className="h-4 w-4" /></button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-white/80 bg-white/55 p-2.5 backdrop-blur-sm">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-teal-600 to-indigo-600 text-[10px] font-bold text-white">{initials}</div>
                <div className="min-w-0"><div className="truncate text-xs font-semibold text-slate-900">{user.name}</div><div className="truncate text-[11px] text-slate-500">{user.email}</div></div>
              </div>
              <button type="button" onClick={() => setConfirmLogout(true)} title="Log out" aria-label="Log out" className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700"><LogOut className="h-4 w-4" /></button>
            </div>
          )}
        </div>
      </aside>

      <div className="relative z-0 flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-white/75 bg-white/65 px-5 py-3 backdrop-blur-xl md:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate('home')}
              title="Home"
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition ${
                activeTab === 'home'
                  ? 'bg-teal-50 text-teal-800'
                  : 'text-slate-500 hover:bg-white/80 hover:text-slate-900'
              }`}
            >
              <Home className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Home</span>
            </button>
            {activeTab !== 'home' && (
              <>
                <span className="text-xs text-slate-300">/</span>
                <span className="truncate text-xs font-semibold text-slate-800">{activeLabel}</span>
              </>
            )}
            {mode && (
              isAdmin ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={mode !== 'sandbox'}
                  aria-label={mode === 'sandbox' ? 'Live delivery mode (currently Sandbox: ON)' : 'Live delivery mode'}
                  disabled={modeBusy}
                  onClick={() => {
                    if (mode === 'sandbox') {
                      setConfirmProduction(true);
                    } else {
                      void toggleDeliveryMode('sandbox');
                    }
                  }}
                  title={
                    mode === 'sandbox'
                      ? 'Sandbox Mode ON (Admin: click to switch to Live Delivery)'
                      : 'Live Delivery Active (Admin: click to enable Sandbox Mode)'
                  }
                  className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] font-semibold shadow-sm transition hover:-translate-y-0.5 disabled:opacity-50 ${
                    mode === 'sandbox'
                      ? 'border-amber-200 bg-amber-50/95 text-amber-800 hover:bg-amber-100/90'
                      : 'border-emerald-200 bg-emerald-50/95 text-emerald-800 hover:bg-emerald-100/90'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      mode === 'sandbox' ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'
                    }`}
                  />
                  <span>{mode === 'sandbox' ? 'Sandbox: ON' : 'Live Delivery'}</span>
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-4 w-7 items-center rounded-full transition ${
                      mode === 'sandbox' ? 'bg-amber-400/70' : 'bg-emerald-500'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition ${
                        mode === 'sandbox' ? 'translate-x-0.5' : 'translate-x-3.5'
                      }`}
                    />
                  </span>
                </button>
              ) : (
                <span
                  title="Only admins can toggle Sandbox / Live delivery mode"
                  className={`hidden items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium sm:inline-flex ${
                    mode === 'sandbox'
                      ? 'border-amber-200 bg-amber-50/90 text-amber-800'
                      : 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      mode === 'sandbox' ? 'bg-amber-500' : 'bg-emerald-500'
                    }`}
                  />
                  {mode === 'sandbox' ? 'Sandbox Mode' : 'Live Delivery'}
                </span>
              )
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative" data-notif-menu>
              <button
                type="button"
                onClick={toggleNotifications}
                aria-label="Notifications"
                aria-expanded={notifOpen}
                className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-white/85 bg-white/80 text-slate-700 shadow-sm backdrop-blur-md transition hover:-translate-y-0.5 hover:bg-white hover:text-teal-700"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-gradient-to-r from-rose-500 to-amber-500 px-1 text-[10px] font-bold text-white shadow-sm">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute -right-3 top-full z-50 mt-2 w-80 max-w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border border-white/85 bg-white/95 shadow-2xl shadow-slate-900/15 backdrop-blur-xl sm:right-0 sm:w-96">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Logo variant="full" size={28} aria-hidden />
                      <div>
                        <p className="text-xs font-semibold text-slate-900">Notifications</p>
                        <p className="text-[11px] text-slate-500">
                          Delivery alerts &amp; webhook events
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void loadNotifications()}
                        disabled={notifLoading}
                        title="Refresh notifications"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${notifLoading ? 'animate-spin' : ''}`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          navigate('notifications');
                        }}
                        className="rounded-lg px-2 py-1 text-[11px] font-semibold text-teal-700 hover:bg-teal-50"
                      >
                        View all
                      </button>
                    </div>
                  </div>

                  <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
                    {notifLoading && visibleNotifications.length === 0 ? (
                      <p className="px-4 py-6 text-center text-xs text-slate-500">
                        Loading notifications...
                      </p>
                    ) : visibleNotifications.length === 0 ? (
                      <p className="px-4 py-6 text-center text-xs text-slate-500">
                        No alerts or webhook events yet.
                      </p>
                    ) : (
                      visibleNotifications.slice(0, 8).map((item) => {
                        const isIgnored = ignoredIds.has(item.id);
                        return (
                          <div
                            key={item.id}
                            className={`px-4 py-3 transition ${
                              isIgnored
                                ? 'bg-slate-50/90 opacity-70'
                                : 'hover:bg-slate-50/80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <StatusBadge value={item.type} />
                                {isIgnored && (
                                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                    Ignored · 5s
                                  </span>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <time className="text-[10px] text-slate-400">
                                  {new Date(item.createdAt).toLocaleString()}
                                </time>
                                {isIgnored ? (
                                  <button
                                    type="button"
                                    onClick={() => revokeNotification(item.id)}
                                    aria-label={`Revoke ignore for ${item.title}`}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800 transition hover:bg-teal-100"
                                  >
                                    <Undo2 className="h-3 w-3" />
                                    Revoke
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => ignoreNotification(item.id)}
                                    aria-label={`Ignore ${item.title}`}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800"
                                  >
                                    <EyeOff className="h-3 w-3" />
                                    Ignore
                                  </button>
                                )}
                              </div>
                            </div>
                            <p
                              title={item.title}
                              className={`mt-1.5 truncate text-xs font-semibold ${
                                isIgnored ? 'text-slate-500 line-through' : 'text-slate-900'
                              }`}
                            >
                              {item.title}
                            </p>
                            <p title={item.detail} className="mt-0.5 truncate text-[11px] text-slate-500">
                              {item.detail}
                            </p>
                            {isIgnored && (
                              <div className="mt-2 space-y-1">
                                <div className="h-1 w-full overflow-hidden rounded-full bg-slate-200">
                                  <div className="notif-countdown-bar h-full w-full rounded-full bg-amber-500" />
                                </div>
                                <p className="text-[10px] text-slate-500">
                                  Removing automatically in 5 seconds unless revoked
                                </p>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <span className="hidden items-center gap-2 rounded-xl border border-white/85 bg-white/75 px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm sm:inline-flex">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br from-teal-600 to-indigo-600 text-[9px] font-bold text-white">
                {initials}
              </span>
              <span className="max-w-[120px] truncate">{user.name}</span>
            </span>
          </div>
        </header>

        {modeError && (
          <div role="alert" className="border-b border-rose-200 bg-rose-50 px-6 py-2 text-xs text-rose-800">
            {modeError}
          </div>
        )}
        {mode === 'sandbox' && (
          <div className="border-b border-amber-200 bg-amber-50 px-6 py-2 text-xs text-amber-900">
            <strong>Sandbox Mode Active:</strong> Outbound emails are isolated and never delivered to
            real end-user inboxes.
          </div>
        )}
        {pending > 0 && <div role="status" aria-label="Loading workspace data" className="pointer-events-none fixed inset-x-0 top-0 z-40 h-1 animate-pulse bg-gradient-to-r from-transparent via-teal-600 to-transparent" />}
        <main className="flex-1 p-5 md:p-8">{children}</main>
      </div>

      {confirmProduction && (
        <Modal title="Switch to Live Production Delivery?" onClose={() => setConfirmProduction(false)}>
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Turning <span className="font-semibold text-amber-800">Sandbox Mode OFF</span> will send
              real campaign emails and confirmation invitations directly to actual recipient inboxes.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmProduction(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Keep Sandbox ON
              </button>
              <button
                type="button"
                disabled={modeBusy}
                onClick={() => {
                  setConfirmProduction(false);
                  void toggleDeliveryMode('production');
                }}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Enable Live Delivery
              </button>
            </div>
          </div>
        </Modal>
      )}

      {confirmLogout && (
        <Modal title="Confirm Logout" onClose={() => setConfirmLogout(false)}>
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Are you sure you want to log out of <span className="font-semibold text-slate-900">{user.email}</span>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmLogout(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmLogout(false);
                  onLogout();
                }}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Log out
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};