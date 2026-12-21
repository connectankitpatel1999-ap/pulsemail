const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const TOKEN_KEY = 'pulsemail_jwt';

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  previews.clear();
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
  }
}

const previews = new Map<string, { expires: number; promise: Promise<unknown> }>();
const tabPaths: Record<string, string[]> = {
  home: ['/api/templates', '/api/campaigns'],
  analytics: ['/api/reports/analytics?range=30d', '/api/campaigns'],
  dashboard: ['/api/reports/analytics?range=30d', '/api/campaigns'],
  automation: ['/api/templates', '/api/lists', '/api/automation/runs'],
  autopilot: ['/api/autopilot/breaker', '/api/autopilot/sequences', '/api/autopilot/replies', '/api/autopilot/warmup', '/api/autopilot/verify-batches', '/api/autopilot/presets'],
  inbox: ['/api/autopilot/replies', '/api/autopilot/replies/webhook-status'],
  campaigns: ['/api/campaigns', '/api/templates', '/api/lists'],
  templates: ['/api/templates'],
  audiences: ['/api/lists'], companies: ['/api/people/companies?limit=100'], users: ['/api/auth/users'],
  notifications: ['/api/notifications'], policy: ['/api/delivery-policy'], suppression: ['/api/suppressions?limit=200'],
  logs: ['/api/analyze/logs?page=1'],
};
export function prefetchPath(path: string) {
  if (!getAuthToken()) return;
  const now = Date.now();
  for (const [key, entry] of previews) if (entry.expires <= now) previews.delete(key);
  if (previews.has(path)) return;
  const promise = request(path);
  previews.set(path, { expires: now + 15000, promise });
  void promise.catch(() => { if (previews.get(path)?.promise === promise) previews.delete(path); });
}
export function prefetchTab(tab: string) { tabPaths[tab]?.forEach(prefetchPath); }

let activeRequests = 0;
const listeners = new Set<() => void>();
export const pendingRequests = () => activeRequests;
export function subscribeRequests(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function track<T>(promise: Promise<T>) {
  activeRequests++;
  listeners.forEach(listener => listener());
  return promise.finally(() => {
    activeRequests--;
    listeners.forEach(listener => listener());
  });
}
export function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (options.method && options.method !== 'GET') previews.clear();
  else if (!options.signal) {
    const entry = previews.get(path);
    if (entry && entry.expires > Date.now()) {
      return track(entry.promise as Promise<T>);
    }
  }
  return track(request<T>(path, options));
}
async function withNetworkErrorHandling<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if ((err instanceof DOMException || err instanceof Error) && err.name === 'AbortError') {
      throw err;
    }
    if (err instanceof ApiError) {
      throw err;
    }
    const message =
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'You appear to be offline. Please check your internet connection and try again.'
        : 'Unable to reach the server. Please check your connection or ensure the backend is running, then try again.';
    throw new ApiError(0, 'NETWORK_ERROR', message);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  const isFormData = options.body instanceof FormData;

  const headers: Record<string, string> = {
    ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  const { res, rawText } = await withNetworkErrorHandling(async () => {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    });

    if (res.status === 204) {
      return { res, rawText: '' };
    }

    const rawText = await res.text();
    return { res, rawText };
  });

  if (res.status === 204) {
    return undefined as T;
  }

  let data: unknown = {};
  if (rawText.trim()) {
    try {
      data = JSON.parse(rawText);
    } catch {
      if (res.ok) {
        throw new ApiError(res.status, 'INVALID_JSON_RESPONSE', 'Server returned malformed JSON');
      }
      data = { error: { code: 'REQUEST_FAILED', message: rawText.slice(0, 200) } };
    }
  }

  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } }).error;
    throw new ApiError(
      res.status,
      err?.code || 'REQUEST_FAILED',
      err?.message || `Request failed with status ${res.status}`,
      err?.details
    );
  }

  return data as T;
}

export async function downloadCsv(path: string): Promise<void> {
  return track((async () => {
    const token = getAuthToken();
    const blob = await withNetworkErrorHandling(async () => {
      const response = await fetch(`${API_BASE}${path}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) throw new ApiError(response.status, 'DOWNLOAD_FAILED', 'Could not download the report');
      return await response.blob();
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'pulsemail-send-report.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  })());
}
