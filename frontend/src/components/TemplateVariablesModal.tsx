import React, { useMemo, useState } from 'react';
import { AlertCircle, Braces, Check, Plus, Save, Trash2 } from 'lucide-react';
import {
  CORE_VARIABLE_DEFS,
  RESERVED_VARIABLE_KEYS as RESERVED_KEYS,
  applyVariablesToText,
  buildVariableToken,
  extractTemplateVariablesWithFallbacks,
  normalizeVariableKey,
  resolvePreviewWithVariables,
} from '../lib/templateVariables';
import { Modal } from './Modal';

export {
  CORE_VARIABLE_DEFS,
  applyVariablesToText,
  buildVariableToken,
  extractTemplateVariablesWithFallbacks,
  normalizeVariableKey,
  resolvePreviewWithVariables,
};

export interface TemplateVariableEntry {
  id: string;
  key: string;
  label: string;
  fallback: string;
  isCore?: boolean;
}

function humanizeKey(key: string): string {
  return key
    .replace(/[_.-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

interface TemplateVariablesModalProps {
  title?: string;
  subject: string;
  htmlBody: string;
  initialFallbacks?: Record<string, string>;
  allowInsert?: boolean;
  onInsert?: (token: string) => void;
  onApply: (result: {
    fallbacks: Record<string, string>;
    removedKeys: string[];
  }) => void;
  onClose: () => void;
}

export const TemplateVariablesModal: React.FC<TemplateVariablesModalProps> = ({
  title = 'Email Variables & Fallback Values',
  subject,
  htmlBody,
  initialFallbacks = {},
  allowInsert = false,
  onInsert,
  onApply,
  onClose,
}) => {
  const extracted = useMemo(
    () => extractTemplateVariablesWithFallbacks(subject, htmlBody),
    [subject, htmlBody]
  );

  const [rows, setRows] = useState<TemplateVariableEntry[]>(() => {
    const initialMap = new Map<string, string>();
    for (const [k, v] of Object.entries(initialFallbacks)) {
      const norm = normalizeVariableKey(k);
      if (norm && !RESERVED_KEYS.has(norm)) initialMap.set(norm, v);
    }
    for (const item of extracted) {
      if (!initialMap.has(item.key) || (!initialMap.get(item.key) && item.fallback)) {
        initialMap.set(item.key, item.fallback);
      }
    }

    const coreKeys = new Set(CORE_VARIABLE_DEFS.map((c) => c.key));
    const list: TemplateVariableEntry[] = CORE_VARIABLE_DEFS.map((core) => ({
      id: `core-${core.key}`,
      key: core.key,
      label: core.label,
      fallback: initialMap.get(core.key) ?? core.defaultFallback,
      isCore: true,
    }));

    let customIdx = 0;
    for (const [key, fallback] of initialMap.entries()) {
      if (coreKeys.has(key) || key === 'email') continue;
      customIdx += 1;
      list.push({
        id: `var-${customIdx}-${key}`,
        key,
        label: humanizeKey(key),
        fallback,
        isCore: false,
      });
    }
    return list;
  });

  const [removedKeys, setRemovedKeys] = useState<string[]>([]);
  const [previewMissing, setPreviewMissing] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const coreRows = rows.filter((r) => r.isCore);
  const customRows = rows.filter((r) => !r.isCore);

  const addCustomVariable = () => {
    setError(null);
    setRows((prev) => [
      ...prev,
      {
        id: `var-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        key: '',
        label: '',
        fallback: '',
        isCore: false,
      },
    ]);
  };

  const updateRow = (id: string, patch: Partial<TemplateVariableEntry>) => {
    setError(null);
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (entry: TemplateVariableEntry) => {
    setError(null);
    const norm = normalizeVariableKey(entry.key);
    if (norm) {
      setRemovedKeys((prev) => (prev.includes(norm) ? prev : [...prev, norm]));
    }
    setRows((prev) => prev.filter((r) => r.id !== entry.id));
  };

  const fallbacksMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of rows) {
      const norm = normalizeVariableKey(r.key);
      if (norm && !RESERVED_KEYS.has(norm)) {
        map[norm] = r.fallback.trim();
      }
    }
    return map;
  }, [rows]);

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const norm = normalizeVariableKey(r.key);
      if (!r.isCore) {
        if (!norm && !r.fallback.trim()) {
          // Empty trailing custom variable row is optional/ignored
          continue;
        }
        if (!norm && r.fallback.trim()) {
          errs.push(`Custom variable #${i + 1}: Add a variable key name or clear this row.`);
          continue;
        }
        if (RESERVED_KEYS.has(norm)) {
          errs.push(`"${norm}" is reserved for unsubscribe handling.`);
          continue;
        }
      }
      if (norm && seen.has(norm)) {
        errs.push(`Duplicate variable "${norm}".`);
      }
      if (norm) seen.add(norm);
    }
    return errs;
  }, [rows]);

  const sampleValues = useMemo(() => {
    if (previewMissing) return {};
    const out: Record<string, string> = {
      email: 'alex@acmestudio.com',
      first_name: 'Alex',
      last_name: 'Morgan',
      name: 'Alex Morgan',
      company: 'Acme Studio',
      company_name: 'Acme Studio',
    };
    for (const r of customRows) {
      const norm = normalizeVariableKey(r.key);
      if (norm && !out[norm]) out[norm] = r.fallback.trim() || humanizeKey(norm);
    }
    return out;
  }, [previewMissing, customRows]);

  const previewSubject = useMemo(
    () =>
      resolvePreviewWithVariables(
        applyVariablesToText(subject, fallbacksMap, new Set(removedKeys)),
        sampleValues,
        fallbacksMap
      ),
    [subject, fallbacksMap, removedKeys, sampleValues]
  );

  const previewHtmlDoc = useMemo(() => {
    const synced = applyVariablesToText(htmlBody, fallbacksMap, new Set(removedKeys));
    const rendered = resolvePreviewWithVariables(synced, sampleValues, fallbacksMap);
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /></head><body style="margin:0;padding:16px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">${rendered}</body></html>`;
  }, [htmlBody, fallbacksMap, removedKeys, sampleValues]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (validationErrors.length > 0) {
      setError(validationErrors[0]);
      return;
    }
    onApply({
      fallbacks: fallbacksMap,
      removedKeys,
    });
    onClose();
  };

  return (
    <Modal title={title} onClose={onClose} wide>
      <p className="mb-4 text-xs text-slate-600">
        All template variables and fallbacks are optional. Configure fallback values if you want missing contact fields replaced automatically, or leave any field blank.
      </p>

      <form onSubmit={handleSave} className="space-y-5">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left column: core + custom variables */}
          <div className="space-y-4 lg:col-span-7">
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
                  <Braces className="h-4 w-4 text-teal-700" />
                  Core Recipient Variables (Optional)
                </h3>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                  All optional
                </span>
              </div>

              <div className="space-y-2.5">
                {coreRows.map((row) => {
                  const meta = CORE_VARIABLE_DEFS.find((c) => c.key === row.key);
                  return (
                    <div
                      key={row.id}
                      className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-slate-800">{row.label}</span>
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-teal-800">
                            {`{{${row.key}}}`}
                          </code>
                        </div>
                        {allowInsert && onInsert && (
                          <button
                            type="button"
                            onClick={() => onInsert(buildVariableToken(row.key, row.fallback))}
                            className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800 hover:bg-teal-100"
                          >
                            <Plus className="h-3 w-3" />
                            Insert
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={row.fallback}
                        onChange={(e) => updateRow(row.id, { fallback: e.target.value })}
                        placeholder={meta?.placeholder || 'Fallback when contact field is missing'}
                        aria-label={`${row.label} fallback value`}
                        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Custom variables section matching BrandSignatureModal */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                    Custom Email Variables ({customRows.length})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Add custom variables like <code className="font-mono">offer_code</code>, <code className="font-mono">city</code>, or <code className="font-mono">account_manager</code> and assign fallback values.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addCustomVariable}
                  className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Variable
                </button>
              </div>

              {customRows.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-center text-xs text-slate-400">
                  No custom variables added yet. Click &ldquo;Add Variable&rdquo; above to create one.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {customRows.map((row, idx) => {
                    const cleanKey = normalizeVariableKey(row.key);
                    return (
                      <div
                        key={row.id}
                        className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-500">
                            Variable #{idx + 1}
                            {cleanKey ? ` · {{${cleanKey}}}` : ''}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {allowInsert && onInsert && cleanKey && (
                              <button
                                type="button"
                                onClick={() => onInsert(buildVariableToken(cleanKey, row.fallback))}
                                className="inline-flex items-center gap-1 rounded border border-teal-200 bg-white px-2 py-0.5 text-[10px] font-medium text-teal-800 hover:bg-teal-50"
                              >
                                <Plus className="h-3 w-3" />
                                Insert
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => removeRow(row)}
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-0.5 text-[10px] font-medium text-rose-700 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              Remove
                            </button>
                          </div>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            placeholder="Variable key (optional, e.g. offer_code)"
                            value={row.key}
                            onChange={(e) => updateRow(row.id, { key: e.target.value })}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                          <input
                            type="text"
                            placeholder="Fallback value (optional — leave blank if none)"
                            value={row.fallback}
                            onChange={(e) => updateRow(row.id, { fallback: e.target.value })}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right column: live preview */}
          <div className="flex flex-col rounded-xl border border-slate-200 bg-slate-50 p-4 lg:col-span-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Live Variable Preview
              </h3>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[10px] font-medium">
                <button
                  type="button"
                  onClick={() => setPreviewMissing(true)}
                  className={`rounded px-2 py-0.5 ${previewMissing ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
                >
                  Missing Contact Info
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMissing(false)}
                  className={`rounded px-2 py-0.5 ${!previewMissing ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
                >
                  Sample Contact
                </button>
              </div>
            </div>
            <p className="mb-2 text-[11px] text-slate-500">
              {previewMissing
                ? 'Shows exactly what recipients see when their name or company is missing.'
                : 'Shows how populated CSV/contact values override fallback defaults.'}
            </p>
            <div className="mb-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
              <span className="font-semibold text-slate-500">Subject: </span>
              <span className="font-medium text-slate-900">{previewSubject || '(empty)'}</span>
            </div>
            <div className="flex-1 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-inner">
              <iframe
                title="Live Variable Preview"
                sandbox=""
                srcDoc={previewHtmlDoc}
                className="h-72 w-full border-0 lg:h-full"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
            <Check className="h-3.5 w-3.5 text-emerald-600" />
            {validationErrors.length > 0
              ? `${validationErrors.length} variable field(s) need attention`
              : `${rows.length} variable(s) configured`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={validationErrors.length > 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              Apply Variables to Email
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
