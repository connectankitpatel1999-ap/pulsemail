import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Layout, NavTab } from './components/Layout';
import {
  AnalyticsTab,
  buildAnalyticsPath,
  resolveAnalyticsRoute,
} from './features/analytics/analyticsRoutes';
import { apiRequest, getAuthToken, setAuthToken } from './lib/api';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AudiencesPage } from './pages/AudiencesPage';
import { CampaignsPage } from './pages/CampaignsPage';
import { DashboardPage } from './pages/DashboardPage';
import { HomePage } from './pages/HomePage';
import { CompaniesPage, NotificationsPage, UsersPage } from './pages/WorkspacePages';
import { LoginPage } from './pages/LoginPage';
import { SuppressionPage } from './pages/SuppressionPage';
import { DeliveryPolicyPage } from './pages/DeliveryPolicyPage';
import { EmailValidatorPage } from './pages/EmailValidatorPage';
import { AdminSettingsPage } from './pages/AdminSettingsPage';
import { HealthStatus, User } from './types';

const AutomationBotPage = lazy(() =>
  import('./pages/AutomationBotPage').then((m) => ({ default: m.AutomationBotPage }))
);
const AutopilotPage = lazy(() =>
  import('./pages/AutopilotPage').then((m) => ({ default: m.AutopilotPage }))
);
const InboxPage = lazy(() =>
  import('./features/inbox/InboxPage').then((m) => ({ default: m.InboxPage }))
);
const LogsPage = lazy(() =>
  import('./pages/AnalyzePages').then((m) => ({ default: m.LogsPage }))
);
const TemplatesPage = lazy(() =>
  import('./pages/TemplatesPage').then((m) => ({ default: m.TemplatesPage }))
);

export const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const initialAnalyticsRoute =
    typeof window !== 'undefined'
      ? resolveAnalyticsRoute(window.location.pathname, window.location.search)
      : null;
  const [activeTab, setActiveTab] = useState<NavTab>(
    initialAnalyticsRoute ? 'analytics' : 'home',
  );
  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTab>(
    initialAnalyticsRoute?.tab ?? 'overview',
  );

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      initialAnalyticsRoute?.wasLegacyPath &&
      window.history?.replaceState
    ) {
      window.history.replaceState(null, '', initialAnalyticsRoute.canonicalPath);
    }
  }, [initialAnalyticsRoute]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const resolved = resolveAnalyticsRoute(window.location.pathname, window.location.search);
      if (resolved) {
        if (resolved.wasLegacyPath && window.history?.replaceState) {
          window.history.replaceState(null, '', resolved.canonicalPath);
        }
        setAnalyticsTab(resolved.tab);
        setActiveTab('analytics');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleTabChange = useCallback(
    (tab: NavTab) => {
      if (tab === 'dashboard') {
        setAnalyticsTab('overview');
        setActiveTab('analytics');
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState(null, '', buildAnalyticsPath('overview'));
        }
        return;
      }
      if (tab === 'logs') {
        setAnalyticsTab('logs');
        setActiveTab('analytics');
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState(null, '', buildAnalyticsPath('logs'));
        }
        return;
      }
      if (tab === 'analytics') {
        setActiveTab('analytics');
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState(null, '', buildAnalyticsPath(analyticsTab, window.location.search));
        }
        return;
      }
      setActiveTab(tab);
      if (
        typeof window !== 'undefined' &&
        window.history?.replaceState &&
        resolveAnalyticsRoute(window.location.pathname, window.location.search)
      ) {
        window.history.replaceState(null, '', '/');
      }
    },
    [analyticsTab],
  );
  const [health, setHealth] = useState<HealthStatus | null>(null);

  useEffect(() => {
    const hasResetToken =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('resetToken');
    if (hasResetToken) {
      setCheckingAuth(false);
      return;
    }

    const token = getAuthToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }

    apiRequest<{ user: User }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setAuthToken(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  const refreshHealth = React.useCallback(() => {
    apiRequest<HealthStatus>('/api/health')
      .then(setHealth)
      .catch(() => {
        // Fallback to delivery-policy so Admin Sandbox toggle still shows if /health is degraded (503)
        apiRequest<{
          policy: {
            fromEmail: string;
            perSecond: number;
            perHour: number;
            perDay: number;
            emailMode?: 'sandbox' | 'production';
          };
        }>('/api/delivery-policy')
          .then((res) => {
            setHealth((prev) => ({
              status: 'degraded',
              services: prev?.services ?? { database: 'unknown', redis: 'unknown' },
              deliveryConfig: {
                emailMode: res.policy.emailMode ?? 'sandbox',
                provider: prev?.deliveryConfig.provider ?? 'smtp',
                fromEmail: res.policy.fromEmail,
                sandboxRedirectConfigured: prev?.deliveryConfig.sandboxRedirectConfigured ?? false,
                rateLimits: {
                  perSecond: res.policy.perSecond,
                  perHour: res.policy.perHour,
                  perDay: res.policy.perDay,
                },
              },
            }));
          })
          .catch(() => {
            // Non-fatal if backend unreachable
          });
      });
  }, []);

  useEffect(() => {
    if (!user) return;
    refreshHealth();
  }, [user, refreshHealth]);

  const handleLogout = () => {
    setAuthToken(null);
    setActiveTab('home');
    setUser(null);
  };

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onSuccess={(u) => {
          setActiveTab('home');
          setUser(u);
        }}
      />
    );
  }

  return (
    <Layout
      activeTab={activeTab}
      onTabChange={handleTabChange}
      user={user}
      health={health}
      onRefreshHealth={refreshHealth}
      onLogout={handleLogout}
    >
      <Suspense
        fallback={
          <div role="status" className="flex min-h-[40vh] items-center justify-center text-sm text-slate-500">
            Loading page...
          </div>
        }
      >
        {activeTab === 'home' && <HomePage user={user} health={health} onNavigate={handleTabChange} />}
        {activeTab === 'analytics' && (
          <AnalyticsPage
            initialTab={analyticsTab}
            onNavigateAutopilot={() => handleTabChange('autopilot')}
          />
        )}
        {activeTab === 'dashboard' && <DashboardPage />}
        {activeTab === 'automation' && (
          <AutomationBotPage user={user} health={health} onRefreshHealth={refreshHealth} />
        )}
        {activeTab === 'autopilot' && (
          <AutopilotPage user={user} onNavigateInbox={() => setActiveTab('inbox')} />
        )}
        {activeTab === 'inbox' && <InboxPage user={user} />}
        {activeTab === 'logs' && <LogsPage />}
        {activeTab === 'companies' && <CompaniesPage />}
        {activeTab === 'users' && <UsersPage currentUser={user} />}
        {activeTab === 'notifications' && <NotificationsPage />}
        {activeTab === 'templates' && <TemplatesPage />}
        {activeTab === 'audiences' && <AudiencesPage />}
        {activeTab === 'campaigns' && (
          <CampaignsPage onLaunchWizard={() => setActiveTab('automation')} />
        )}
        {activeTab === 'validator' && <EmailValidatorPage />}
        {activeTab === 'policy' && (
          <DeliveryPolicyPage user={user} health={health} onPolicyUpdated={refreshHealth} />
        )}
        {activeTab === 'suppression' && <SuppressionPage />}
        {activeTab === 'settings' && (
          <AdminSettingsPage user={user} health={health} onSettingsUpdated={refreshHealth} />
        )}
      </Suspense>
    </Layout>
  );
};

export default App;
