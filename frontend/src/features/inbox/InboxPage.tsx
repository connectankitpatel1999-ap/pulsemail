import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCheck,
  CheckCircle2,
  Download,
  FlaskConical,
  Inbox,
  Loader2,
  Mail,
  Radio,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';
import { Modal } from '../../components/Modal';
import { StatusBadge } from '../../components/StatusBadge';
import { apiRequest, ApiError, getAuthToken } from '../../lib/api';
import { User } from '../../types';
import {
  InboundReplyDto,
  ReplyThreadResponse,
  WebhookInboxStatusDto,
} from '../autopilot/types';

type ReplyFilter = 'ALL' | 'POSITIVE' | 'OOO' | 'UNSUBSCRIBE' | 'NEUTRAL';

export const InboxPage: React.FC<{ user: User }> = ({ user }) => {
  const isAdmin = user.role === 'ADMIN';
  const [replies, setReplies] = useState<InboundReplyDto[]>([]);
  const [webhookStatus, setWebhookStatus] = useState<WebhookInboxStatusDto | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [thread, setThread] = useState<ReplyThreadResponse | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);

  const [filter, setFilter] = useState<ReplyFilter>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Simulator modal for testing reply triage
  const [showTestModal, setShowTestModal] = useState(false);
  const [testFrom, setTestFrom] = useState('');
  const [testSubject, setTestSubject] = useState('Re: Quick follow-up');
  const [testBody, setTestBody] = useState('');

  const loadInbox = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [repRes, statusRes] = await Promise.all([
        apiRequest<{ replies: InboundReplyDto[] }>('/api/autopilot/replies'),
        apiRequest<WebhookInboxStatusDto>('/api/autopilot/replies/webhook-status').catch(() => null),
      ]);
      setReplies(repRes.replies);
      if (statusRes) setWebhookStatus(statusRes);
      setSelectedId((prev) => {
        if (prev && repRes.replies.some((r) => r.id === prev)) return prev;
        return repRes.replies[0]?.id ?? null;
      });
    } catch (err) {
      if (!silent) {
        setError(err instanceof ApiError ? err.message : 'Failed to load Inbox replies');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInbox();
    const timer = setInterval(() => {
      void loadInbox(true);
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadInbox]);

  useEffect(() => {
    if (!selectedId) {
      setThread(null);
      return;
    }
    let active = true;
    setThreadLoading(true);
    apiRequest<ReplyThreadResponse>(`/api/autopilot/replies/${selectedId}/thread`)
      .then((res) => {
        if (active) setThread(res);
      })
      .catch(() => {
        if (active) setThread(null);
      })
      .finally(() => {
        if (active) setThreadLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  const filteredReplies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return replies.filter((r) => {
      if (filter !== 'ALL' && r.classification !== filter) return false;
      if (!q) return true;
      return (
        r.fromEmail.toLowerCase().includes(q) ||
        r.subject.toLowerCase().includes(q) ||
        r.textBody.toLowerCase().includes(q)
      );
    });
  }, [replies, filter, search]);

  const handleBulkReviewOoo = async () => {
    setBusyAction('bulk-ooo');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ updatedCount: number }>(
        '/api/autopilot/replies/bulk-review-ooo',
        { method: 'POST' }
      );
      setNotice(`Marked ${res.updatedCount} out-of-office repl${res.updatedCount === 1 ? 'y' : 'ies'} as reviewed.`);
      await loadInbox(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to mark OOO replies as reviewed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportPositive = async () => {
    setBusyAction('export-positive');
    setError(null);
    try {
      const token = getAuthToken();
      const apiBase = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
      const resp = await fetch(`${apiBase}/api/autopilot/replies/export-positive`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error('Export failed');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'pulsemail-positive-leads.csv';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('Exported positive leads CSV.');
    } catch {
      setError('Failed to export positive leads CSV.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePollImap = async () => {
    setBusyAction('poll-imap');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ skipped?: boolean; fetched?: number; ingested?: number }>(
        '/api/autopilot/replies/poll-imap',
        { method: 'POST' }
      );
      setNotice(
        res.skipped
          ? 'IMAP credentials are not configured yet (set IMAP_HOST, IMAP_USER, IMAP_PASS).'
          : `IMAP sync complete: fetched ${res.fetched ?? 0}, ingested ${res.ingested ?? 0} new replies.`
      );
      await loadInbox(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to poll IMAP');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testFrom.trim() || !testBody.trim()) {
      setError('Sender email and reply text are required.');
      return;
    }
    setBusyAction('test-reply');
    setError(null);
    try {
      const res = await apiRequest<{ reply: InboundReplyDto }>('/api/autopilot/replies/triage', {
        method: 'POST',
        body: JSON.stringify({
          fromEmail: testFrom.trim(),
          subject: testSubject.trim() || 'Re: Follow-up',
          textBody: testBody.trim(),
        }),
      });
      setShowTestModal(false);
      setTestFrom('');
      setTestBody('');
      setNotice('Reply ingested and classified.');
      await loadInbox(true);
      if (res.reply?.id) setSelectedId(res.reply.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to classify reply');
    } finally {
      setBusyAction(null);
    }
  };

  const classificationBadge = (reply: InboundReplyDto) => {
    const pct = Math.round((reply.confidence ?? 0.5) * 100);
    const styles: Record<InboundReplyDto['classification'], string> = {
      POSITIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      OOO: 'bg-amber-50 text-amber-700 border-amber-200',
      UNSUBSCRIBE: 'bg-rose-50 text-rose-700 border-rose-200',
      NEUTRAL: 'bg-slate-100 text-slate-700 border-slate-200',
    };
    const labels: Record<InboundReplyDto['classification'], string> = {
      POSITIVE: 'Positive',
      OOO: 'OOO',
      UNSUBSCRIBE: 'Unsubscribe',
      NEUTRAL: 'Neutral',
    };
    return (
      <span
        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${styles[reply.classification]}`}
      >
        {labels[reply.classification]} · {pct}%
      </span>
    );
  };

  const unreviewedOooCount =
    webhookStatus?.unreviewedOooCount ??
    replies.filter((r) => r.classification === 'OOO' && !r.reviewedAt).length;

  return (
    <div className="space-y-5">
      {/* Header + Real-Time Webhook Status Indicator + Bulk Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <Inbox className="h-5 w-5 text-teal-600" />
            Inbox
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Triaged prospect replies, automatic sequence stop protection, and full conversation
            threads.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Webhook Health Indicator */}
          <div
            title={
              webhookStatus?.lastWebhookReplyAt
                ? `Last webhook reply: ${new Date(webhookStatus.lastWebhookReplyAt).toLocaleString()}`
                : 'Inbound webhook endpoint ready at POST /api/webhooks/inbound-reply'
            }
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${
              webhookStatus?.webhookSecretConfigured || webhookStatus?.imapConfigured
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            <Radio
              className={`h-3.5 w-3.5 ${
                webhookStatus?.webhookSecretConfigured || webhookStatus?.imapConfigured
                  ? 'animate-pulse text-emerald-600'
                  : 'text-amber-600'
              }`}
            />
            {webhookStatus?.webhookSecretConfigured
              ? 'Webhook Live'
              : webhookStatus?.imapConfigured
              ? 'IMAP Connected'
              : 'Webhook Ready (Unsecured)'}
          </div>

          {isAdmin && (
            <>
              <button
                type="button"
                disabled={busyAction !== null || unreviewedOooCount === 0}
                onClick={() => void handleBulkReviewOoo()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all OOO as reviewed ({unreviewedOooCount})
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleExportPositive()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export positive leads
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handlePollImap()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${busyAction === 'poll-imap' ? 'animate-spin' : ''}`}
                />
                Poll IMAP
              </button>

              <button
                type="button"
                onClick={() => setShowTestModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                Test Classifier
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'ALL', label: `All (${replies.length})` },
              {
                id: 'POSITIVE',
                label: `Positive (${replies.filter((r) => r.classification === 'POSITIVE').length})`,
              },
              {
                id: 'OOO',
                label: `OOO (${replies.filter((r) => r.classification === 'OOO').length})`,
              },
              {
                id: 'UNSUBSCRIBE',
                label: `Unsubscribe (${
                  replies.filter((r) => r.classification === 'UNSUBSCRIBE').length
                })`,
              },
              {
                id: 'NEUTRAL',
                label: `Neutral (${replies.filter((r) => r.classification === 'NEUTRAL').length})`,
              },
            ] as Array<{ id: ReplyFilter; label: string }>
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilter(pill.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                filter === pill.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search sender, subject, or message..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs"
          />
        </div>
      </div>

      {/* Split-Pane Inbox */}
      {loading && replies.length === 0 ? (
        <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-16 text-sm text-slate-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Loading Inbox...
        </div>
      ) : filteredReplies.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <Mail className="h-6 w-6" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">No matching replies in your Inbox</h2>
          <p className="mx-auto max-w-md text-xs text-slate-500">
            Point your email provider&apos;s inbound webhook to{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
              POST /api/webhooks/inbound-reply
            </code>{' '}
            or click <strong>Poll IMAP</strong> to ingest responses automatically.
          </p>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowTestModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Simulate Inbound Reply
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Message List */}
          <div className="max-h-[640px] space-y-2 overflow-y-auto pr-1 lg:col-span-5">
            {filteredReplies.map((reply) => {
              const selected = reply.id === selectedId;
              return (
                <button
                  key={reply.id}
                  type="button"
                  onClick={() => setSelectedId(reply.id)}
                  className={`w-full rounded-xl border p-3.5 text-left transition ${
                    selected
                      ? 'border-teal-500 bg-teal-50/50 shadow-sm ring-1 ring-teal-500/20'
                      : 'border-slate-200 bg-white hover:border-teal-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {classificationBadge(reply)}
                    <div className="flex items-center gap-1.5">
                      {reply.reviewedAt && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                          Reviewed
                        </span>
                      )}
                      <span className="text-[11px] text-slate-400">
                        {new Date(reply.receivedAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                  <p className="mt-1.5 truncate text-xs font-semibold text-slate-900">
                    {reply.fromEmail}
                  </p>
                  <p className="mt-0.5 truncate text-xs font-medium text-slate-700">
                    {reply.subject}
                  </p>
                  <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">{reply.textBody}</p>
                </button>
              );
            })}
          </div>

          {/* Right Split-Pane Thread View */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
            {threadLoading ? (
              <div className="flex items-center justify-center py-20 text-xs text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Loading conversation thread...
              </div>
            ) : !thread ? (
              <div className="py-20 text-center text-xs text-slate-500">
                Select a reply on the left to inspect the full conversation thread.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-900">{thread.reply.subject}</h2>
                      {classificationBadge(thread.reply)}
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      From: <strong>{thread.reply.fromEmail}</strong>
                      {thread.enrollment?.contactName ? ` (${thread.enrollment.contactName})` : ''}
                      {thread.enrollment?.company ? ` · ${thread.enrollment.company}` : ''}
                    </p>
                    {thread.enrollment && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span>Sequence: {thread.enrollment.sequenceName}</span>
                        <StatusBadge value={thread.enrollment.status} />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {thread.reply.suppressed && (
                      <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 font-medium text-rose-700">
                        Auto-Suppressed
                      </span>
                    )}
                    {thread.reply.enrollmentId && (
                      <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 font-medium text-teal-800">
                        Sequence Auto-Stopped
                      </span>
                    )}
                  </div>
                </div>

                {/* Chronological Outbound + Inbound Thread */}
                <div className="max-h-[480px] space-y-3 overflow-y-auto pr-1">
                  {thread.messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-xl border p-3.5 text-xs ${
                        msg.direction === 'outbound'
                          ? 'ml-6 border-teal-100 bg-teal-50/40'
                          : 'mr-6 border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                          {msg.direction === 'outbound' ? (
                            <ArrowUpRight className="h-3.5 w-3.5 text-teal-600" />
                          ) : (
                            <ArrowDownLeft className="h-3.5 w-3.5 text-indigo-600" />
                          )}
                          <span>
                            {msg.direction === 'outbound' ? 'Outbound Sent' : 'Inbound Reply'}
                          </span>
                          {msg.sourceLabel && (
                            <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 border border-slate-200">
                              {msg.sourceLabel}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {new Date(msg.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] font-medium text-slate-600">
                        {msg.fromEmail} {msg.toEmail ? `→ ${msg.toEmail}` : ''} · {msg.subject}
                      </p>
                      <div className="mt-2 whitespace-pre-wrap rounded-lg bg-white/80 p-2.5 text-xs leading-relaxed text-slate-800">
                        {msg.textBody || '(Empty body)'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Classifier Test Modal */}
      {showTestModal && (
        <Modal title="Simulate & Test Inbound Reply Classifier" onClose={() => setShowTestModal(false)}>
          <form onSubmit={handleSimulateReply} className="space-y-3">
            <p className="text-xs text-slate-500">
              Test how PulseMail classifies a reply (Positive, OOO, Unsubscribe, Neutral) and
              auto-stops matching sequence enrollments.
            </p>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Sender Email</label>
              <input
                type="email"
                required
                value={testFrom}
                onChange={(e) => setTestFrom(e.target.value)}
                placeholder="lead@company.com"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Subject</label>
              <input
                type="text"
                value={testSubject}
                onChange={(e) => setTestSubject(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Reply Body</label>
              <textarea
                rows={4}
                required
                value={testBody}
                onChange={(e) => setTestBody(e.target.value)}
                placeholder="Sounds great, let's schedule a call next Tuesday..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowTestModal(false)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction === 'test-reply'}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Ingest &amp; Classify
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
