import React, { useEffect, useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  DollarSign,
  FileSpreadsheet,
  FileUp,
  ListPlus,
  Loader2,
  ShieldAlert,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { ApiError, apiRequest, getAuthToken } from '../../../lib/api';
import { RecipientList } from '../../../types';
import { VerificationBatchDto, VerificationResultItem } from '../types';
import { InfoTooltip } from './HelpTooltip';

export interface ParsedLeadPreview {
  headers: string[];
  rows: Array<Record<string, string>>;
  emailCol: string;
  firstNameCol: string;
  lastNameCol: string;
  companyCol: string;
}

function guessColumn(headers: string[], candidates: string[]): string {
  for (const cand of candidates) {
    const hit = headers.find((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_') === cand);
    if (hit) return hit;
  }
  return '';
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedLeadPreview> {
  const lower = file.name.toLowerCase();
  let rows: Array<Record<string, string>> = [];
  let headers: string[] = [];

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const firstSheet = workbook.SheetNames[0];
    if (!firstSheet) throw new Error('Excel file contains no sheets');
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheet], {
      defval: '',
    });
    rows = rawRows.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? '' : String(v).trim()]))
    );
    headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  } else {
    const text = await file.text();
    const parsed = Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
    });
    rows = (parsed.data ?? []).map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? '' : String(v).trim()]))
    );
    headers = parsed.meta.fields ?? (rows.length > 0 ? Object.keys(rows[0]) : []);
  }

  return {
    headers,
    rows,
    emailCol: guessColumn(headers, ['email', 'email_address', 'e_mail', 'mail']) || headers[0] || '',
    firstNameCol: guessColumn(headers, ['first_name', 'firstname', 'first', 'name', 'full_name']),
    lastNameCol: guessColumn(headers, ['last_name', 'lastname', 'last', 'surname']),
    companyCol: guessColumn(headers, ['company', 'company_name', 'organization', 'org']),
  };
}

interface LeadVerificationUploaderProps {
  batchName: string;
  onBatchNameChange: (v: string) => void;
  eligibleListId: string;
  onEligibleListIdChange: (v: string) => void;
  quarantineListId: string;
  onQuarantineListIdChange: (v: string) => void;
  lists: RecipientList[];
  /** Called by Wizard or standalone page when ready to queue */
  onMappedLeadsChange?: (leads: Array<{ email: string; firstName?: string; lastName?: string; company?: string }>) => void;
  /** Optional batch to inspect live progress & results */
  activeBatch?: VerificationBatchDto | null;
  onBatchUpdated?: (batch: VerificationBatchDto) => void;
  onCreateListSuccess?: (msg: string) => void;
  isAdmin: boolean;
  /** Standalone submit mode vs Wizard embedded mode */
  onSubmitBatch?: (payload: {
    name: string;
    leads: Array<{ email: string; firstName?: string; lastName?: string; company?: string }>;
    eligibleListId?: string;
    quarantineListId?: string;
  }) => Promise<VerificationBatchDto | void>;
}

const COST_PER_VERIFICATION_USD = 0.002;

