export type AnalyticsTab = 'overview' | 'campaigns' | 'domains' | 'logs';

export interface ResolvedAnalyticsRoute {
  tab: AnalyticsTab;
  wasLegacyPath: boolean;
  canonicalPath: string;
}

const VALID_TABS = new Set<AnalyticsTab>(['overview', 'campaigns', 'domains', 'logs']);

export function normalizeAnalyticsTab(value: string | null | undefined): AnalyticsTab {
  if (!value) return 'overview';
  const normalized = value.trim().toLowerCase() as AnalyticsTab;
  return VALID_TABS.has(normalized) ? normalized : 'overview';
}

export function buildAnalyticsPath(tab: AnalyticsTab, currentSearch = ''): string {
  const params = new URLSearchParams(currentSearch.startsWith('?') ? currentSearch.slice(1) : currentSearch);
  if (tab === 'overview') {
    params.delete('tab');
  } else {
    params.set('tab', tab);
  }
  const qs = params.toString();
  return qs ? `/analytics?${qs}` : '/analytics';
}

/**
 * Resolves unified `/analytics` routes and legacy `/dashboard` or `/analyze*`
 * paths into a canonical AnalyticsTab and URL for clean redirects.
 */
export function resolveAnalyticsRoute(
  pathname: string,
  search = '',
): ResolvedAnalyticsRoute | null {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const queryTab = params.get('tab');

  if (cleanPath === '/analytics') {
    const tab = normalizeAnalyticsTab(queryTab);
    return {
      tab,
      wasLegacyPath: false,
      canonicalPath: buildAnalyticsPath(tab, search),
    };
  }

  if (cleanPath === '/dashboard') {
    const tab = normalizeAnalyticsTab(queryTab);
    return {
      tab,
      wasLegacyPath: true,
      canonicalPath: buildAnalyticsPath(tab, search),
    };
  }

  if (cleanPath === '/analyze') {
    const tab = normalizeAnalyticsTab(queryTab);
    return {
      tab,
      wasLegacyPath: true,
      canonicalPath: buildAnalyticsPath(tab, search),
    };
  }

  if (cleanPath === '/analyze/campaigns') {
    return {
      tab: 'campaigns',
      wasLegacyPath: true,
      canonicalPath: buildAnalyticsPath('campaigns', search),
    };
  }

  if (cleanPath === '/analyze/domains') {
    return {
      tab: 'domains',
      wasLegacyPath: true,
      canonicalPath: buildAnalyticsPath('domains', search),
    };
  }

  if (cleanPath === '/analyze/logs') {
    return {
      tab: 'logs',
      wasLegacyPath: true,
      canonicalPath: buildAnalyticsPath('logs', search),
    };
  }

  return null;
}
