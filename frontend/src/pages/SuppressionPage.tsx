import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { ApiError, apiRequest } from '../lib/api';
import { Suppression, SuppressionReason } from '../types';

export const SuppressionPage: React.FC = () => {
  const [items, setItems] = useState<Suppression[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState('');
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState<SuppressionReason>('MANUAL');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loadAbortRef = useRef<AbortController | null>(null);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isAbortError = (err: unknown, signal?: AbortSignal) =>
    Boolean(signal?.aborted || (err instanceof Error && err.name === 'AbortError'));

  const load = async (q = search) => {
    loadMoreAbortRef.current?.abort();
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    try {
      const params = new URLSearchParams({ limit: '200' });
      if (q) params.set('search', q);
      const res = await apiRequest<{
        suppressions: Suppression[];
        nextCursor?: string | null;
      }>(`/api/suppressions?${params.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setItems(res.suppressions);
      setNextCursor(res.nextCursor ?? null);
      setError(null);
    } catch (err) {
      if (isAbortError(err, controller.signal)) return;
      setError(err instanceof ApiError ? err.message : 'Failed to load suppressions');
    }
  };

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({ limit: '200', cursor: nextCursor });
      if (search) params.set('search', search);
      const res = await apiRequest<{
        suppressions: Suppression[];
        nextCursor?: string | null;
      }>(`/api/suppressions?${params.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setItems((prev) => [...prev, ...res.suppressions]);
      setNextCursor(res.nextCursor ?? null);
      setError(null);
    } catch (err) {
      if (isAbortError(err, controller.signal)) return;
      setError(err instanceof ApiError ? err.message : 'Failed to load more suppressions');
    } finally {
      if (loadMoreAbortRef.current === controller) {
        setLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    void load('');
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      loadAbortRef.current?.abort();
      loadMoreAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await apiRequest('/api/suppressions', {
        method: 'POST',
        body: JSON.stringify({ email, reason, notes }),
      });
      setEmail('');
      setNotes('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to add suppression');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string) => {
    if (!confirm('Remove this address from the global suppression list?')) return;
    setError(null);
    try {
      await apiRequest(`/api/suppressions/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to remove suppression');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Global Suppression List</h1>
        <p className="text-sm text-slate-500">
          Hard bounces, spam complaints, and unsubscribes are automatically filtered out before
          queueing any campaign.
        </p>
      </div>

      <form
        onSubmit={handleAdd}
        className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="user@domain.com"
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value as SuppressionReason)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        >
          <option value="MANUAL">Manual</option>
          <option value="UNSUBSCRIBE">Unsubscribe</option>
          <option value="HARD_BOUNCE">Hard Bounce</option>
          <option value="SPAM_COMPLAINT">Spam Complaint</option>
        </select>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Notes (optional)"
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          {busy ? 'Adding…' : 'Suppress Address'}
        </button>
        {error && (
          <div role="alert" className="text-xs text-rose-600 sm:col-span-2 lg:col-span-4">
            {error}
          </div>
        )}
      </form>

      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
          <input
            type="text"
            value={search}
            onChange={(e) => {
              const nextSearch = e.target.value;
              setSearch(nextSearch);
              if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
              searchTimerRef.current = setTimeout(() => {
                searchTimerRef.current = null;
                void load(nextSearch);
              }, 300);
            }}
            placeholder="Filter by email..."
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs sm:w-64"
          />
          <span className="text-xs text-slate-500">{items.length} suppressed</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Email</th>
                <th className="px-5 py-3 font-medium">Reason</th>
                <th className="px-5 py-3 font-medium">Source</th>
                <th className="px-5 py-3 font-medium">Added</th>
                <th className="px-5 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="px-5 py-3 font-medium text-slate-900">{item.email}</td>
                  <td className="px-5 py-3">
                    <StatusBadge value={item.reason} />
                  </td>
                  <td className="px-5 py-3 text-slate-500">{item.source || '—'}</td>
                  <td className="px-5 py-3 text-slate-500">
                    {new Date(item.createdAt).toLocaleString()}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => void handleRemove(item.id)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-400">
                    No suppressed addresses found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {nextCursor && (
          <div className="border-t border-slate-200 px-5 py-3 text-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMore()}
              className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {loadingMore ? 'Loading...' : 'Load More Suppressed'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