export const LeadVerificationUploader: React.FC<LeadVerificationUploaderProps> = ({
  batchName,
  onBatchNameChange,
  eligibleListId,
  onEligibleListIdChange,
  quarantineListId,
  onQuarantineListIdChange,
  lists,
  onMappedLeadsChange,
  activeBatch,
  onBatchUpdated,
  onCreateListSuccess,
  isAdmin,
  onSubmitBatch,
}) => {
  const [inputMode, setInputMode] = useState<'upload' | 'paste'>('upload');
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ParsedLeadPreview | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Live progress state
  const [trackedBatch, setTrackedBatch] = useState<VerificationBatchDto | null>(activeBatch ?? null);
  const [progressCounts, setProgressCounts] = useState<{
    processed: number;
    total: number;
    valid: number;
    risky: number;
    invalid: number;
  } | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [resultFilter, setResultFilter] = useState<'all' | 'verified_valid' | 'risky' | 'invalid'>('all');
  const [listActionBusy, setListActionBusy] = useState<'eligible' | 'quarantine' | null>(null);
  const [listActionError, setListActionError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (activeBatch) {
      setTrackedBatch(activeBatch);
    }
  }, [activeBatch]);

  const mappedLeads: Array<{
    email: string;
    firstName?: string;
    lastName?: string;
    company?: string;
  }> = useMemo(() => {
    if (inputMode === 'paste') {
      return pasteText
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((email) => ({ email }));
    }
    if (!preview || !preview.emailCol) return [];
    return preview.rows
      .map((row) => ({
        email: (row[preview.emailCol] || '').trim(),
        firstName: preview.firstNameCol ? row[preview.firstNameCol]?.trim() || undefined : undefined,
        lastName: preview.lastNameCol ? row[preview.lastNameCol]?.trim() || undefined : undefined,
        company: preview.companyCol ? row[preview.companyCol]?.trim() || undefined : undefined,
      }))
      .filter((r) => Boolean(r.email));
  }, [inputMode, pasteText, preview]);

  useEffect(() => {
    onMappedLeadsChange?.(mappedLeads);
  }, [mappedLeads, onMappedLeadsChange]);

  // WebSocket live updates + automatic polling fallback when a batch is running
  useEffect(() => {
    const batchId = trackedBatch?.id;
    const isRunning =
      trackedBatch &&
      (trackedBatch.status === 'PENDING' ||
        trackedBatch.status === 'RUNNING' ||
        trackedBatch.status === 'PROCESSING');

    if (!batchId || !isRunning) return;

    let closed = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let ws: WebSocket | null = null;

    const startPolling = () => {
      if (pollTimer || closed) return;
      pollTimer = setInterval(async () => {
        try {
          const res = await apiRequest<{ batch: VerificationBatchDto }>(
            `/api/autopilot/verify-batches/${batchId}`
          );
          if (closed) return;
          setTrackedBatch(res.batch);
          onBatchUpdated?.(res.batch);
        } catch {
          // Ignore transient poll errors
        }
      }, 1500);
    };

    const token = getAuthToken();
    if (token && typeof WebSocket !== 'undefined') {
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${proto}//${window.location.host}/ws/autopilot?token=${encodeURIComponent(token)}`;
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          if (!closed) setWsConnected(true);
        };
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as {
              type: string;
              payload?: {
                batchId: string;
                status: VerificationBatchDto['status'];
                totalCount: number;
                processedCount: number;
                verifiedValidCount: number;
                riskyCount: number;
                invalidCount: number;
              };
            };
            if (msg.type === 'verification:progress' && msg.payload?.batchId === batchId) {
              setProgressCounts({
                processed: msg.payload.processedCount,
                total: msg.payload.totalCount,
                valid: msg.payload.verifiedValidCount,
                risky: msg.payload.riskyCount,
                invalid: msg.payload.invalidCount,
              });
              if (msg.payload.status === 'COMPLETED' || msg.payload.status === 'FAILED') {
                void apiRequest<{ batch: VerificationBatchDto }>(
                  `/api/autopilot/verify-batches/${batchId}`
                ).then((res) => {
                  if (!closed) {
                    setTrackedBatch(res.batch);
                    onBatchUpdated?.(res.batch);
                  }
                });
              }
            }
          } catch {
            // Ignore malformed WS message
          }
        };
        ws.onerror = () => {
          if (!closed) {
            setWsConnected(false);
            startPolling();
          }
        };
        ws.onclose = () => {
          if (!closed) {
            setWsConnected(false);
            startPolling();
          }
        };
      } catch {
        startPolling();
      }
    } else {
      startPolling();
    }

    // Also schedule a light safety poll if WS connects silently without events
    const safetyTimer = setTimeout(() => {
      if (!closed && !pollTimer) {
        startPolling();
      }
    }, 3500);

    return () => {
      closed = true;
      clearTimeout(safetyTimer);
      if (pollTimer) clearInterval(pollTimer);
      if (ws && ws.readyState < 2) ws.close();
    };
  }, [trackedBatch?.id, trackedBatch?.status, onBatchUpdated]);

  const handleFileSelected = async (file: File) => {
    setParseError(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      if (parsed.rows.length === 0) {
        setParseError('File has no data rows.');
        return;
      }
      setSelectedFile(file);
      setPreview(parsed);
      if (!batchName.trim()) {
        onBatchNameChange(file.name.replace(/\.(csv|xlsx|xls)$/i, ''));
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse uploaded file');
    }
  };

  const handleStartVerification = async () => {
    if (!onSubmitBatch || mappedLeads.length === 0) return;
    setSubmitting(true);
    setParseError(null);
    try {
      const created = await onSubmitBatch({
        name: batchName.trim() || selectedFile?.name || 'Lead Verification Batch',
        leads: mappedLeads,
        eligibleListId: eligibleListId || undefined,
        quarantineListId: quarantineListId || undefined,
      });
      if (created) {
        setTrackedBatch(created);
        setProgressCounts({
          processed: 0,
          total: created.totalCount,
          valid: 0,
          risky: 0,
          invalid: 0,
        });
      }
    } catch (err) {
      setParseError(err instanceof ApiError ? err.message : 'Failed to queue verification batch');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateList = async (type: 'eligible' | 'quarantine') => {
    if (!trackedBatch) return;
    setListActionBusy(type);
    setListActionError(null);
    try {
      const res = await apiRequest<{
        list: { id: string; name: string };
        addedCount: number;
        batch: VerificationBatchDto;
      }>(`/api/autopilot/verify-batches/${trackedBatch.id}/create-list`, {
        method: 'POST',
        body: JSON.stringify({ type }),
      });
      setTrackedBatch(res.batch);
      onBatchUpdated?.(res.batch);
      onCreateListSuccess?.(
        `Added ${res.addedCount} contact(s) to "${res.list.name}".`
      );
    } catch (err) {
      setListActionError(err instanceof ApiError ? err.message : 'Failed to create target list');
    } finally {
      setListActionBusy(null);
    }
  };

  const filteredResults = useMemo(() => {
    const items: VerificationResultItem[] = Array.isArray(trackedBatch?.results)
      ? trackedBatch.results
      : [];
    if (resultFilter === 'all') return items;
    return items.filter((r) => r.outcome === resultFilter);
  }, [trackedBatch?.results, resultFilter]);

  const progressPct = useMemo(() => {
    if (!trackedBatch) return 0;
    if (trackedBatch.status === 'COMPLETED') return 100;
    if (progressCounts && progressCounts.total > 0) {
      return Math.min(99, Math.round((progressCounts.processed / progressCounts.total) * 100));
    }
    return trackedBatch.status === 'RUNNING' ? 35 : 10;
  }, [trackedBatch, progressCounts]);

  const estimatedCost = mappedLeads.length * COST_PER_VERIFICATION_USD;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs">
          <button
            type="button"
            onClick={() => setInputMode('upload')}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              inputMode === 'upload'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            CSV / Excel Upload
          </button>
          <button
            type="button"
            onClick={() => setInputMode('paste')}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              inputMode === 'paste'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Quick Paste
          </button>
        </div>

        {mappedLeads.length > 0 && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs text-teal-900">
            <DollarSign className="h-3.5 w-3.5 text-teal-700" />
            <span>
              <strong>{mappedLeads.length.toLocaleString()}</strong> leads detected · Est. external
              API cost: <strong>${estimatedCost.toFixed(2)}</strong> (free for DNS-only)
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Batch Name</label>
          <input
            type="text"
            value={batchName}
            onChange={(e) => onBatchNameChange(e.target.value)}
            placeholder="e.g., Q4 Conference Leads"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Eligible List
            <InfoTooltip text="Verified valid leads are routed here automatically, or you can create a new list after verification." />
          </label>
          <select
            value={eligibleListId}
            onChange={(e) => onEligibleListIdChange(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
          >
            <option value="">Auto-create Verified List</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Quarantine List
            <InfoTooltip text="Risky and invalid emails are isolated here so they never hurt your bounce rate." />
          </label>
          <select
            value={quarantineListId}
            onChange={(e) => onQuarantineListIdChange(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
          >
            <option value="">Auto-create Quarantine List</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {inputMode === 'upload' ? (
        <div className="space-y-3">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleFileSelected(file);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-7 text-center transition ${
              dragActive
                ? 'border-teal-500 bg-teal-50/70'
                : 'border-slate-300 bg-slate-50/60 hover:border-teal-400 hover:bg-teal-50/30'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelected(file);
              }}
            />
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-100 text-teal-700">
              <FileUp className="h-5 w-5" />
            </div>
            <p className="mt-2.5 text-xs font-semibold text-slate-800">
              {selectedFile
                ? `${selectedFile.name} (${preview?.rows.length ?? 0} rows)`
                : 'Drag & drop a .csv or .xlsx file here, or click to browse'}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Automatic column detection for Email, First Name, Last Name, and Company
            </p>
            {selectedFile && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedFile(null);
                  setPreview(null);
                }}
                className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-rose-700"
              >
                <X className="h-3 w-3" />
                Clear file
              </button>
            )}
          </div>

          {preview && preview.headers.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <FileSpreadsheet className="h-4 w-4 text-teal-600" />
                <span>Column Mapping Preview</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {(
                  [
                    { key: 'emailCol', label: 'Email (Required)', val: preview.emailCol },
                    { key: 'firstNameCol', label: 'First Name', val: preview.firstNameCol },
                    { key: 'lastNameCol', label: 'Last Name', val: preview.lastNameCol },
                    { key: 'companyCol', label: 'Company', val: preview.companyCol },
                  ] as const
                ).map((field) => (
                  <div key={field.key}>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      {field.label}
                    </label>
                    <select
                      value={field.val}
                      onChange={(e) =>
                        setPreview((prev) =>
                          prev ? { ...prev, [field.key]: e.target.value } : prev
                        )
                      }
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs"
                    >
                      <option value="">— Skip —</option>
                      {preview.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-100">
                <table className="min-w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2.5 py-1.5 font-semibold">Email</th>
                      <th className="px-2.5 py-1.5 font-semibold">First Name</th>
                      <th className="px-2.5 py-1.5 font-semibold">Last Name</th>
                      <th className="px-2.5 py-1.5 font-semibold">Company</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {mappedLeads.slice(0, 4).map((row, idx) => (
                      <tr key={idx}>
                        <td className="px-2.5 py-1.5 font-mono">{row.email}</td>
                        <td className="px-2.5 py-1.5">{row.firstName || '—'}</td>
                        <td className="px-2.5 py-1.5">{row.lastName || '—'}</td>
                        <td className="px-2.5 py-1.5">{row.company || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Paste Email Addresses (comma, space, or newline separated)
          </label>
          <textarea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="alice@acme.io&#10;bob@northstar.ai"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs"
          />
        </div>
      )}

      {parseError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{parseError}</span>
        </div>
      )}

      {onSubmitBatch && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={submitting || mappedLeads.length === 0 || !isAdmin}
            onClick={() => void handleStartVerification()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Verify {mappedLeads.length > 0 ? `${mappedLeads.length} Leads` : 'Leads'}
          </button>
        </div>
      )}

      {/* Live Progress & Filterable Results Table */}
      {trackedBatch && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-900">
                Batch: {trackedBatch.name}
              </h4>
              <p className="text-[11px] text-slate-500">
                Status: <strong>{trackedBatch.status}</strong> · Total:{' '}
                <strong>{trackedBatch.totalCount}</strong>
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-600">
              {wsConnected ? (
                <>
                  <Wifi className="h-3 w-3 text-emerald-600" />
                  Live WebSocket
                </>
              ) : (
                <>
                  <WifiOff className="h-3 w-3 text-slate-400" />
                  Auto-Polling
                </>
              )}
            </span>
          </div>

          <div className="space-y-1">
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  trackedBatch.status === 'FAILED'
                    ? 'bg-rose-500'
                    : trackedBatch.status === 'COMPLETED'
                    ? 'bg-emerald-500'
                    : 'bg-teal-600'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>{progressPct}% complete</span>
              <span>
                Valid: {progressCounts?.valid ?? trackedBatch.verifiedValidCount} · Risky:{' '}
                {progressCounts?.risky ?? trackedBatch.riskyCount} · Invalid:{' '}
                {progressCounts?.invalid ?? trackedBatch.invalidCount}
              </span>
            </div>
          </div>

          {trackedBatch.status === 'COMPLETED' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { key: 'all', label: `All (${trackedBatch.totalCount})` },
                      {
                        key: 'verified_valid',
                        label: `Verified (${trackedBatch.verifiedValidCount})`,
                      },
                      { key: 'risky', label: `Risky (${trackedBatch.riskyCount})` },
                      { key: 'invalid', label: `Invalid (${trackedBatch.invalidCount})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setResultFilter(tab.key)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                        resultFilter === tab.key
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={
                        listActionBusy !== null || trackedBatch.verifiedValidCount === 0
                      }
                      onClick={() => void handleCreateList('eligible')}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <ListPlus className="h-3.5 w-3.5" />
                      Create Eligible List
                    </button>
                    <button
                      type="button"
                      disabled={
                        listActionBusy !== null ||
                        trackedBatch.riskyCount + trackedBatch.invalidCount === 0
                      }
                      onClick={() => void handleCreateList('quarantine')}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Create Quarantine List
                    </button>
                  </div>
                )}
              </div>

              {listActionError && (
                <p className="text-xs text-rose-600">{listActionError}</p>
              )}

              {filteredResults.length > 0 && (
                <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-100">
                  <table className="min-w-full text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-1.5 font-semibold">Email</th>
                        <th className="px-3 py-1.5 font-semibold">Status</th>
                        <th className="px-3 py-1.5 font-semibold">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredResults.slice(0, 100).map((item, i) => (
                        <tr key={`${item.email}-${i}`}>
                          <td className="px-3 py-1.5 font-mono text-slate-800">{item.email}</td>
                          <td className="px-3 py-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                item.outcome === 'verified_valid'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : item.outcome === 'risky'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {item.outcome === 'verified_valid' && (
                                <CheckCircle2 className="h-3 w-3" />
                              )}
                              {item.outcome === 'verified_valid'
                                ? 'Verified'
                                : item.outcome === 'risky'
                                ? 'Risky'
                                : 'Invalid'}
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-slate-600">{item.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
