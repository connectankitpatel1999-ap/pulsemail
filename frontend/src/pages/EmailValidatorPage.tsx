import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileUp,
  Info,
  Loader2,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';

type ValidationStatus = 'deliverable' | 'risky' | 'undeliverable';

interface ValidationResult {
  email: string;
  normalized: string;
  domain: string;
  status: ValidationStatus;
  reason: string;
  checks: {
    syntax: boolean;
    dnsMx: 'valid' | 'no_mx_has_a' | 'null_mx' | 'nxdomain' | 'timeout' | 'skipped';
    disposable: boolean;
    roleBased: boolean;
    suppressed: boolean;
  };
  mxProvider?: string;
  suggestion?: string;
}

interface ValidationResponse {
  summary: {
    total: number;
    uniqueCount: number;
    duplicateCount: number;
    deliverable: number;
    risky: number;
    undeliverable: number;
    disposableCount: number;
    roleBasedCount: number;
    typoCount: number;
    suspiciousCount?: number;
    suppressedCount: number;
  };
  results: ValidationResult[];
}

export const EmailValidatorPage: React.FC = () => {
  const [emailsText, setEmailsText] = useState('');
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [checkDns, setCheckDns] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [output, setOutput] = useState<ValidationResponse | null>(null);
  const [filter, setFilter] = useState<'all' | ValidationStatus>('all');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleValidate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      if (csvFile) fd.append('csvFile', csvFile);
      if (emailsText.trim()) fd.append('emailsText', emailsText);
      fd.append('checkDns', String(checkDns));

      const res = await apiRequest<ValidationResponse>('/api/validate-emails', {
        method: 'POST',
        body: fd,
      });
      setOutput(res);
      setFilter('all');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Email validation failed');
    } finally {
      setBusy(false);
    }
  };

  const visibleResults = useMemo(() => {
    if (!output) return [];
    if (filter === 'all') return output.results;
    return output.results.filter((r) => r.status === filter);
  }, [output, filter]);

  const copyDeliverable = async () => {
    if (!output) return;
    const clean = output.results
      .filter((r) => r.status === 'deliverable')
      .map((r) => r.normalized)
      .join('\n');
    if (!clean) {
      setError(null);
      setNotice('No deliverable email addresses to copy.');
      return;
    }
    try {
      await navigator.clipboard.writeText(clean);
      setError(null);
      setNotice(`Copied ${output.summary.deliverable} deliverable email(s) to clipboard.`);
    } catch {
      setNotice(null);
      setError('Could not copy to clipboard. Please copy manually or check clipboard permissions.');
    }
  };

  const exportCsv = (onlyDeliverable: boolean) => {
    if (!output) return;
    const rows = onlyDeliverable
      ? output.results.filter((r) => r.status === 'deliverable')
      : output.results;

    const csvEscape = (v: unknown) => {
      const s = v == null ? '' : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const header = 'email,status,reason,mail_provider,disposable,role_based,suppressed,suggestion';
    const lines = rows.map((r) =>
      [
        r.normalized || r.email,
        r.status,
        r.reason,
        r.mxProvider || '',
        r.checks.disposable,
        r.checks.roleBased,
        r.checks.suppressed,
        r.suggestion || '',
      ]
        .map(csvEscape)
        .join(',')
    );

    const blob = new Blob([[header, ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = onlyDeliverable ? 'pulsemail-deliverable-emails.csv' : 'pulsemail-validation-report.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const clearFile = () => {
    setCsvFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-slate-900">
          <ShieldCheck className="h-5 w-5 text-teal-700" />
          Free Unlimited Email Validator
        </h1>
        <p className="text-sm text-slate-500">
          Built-in pure-code verifier for unlimited emails — checks formatting, typos, disposable
          domains, role inboxes, live DNS/MX mail servers, and your Suppression List.
        </p>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 text-xs text-teal-950">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
        <div>
          <strong>Zero API fees & unlimited checks:</strong> Runs completely inside PulseMail using
          standard DNS & mail-server lookups. Note that cloud hosting blocks outbound port-25 mailbox
          probes, so individual mailbox existence (whether a specific Gmail/Outlook address is full
          or deleted) is tracked safely via automatic bounce suppression after sending.
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      {notice && (
        <div role="status" className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-xs text-teal-900">
          {notice}
        </div>
      )}

      <form onSubmit={handleValidate} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Paste Email Addresses (one per line or comma-separated)
            </label>
            <textarea
              rows={5}
              value={emailsText}
              onChange={(e) => setEmailsText(e.target.value)}
              placeholder={'alice@company.com\njohn@gmial.com\ntest@mailinator.com\ninfo@acme.com'}
              className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs"
            />
          </div>

          <div className="flex flex-col justify-between space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Or Upload a CSV File (unlimited rows)
              </label>
              <div className="flex items-center gap-2 min-w-0">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-3 text-xs text-slate-600 hover:bg-slate-100">
                  <FileUp className="h-4 w-4 shrink-0 text-teal-700" />
                  <span className="min-w-0 flex-1 truncate">{csvFile ? csvFile.name : 'Choose a .csv file...'}</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden"
                    onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
                  />
                </label>
                {csvFile && (
                  <button
                    type="button"
                    aria-label="Remove CSV file"
                    onClick={clearFile}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                  >
                    <X className="h-3.5 w-3.5" />
                    Remove
                  </button>
                )}
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={checkDns}
                onChange={(e) => setCheckDns(e.target.checked)}
                className="rounded border-slate-300"
              />
              Verify domain & MX mail servers in real time (recommended)
            </label>

            <button
              type="submit"
              disabled={busy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              {busy ? 'Validating Emails...' : 'Validate Emails Now'}
            </button>
          </div>
        </div>
      </form>

      {output && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Validation Results</h2>
              <p className="text-xs text-slate-500">
                {output.summary.uniqueCount} unique checked ({output.summary.duplicateCount}{' '}
                duplicates removed)
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copyDeliverable()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Deliverable
              </button>
              <button
                type="button"
                onClick={() => exportCsv(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
              >
                <Download className="h-3.5 w-3.5" />
                Clean CSV
              </button>
              <button
                type="button"
                onClick={() => exportCsv(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                Full Report CSV
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
              <div className="text-emerald-800">Syntax + MX Valid</div>
              <div className="text-lg font-semibold text-emerald-700">{output.summary.deliverable}</div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs">
              <div className="text-amber-800">Risky</div>
              <div className="text-lg font-semibold text-amber-700">{output.summary.risky}</div>
            </div>
            <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 text-xs">
              <div className="text-rose-800">Undeliverable</div>
              <div className="text-lg font-semibold text-rose-700">{output.summary.undeliverable}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="text-slate-600">Disposable / Role</div>
              <div className="text-lg font-semibold text-slate-900">
                {output.summary.disposableCount + output.summary.roleBasedCount}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="text-slate-600">Typos / Suppressed</div>
              <div className="text-lg font-semibold text-slate-900">
                {output.summary.typoCount} / {output.summary.suppressedCount}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: `All (${output.results.length})` },
                { id: 'deliverable', label: `Syntax + MX Valid (${output.summary.deliverable})` },
                { id: 'risky', label: `Risky (${output.summary.risky})` },
                { id: 'undeliverable', label: `Undeliverable (${output.summary.undeliverable})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  filter === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-3 py-2.5 font-medium">Email</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium">Mail Server</th>
                  <th className="px-3 py-2.5 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleResults.slice(0, 500).map((row) => (
                  <tr key={row.email} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 font-mono text-slate-900">{row.normalized || row.email}</td>
                    <td className="px-3 py-2">
                      {row.status === 'deliverable' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" />
                          Syntax + MX Valid
                        </span>
                      )}
                      {row.status === 'risky' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
                          <AlertTriangle className="h-3 w-3" />
                          Risky
                        </span>
                      )}
                      {row.status === 'undeliverable' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                          <XCircle className="h-3 w-3" />
                          Undeliverable
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.mxProvider || '—'}</td>
                    <td className="px-3 py-2 text-slate-700">{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {visibleResults.length > 500 && (
            <p className="text-[11px] text-slate-500">
              Showing first 500 rows on screen — use Export CSV above to download all{' '}
              {visibleResults.length} validated addresses.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
