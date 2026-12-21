import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Eye, Plus, RefreshCw, Search, Send, Trash2, XCircle } from 'lucide-react';
import { Modal } from '../components/Modal';
import { PageSizeOption, PaginationFooter, paginateArray } from '../components/PaginationFooter';
import { StatusBadge } from '../components/StatusBadge';
import { DeliveryCharts } from '../components/DeliveryCharts';
import { ApiError, prefetchPath, apiRequest } from '../lib/api';
import { Campaign, RecipientList, SendLog, Template } from '../types';

function formatLocalDateTimeMin(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

interface CampaignsPageProps {
  onLaunchWizard?: () => void;
}

export const CampaignsPage: React.FC<CampaignsPageProps> = ({ onLaunchWizard }) => {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [lists, setLists] = useState<RecipientList[]>([]);

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [listId, setListId] = useState('');
  const [subjectOverride, setSubjectOverride] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [previewCampaign, setPreviewCampaign] = useState<{
    campaign: Campaign;
    sampleRecipient: string;
    rendered: { subject: string; html: string; text: string };
    variables: string[];
    sampleVariables: Record<string, string>;
  } | null>(null);
  const [previewDraftVars, setPreviewDraftVars] = useState<Record<string, string>>({});

  const [launchTarget, setLaunchTarget] = useState<Campaign | null>(null);
  const [scheduleTime, setScheduleTime] = useState('');
  const [launchError, setLaunchError] = useState<string | null>(null);

  const [logsTarget, setLogsTarget] = useState<Campaign | null>(null);
  const [sendLogs, setSendLogs] = useState<SendLog[]>([]);
  const [logsCursor, setLogsCursor] = useState<string | null>(null);
  const [loadingMoreLogs, setLoadingMoreLogs] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [campaignStatusFilter, setCampaignStatusFilter] = useState('');
  const [campaignSearch, setCampaignSearch] = useState('');
  const [campaignsPage, setCampaignsPage] = useState(1);
  const [campaignsPageSize, setCampaignsPageSize] = useState<PageSizeOption>(10);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const [revision, setRevision] = useState(0);
  const loadAll = async () => {
    try {
      const [campRes, tplRes, listRes] = await Promise.all([
        apiRequest<{ campaigns: Campaign[] }>('/api/campaigns?limit=200'),
        apiRequest<{ templates: Template[] }>('/api/templates?limit=200'),
        apiRequest<{ lists: RecipientList[] }>('/api/lists'),
      ]);
      setCampaigns(campRes.campaigns);
      setTemplates(tplRes.templates);
      setLists(listRes.lists);
      if (!templateId && tplRes.templates[0]) setTemplateId(tplRes.templates[0].id);
      if (!listId && listRes.lists[0]) setListId(listRes.lists[0].id);
      setPageError(null);
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'Could not load campaigns');
    }
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingAction === 'create') return;
    setError(null);
    setPendingAction('create');
    try {
      await apiRequest('/api/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          name,
          templateId,
          listId,
          ...(subjectOverride.trim() ? { subjectOverride: subjectOverride.trim() } : {}),
        }),
      });
      setName('');
      setSubjectOverride('');
      setShowCreate(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create campaign');
    } finally {
      setPendingAction(null);
    }
  };

  const handlePreview = async (c: Campaign, overrideVars?: Record<string, string>) => {
    setPendingAction(`preview:${c.id}`);
    try {
      const res = await apiRequest<{
        sampleRecipient: string;
        rendered: { subject: string; html: string; text: string };
        variables?: string[];
        sampleVariables?: Record<string, string>;
      }>(`/api/campaigns/${c.id}/preview`, {
        method: 'POST',
        body: JSON.stringify(overrideVars ? { sampleVariables: overrideVars } : {}),
      });
      const varsMap = res.sampleVariables ?? overrideVars ?? {};
      setPreviewDraftVars(varsMap);
      setPreviewCampaign({
        campaign: c,
        sampleRecipient: res.sampleRecipient,
        rendered: res.rendered,
        variables: res.variables ?? [],
        sampleVariables: varsMap,
      });
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Failed to render campaign preview');
    } finally {
      setPendingAction(null);
    }
  };

  const handleLaunch = async (scheduled: boolean) => {
    if (!launchTarget) return;
    setLaunchError(null);
    if (scheduled) {
      const scheduledDate = new Date(scheduleTime);
      if (!scheduleTime || Number.isNaN(scheduledDate.getTime())) {
        setLaunchError('Please select a valid future date and time.');
        return;
      }
      if (scheduledDate.getTime() <= Date.now()) {
        setLaunchError('Scheduled time must be in the future.');
        return;
      }
    }
    setPendingAction('launch');
    try {
      const payload =
        scheduled && scheduleTime ? { scheduledAt: new Date(scheduleTime).toISOString() } : {};
      await apiRequest(`/api/campaigns/${launchTarget.id}/launch`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setLaunchTarget(null);
      setScheduleTime('');
      setLaunchError(null);
      await loadAll();
    } catch (err) {
      setLaunchError(err instanceof ApiError ? err.message : 'Failed to launch campaign');
    } finally {
      setPendingAction(null);
    }
  };

  const handleCancel = async (id: string) => {
    if (!confirm('Cancel remaining queued emails for this campaign?')) return;
    setPageError(null);
    setPendingAction(`cancel:${id}`);
    try {
      await apiRequest(`/api/campaigns/${id}/cancel`, { method: 'POST' });
      await loadAll();
    } catch (err) {
      setPageError(err instanceof ApiError ? err.message : 'Failed to cancel campaign');
    } finally {
      setPendingAction(null);
    }
  };

  const handleDelete = async (campaign: Campaign) => {
    if (campaign.status !== 'DRAFT' || !confirm('Delete this draft campaign permanently?')) return;
    setPendingAction('delete:' + campaign.id);
    try {
      await apiRequest('/api/campaigns/' + campaign.id, { method: 'DELETE' });
      await loadAll();
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not delete draft campaign');
    } finally {
      setPendingAction(null);
    }
  };

  const openLogs = async (c: Campaign, filter = '') => {
    setLogsTarget(c);
    setStatusFilter(filter);
    setLogsCursor(null);
    setPendingAction(`logs:${c.id}`);
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (filter) params.set('status', filter);
      const res = await apiRequest<{
        campaign: Campaign;
        sendLogs: SendLog[];
        nextCursor?: string | null;
      }>(`/api/campaigns/${c.id}?${params.toString()}`);
      setLogsTarget(res.campaign);
      setSendLogs(res.sendLogs);
      setLogsCursor(res.nextCursor ?? null);
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not load send logs');
    } finally {
      setPendingAction(null);
    }
  };

  const loadMoreLogs = async () => {
    if (!logsTarget || !logsCursor || loadingMoreLogs) return;
    setLoadingMoreLogs(true);
    try {
      const params = new URLSearchParams({ limit: '100', cursor: logsCursor });
      if (statusFilter) params.set('status', statusFilter);
      const res = await apiRequest<{
        campaign: Campaign;
        sendLogs: SendLog[];
        nextCursor?: string | null;
      }>(`/api/campaigns/${logsTarget.id}?${params.toString()}`);
      setSendLogs((prev) => [...prev, ...res.sendLogs]);
      setLogsCursor(res.nextCursor ?? null);
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not load more send logs');
    } finally {
      setLoadingMoreLogs(false);
    }
  };

  const visibleCampaigns = useMemo(() => {
    const q = campaignSearch.trim().toLowerCase();
    return [...campaigns]
      .sort((a, b) => {
        const tsA = Date.parse(a.completedAt || a.startedAt || a.scheduledAt || a.createdAt) || 0;
        const tsB = Date.parse(b.completedAt || b.startedAt || b.scheduledAt || b.createdAt) || 0;
        return tsB - tsA;
      })
      .filter((c) => !campaignStatusFilter || c.status === campaignStatusFilter)
      .filter((c) => !q || c.name.toLowerCase().includes(q));
  }, [campaigns, campaignStatusFilter, campaignSearch]);

  const paginatedCampaigns = useMemo(
    () => paginateArray(visibleCampaigns, campaignsPage, campaignsPageSize),
    [visibleCampaigns, campaignsPage, campaignsPageSize],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Campaign Launcher</h1>
          <p className="text-sm text-slate-500">
            Select a template and audience, preview rendered messages, and dispatch asynchronously.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              aria-label="Search campaigns"
              value={campaignSearch}
              onChange={(e) => {
                setCampaignSearch(e.target.value);
                setCampaignsPage(1);
              }}
              placeholder="Search campaigns…"
              className="h-9 w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>
          <div className="relative inline-flex items-center">
            <select
              aria-label="Filter campaigns by status"
              value={campaignStatusFilter}
              onChange={(e) => {
                setCampaignStatusFilter(e.target.value);
                setCampaignsPage(1);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') e.currentTarget.blur();
              }}
              className="h-9 min-w-[140px] appearance-none rounded-xl border border-slate-200 bg-white pl-3 pr-8 text-xs font-medium text-slate-700 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            >
              <option value="">All statuses</option>
              {['DRAFT', 'SCHEDULED', 'SENDING', 'COMPLETED', 'FAILED', 'CANCELLED'].map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-slate-400" />
          </div>
          <button
            type="button"
            disabled={pendingAction === 'refresh'}
            onClick={() => { setRevision(r => r + 1); setPendingAction('refresh'); void loadAll().finally(() => setPendingAction(null)); }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${pendingAction === 'refresh' ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              if (onLaunchWizard) {
                onLaunchWizard();
              } else {
                setShowCreate(true);
              }
            }}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
            New Campaign
          </button>
          {onLaunchWizard && (
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Quick Draft
            </button>
          )}
        </div>
      </div>

      {pageError && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {pageError}
        </div>
      )}

      <DeliveryCharts revision={revision} />
      <div className="space-y-3">
        {paginatedCampaigns.items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-8 text-center text-xs text-slate-500">
            {campaigns.length === 0
              ? 'No campaigns yet. Click "New Campaign" to launch your first email campaign.'
              : 'No campaigns match your current search or status filter.'}
          </div>
        ) : (
          paginatedCampaigns.items.map((c) => {
          const stats = c.stats || {
            QUEUED: 0,
            SENT: 0,
            FAILED: 0,
            BOUNCED: 0,
            COMPLAINED: 0,
            SKIPPED: 0,
            currency: 'INR',
            totalCost: 0,
          };
          return (
            <div
              key={c.id} onMouseEnter={() => prefetchPath(`/api/campaigns/${c.id}`)}
              className="rounded-xl border border-slate-200 bg-white p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h3 className="text-sm font-semibold text-slate-900">{c.name}</h3>
                    <StatusBadge value={c.status} />
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Template: <span className="font-medium text-slate-700">{c.template.name}</span>{' '}
                    · List: <span className="font-medium text-slate-700">{c.list.name}</span> (
                    {c.list._count.contacts} contacts)
                  </div>
                  {c.scheduledAt && c.status === 'SCHEDULED' && (
                    <div className="mt-1 text-xs text-indigo-700">
                      Scheduled for {new Date(c.scheduledAt).toLocaleString()}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={pendingAction !== null}
                    onClick={() => void handlePreview(c)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Preview
                  </button>
                  <button
                    type="button"
                    disabled={pendingAction !== null}
                    onMouseEnter={() => prefetchPath(`/api/campaigns/${c.id}`)} onClick={() => void openLogs(c)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Send Logs
                  </button>
                  {(c.status === 'DRAFT' || c.status === 'FAILED') && (
                    <button
                      type="button"
                      disabled={pendingAction !== null}
                      onClick={() => {
                        setLaunchError(null);
                        setScheduleTime('');
                        setLaunchTarget(c);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Launch
                    </button>
                  )}
                  {c.status === 'DRAFT' && (
                    <button type="button" disabled={pendingAction !== null} onClick={() => void handleDelete(c)} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100">
                      <Trash2 className="h-3.5 w-3.5" />Delete
                    </button>
                  )}
                  {(c.status === 'SCHEDULED' || c.status === 'SENDING') && (
                    <button
                      type="button"
                      disabled={pendingAction !== null}
                      onClick={() => void handleCancel(c.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs sm:grid-cols-4 lg:grid-cols-7">
                <div>
                  <span className="text-slate-400">Queued:</span>{' '}
                  <span className="font-semibold text-slate-700">{stats.QUEUED}</span>
                </div>
                <div>
                  <span className="text-slate-400">Sent:</span>{' '}
                  <span className="font-semibold text-emerald-700">{stats.SENT}</span>
                </div>
                <div>
                  <span className="text-slate-400">Bounced:</span>{' '}
                  <span className="font-semibold text-orange-700">{stats.BOUNCED}</span>
                </div>
                <div>
                  <span className="text-slate-400">Failed:</span>{' '}
                  <span className="font-semibold text-rose-700">{stats.FAILED}</span>
                </div>
                <div>
                  <span className="text-slate-400">Skipped:</span>{' '}
                  <span className="font-semibold text-slate-600">{stats.SKIPPED}</span>
                </div>
                <div>
                  <span className="text-slate-400">Complained:</span>{' '}
                  <span className="font-semibold text-red-700">{stats.COMPLAINED}</span>
                </div>
                <div>
                  <span className="text-slate-400">Delivery cost:</span>{' '}
                  <span className="font-semibold text-indigo-700">{stats.currency ?? 'INR'} {(stats.totalCost ?? 0).toFixed(2)}</span>
                </div>
              </div>
            </div>
          );
        }))}
      </div>

      <PaginationFooter
        currentPage={paginatedCampaigns.currentPage}
        pageSize={campaignsPageSize}
        totalItems={paginatedCampaigns.totalItems}
        itemCountOnPage={paginatedCampaigns.items.length}
        itemLabel="campaigns"
        onPageChange={(next) => setCampaignsPage(next)}
        onPageSizeChange={(nextSize) => {
          setCampaignsPageSize(nextSize);
          setCampaignsPage(1);
        }}
      />

      {showCreate && (
        <Modal title="Create Campaign" onClose={() => setShowCreate(false)}>
          <form onSubmit={handleCreate} className="space-y-4">
            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Campaign Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="December Product Release"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Template</label>
              <select
                required
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Recipient List
              </label>
              <select
                required
                value={listId}
                onChange={(e) => setListId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l._count.contacts} contacts)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Subject Override (optional)
              </label>
              <input
                type="text"
                value={subjectOverride}
                onChange={(e) => setSubjectOverride(e.target.value)}
                placeholder="Leave blank to use template subject"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={pendingAction === 'create' || templates.length === 0 || lists.length === 0}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                {pendingAction === 'create' ? 'Saving…' : 'Save Draft'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {previewCampaign && (
        <Modal
          title={`Sample Render: ${previewCampaign.campaign.name}`}
          onClose={() => setPreviewCampaign(null)}
          wide
        >
          <div className="space-y-4">
            <div className="rounded-lg bg-slate-50 p-3 text-xs">
              <div>
                <span className="text-slate-500">Sample Contact:</span>{' '}
                <span className="font-medium">{previewCampaign.sampleRecipient}</span>
              </div>
              <div className="mt-1">
                <span className="text-slate-500">Rendered Subject:</span>{' '}
                <span className="font-medium">{previewCampaign.rendered.subject}</span>
              </div>
            </div>
            {previewCampaign.variables.length > 0 && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">
                    Template Variables ({previewCampaign.variables.length})
                  </span>
                  <button
                    type="button"
                    disabled={pendingAction !== null}
                    onClick={() => void handlePreview(previewCampaign.campaign, previewDraftVars)}
                    className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Update Preview
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {previewCampaign.variables.map((v) => (
                    <label key={v} className="block">
                      <span className="mb-0.5 block font-mono text-[11px] text-slate-600">{`{{${v}}}`}</span>
                      <input
                        type="text"
                        value={previewDraftVars[v] ?? ''}
                        placeholder={`Sample ${v}`}
                        onChange={(e) =>
                          setPreviewDraftVars((prev) => ({ ...prev, [v]: e.target.value }))
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}
            <iframe
              title="Campaign HTML Preview"
              sandbox=""
              srcDoc={previewCampaign.rendered.html}
              className="h-96 w-full rounded-lg border border-slate-200 bg-white"
            />
            <div>
              <div className="mb-1 text-xs font-medium text-slate-600">Plain Text Version</div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs">
                {previewCampaign.rendered.text}
              </pre>
            </div>
          </div>
        </Modal>
      )}

      {launchTarget && (
        <Modal
          title={`Launch "${launchTarget.name}"`}
          onClose={() => {
            setLaunchTarget(null);
            setLaunchError(null);
            setScheduleTime('');
          }}
        >
          <div className="space-y-4 text-xs">
            <p className="text-slate-600">
              Globally suppressed recipients (hard bounces, complaints, unsubscribes) will be
              filtered out automatically before queueing.
            </p>
            {launchError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
              >
                {launchError}
              </div>
            )}
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Schedule for later (optional)
              </label>
              <input
                type="datetime-local"
                min={formatLocalDateTimeMin()}
                value={scheduleTime}
                onChange={(e) => {
                  setScheduleTime(e.target.value);
                  setLaunchError(null);
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => void handleLaunch(true)}
                disabled={!scheduleTime || pendingAction === 'launch'}
                className="rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700 disabled:opacity-40"
              >
                {pendingAction === 'launch' && <RefreshCw className="mr-1 inline h-4 w-4 animate-spin" />} Schedule Send
              </button>
              <button
                type="button"
                onClick={() => void handleLaunch(false)}
                disabled={pendingAction === 'launch'}
                className="rounded-lg bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {pendingAction === 'launch' && <RefreshCw className="mr-1 inline h-4 w-4 animate-spin" />} Send Now
              </button>
            </div>
          </div>
        </Modal>
      )}

      {logsTarget && (
        <Modal
          title={`Send Logs — ${logsTarget.name}`}
          onClose={() => setLogsTarget(null)}
          wide
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {['', 'QUEUED', 'SENT', 'FAILED', 'BOUNCED', 'SKIPPED'].map((st) => (
                  <button
                    key={st || 'ALL'}
                    type="button"
                    onClick={() => void openLogs(logsTarget, st)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                      statusFilter === st
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st || 'ALL'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void openLogs(logsTarget, statusFilter)}
                className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Recipient</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Message ID</th>
                    <th className="px-3 py-2">Sent At</th>
                    <th className="px-3 py-2">Note / Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sendLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="px-3 py-2 font-medium text-slate-900">
                        {log.recipientEmail}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge value={log.status} />
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                        {log.providerMessageId || '—'}
                      </td>
                      <td className="px-3 py-2 text-slate-500">
                        {log.sentAt ? new Date(log.sentAt).toLocaleString() : '—'}
                      </td>
                      <td className="max-w-xs truncate px-3 py-2 text-slate-500">
                        {log.lastError || (log.sandboxTarget ? `Sandbox -> ${log.sandboxTarget}` : '—')}
                      </td>
                    </tr>
                  ))}
                  {sendLogs.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                        No logs match this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {logsCursor && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  disabled={loadingMoreLogs}
                  onClick={() => void loadMoreLogs()}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {loadingMoreLogs ? 'Loading...' : 'Load More Logs'}
                </button>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
};
