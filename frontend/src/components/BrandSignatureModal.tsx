import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  Link2,
  MessageCircle,
  Plus,
  Save,
  Signature,
  Trash2,
  Type,
} from 'lucide-react';
import { Modal } from './Modal';
import { apiRequest, ApiError } from '../lib/api';

export type BrandAttributeKind = 'text' | 'link';

export interface BrandAttributeItem {
  id: string;
  label: string;
  value: string;
  kind: BrandAttributeKind;
  url?: string;
}

export interface BrandSettingsRecord {
  id: string;
  brandName: string;
  signatureText: string;
  whatsappNumber: string;
  whatsappUrl: string;
  contactEmail: string;
  contactPhone: string;
  websiteUrl: string;
  attributes: BrandAttributeItem[];
  updatedAt?: string;
}

export const EMPTY_BRAND_SETTINGS: BrandSettingsRecord = {
  id: 'default',
  brandName: 'Northwind Global',
  signatureText: 'Best Regards,\nTeam Northwind Global',
  whatsappNumber: '+91 70248 04838',
  whatsappUrl: 'https://wa.me/917024804838',
  contactEmail: 'contact@northwind-demo.com',
  contactPhone: '+91 70248 04838',
  websiteUrl: 'https://northwind-demo.com',
  attributes: [],
};

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^(https?:\/\/|mailto:|tel:)/i.test(trimmed)) return trimmed;
  if (/^wa\.me\//i.test(trimmed)) return `https://${trimmed}`;
  return `https://${trimmed}`;
}

export function buildClientSignatureHtml(settings: BrandSettingsRecord): string {
  const signOffHtml = escapeHtml(settings.signatureText).replace(/\r?\n/g, '<br/>');
  const safeBrand = escapeHtml(settings.brandName);
  const safeWaNum = escapeHtml(settings.whatsappNumber);
  const safeWaUrl = escapeHtml(normalizeUrl(settings.whatsappUrl));
  const safeEmail = escapeHtml(settings.contactEmail);
  const safePhone = escapeHtml(settings.contactPhone);
  const safeWebsite = escapeHtml(normalizeUrl(settings.websiteUrl));
  const displayWebsite = safeWebsite.replace(/^https?:\/\//i, '').replace(/\/$/, '');

  const customRowsHtml = (settings.attributes || [])
    .filter((attr) => attr.label.trim() && attr.value.trim())
    .map((attr) => {
      const label = escapeHtml(attr.label.trim());
      const value = escapeHtml(attr.value.trim());
      if (attr.kind === 'link' && attr.url?.trim()) {
        const href = escapeHtml(normalizeUrl(attr.url.trim()));
        return `<div style="margin:3px 0;font-size:13px;line-height:1.5;color:#334155;"><strong style="color:#0F172A;">${label}:</strong> <a href="${href}" target="_blank" rel="noopener noreferrer" style="color:#0F6B66;font-weight:600;text-decoration:underline;">${value}</a></div>`;
      }
      return `<div style="margin:3px 0;font-size:13px;line-height:1.5;color:#334155;"><strong style="color:#0F172A;">${label}:</strong> ${value}</div>`;
    })
    .join('');

  return `<div data-northwind-signature="true" style="margin:22px 0 8px;padding:16px 18px;border-top:2px solid #0F6B66;background-color:#F8FAFC;border-radius:10px;">
  <p style="margin:0 0 12px;font-size:15px;line-height:1.6;font-weight:600;color:#0F172A;">${signOffHtml}</p>
  <div style="margin:0 0 10px;">
    <a href="${safeWaUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:8px 14px;border-radius:8px;background-color:#16A34A;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;">WhatsApp Us: ${safeWaNum}</a>
  </div>
  <div style="font-size:13px;line-height:1.6;color:#334155;">
    <div style="margin:2px 0;"><strong style="color:#0F172A;">${safeBrand}:</strong> <a href="${safeWebsite}" target="_blank" rel="noopener noreferrer" style="color:#0F6B66;font-weight:600;text-decoration:none;">${displayWebsite}</a></div>
    <div style="margin:2px 0;"><strong style="color:#0F172A;">Email:</strong> <a href="mailto:${safeEmail}" style="color:#0F6B66;text-decoration:none;">${safeEmail}</a> &nbsp;|&nbsp; <strong style="color:#0F172A;">Phone:</strong> <a href="tel:${safePhone.replace(/[^+\d]/g, '')}" style="color:#0F6B66;text-decoration:none;">${safePhone}</a></div>
    ${customRowsHtml}
  </div>
</div>`;
}

export function injectSignatureIntoHtml(html: string, settings: BrandSettingsRecord): string {
  const sigBlock = buildClientSignatureHtml(settings);
  let cleaned = String(html || '');

  // Remove existing managed signature blocks cleanly
  const marker = '<div data-northwind-signature="true"';
  while (true) {
    const startIdx = cleaned.toLowerCase().indexOf(marker.toLowerCase());
    if (startIdx === -1) break;
    let depth = 0;
    let endIdx = -1;
    const tagRegex = /<\/?div\b[^>]*>/gi;
    tagRegex.lastIndex = startIdx;
    let match: RegExpExecArray | null;
    while ((match = tagRegex.exec(cleaned)) !== null) {
      if (match[0].toLowerCase().startsWith('</div')) {
        depth -= 1;
        if (depth <= 0) {
          endIdx = match.index + match[0].length;
          break;
        }
      } else {
        depth += 1;
      }
    }
    if (endIdx === -1) {
      cleaned = cleaned.slice(0, startIdx);
      break;
    }
    cleaned = `${cleaned.slice(0, startIdx)}${cleaned.slice(endIdx)}`;
  }

  const unsubHrMatch = /<hr[^>]*>\s*<p[^>]*>[\s\S]{0,400}?\{\{unsubscribe_url\}\}/i.exec(cleaned);
  if (unsubHrMatch && typeof unsubHrMatch.index === 'number') {
    return `${cleaned.slice(0, unsubHrMatch.index)}${sigBlock}${cleaned.slice(unsubHrMatch.index)}`;
  }

  const unsubParaMatch = /<p[^>]*>[\s\S]{0,400}?\{\{unsubscribe_url\}\}/i.exec(cleaned);
  if (unsubParaMatch && typeof unsubParaMatch.index === 'number') {
    return `${cleaned.slice(0, unsubParaMatch.index)}${sigBlock}${cleaned.slice(unsubParaMatch.index)}`;
  }

  if (/<\/body>/i.test(cleaned)) {
    return cleaned.replace(/<\/body>/i, `${sigBlock}\n</body>`);
  }

  return `${cleaned}\n${sigBlock}`;
}

interface BrandSignatureModalProps {
  initialSettings: BrandSettingsRecord | null;
  onClose: () => void;
  onSaved: (settings: BrandSettingsRecord) => void;
}

export function BrandSignatureModal({
  initialSettings,
  onClose,
  onSaved,
}: BrandSignatureModalProps) {
  const [form, setForm] = useState<BrandSettingsRecord>(
    initialSettings || EMPTY_BRAND_SETTINGS
  );
  const [loading, setLoading] = useState(!initialSettings);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const loadAbortRef = useRef<AbortController | null>(null);

  const loadSettings = useCallback(() => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoading(true);
    setLoadError(null);
    apiRequest<{ settings: BrandSettingsRecord }>('/api/brand-settings', {
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted && res.settings) {
          setForm(res.settings);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setLoadError(err instanceof ApiError ? err.message : 'Failed to load brand settings');
      })
      .finally(() => {
        if (loadAbortRef.current === controller) {
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    if (initialSettings) {
      loadAbortRef.current?.abort();
      setForm(initialSettings);
      setLoading(false);
      setLoadError(null);
      return;
    }
    loadSettings();
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [initialSettings, loadSettings]);

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (!form.brandName.trim()) errs.push('Brand Name is required.');
    if (!form.signatureText.trim()) errs.push('Signature Text is required.');
    if (!form.whatsappNumber.trim()) errs.push('WhatsApp Number is required.');
    if (!form.whatsappUrl.trim()) errs.push('WhatsApp Contact Link is required.');
    if (!form.contactEmail.trim()) errs.push('Contact Email is required.');
    if (!form.contactPhone.trim()) errs.push('Contact Phone is required.');
    if (!form.websiteUrl.trim()) errs.push('Website URL is required.');
    form.attributes.forEach((attr, idx) => {
      if (!attr.label.trim()) errs.push(`Custom attribute #${idx + 1}: Label is required.`);
      if (!attr.value.trim()) errs.push(`Custom attribute #${idx + 1}: Value is required.`);
      if (attr.kind === 'link' && !(attr.url || '').trim()) {
        errs.push(`Custom attribute #${idx + 1}: Link URL is required.`);
      }
    });
    return errs;
  }, [form]);

  const previewHtml = useMemo(() => {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>Signature Preview</title></head><body style="margin:0;padding:16px;background:#ffffff;font-family:'Manrope',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">${buildClientSignatureHtml(
      form
    )}</body></html>`;
  }, [form]);

  const addAttribute = (kind: BrandAttributeKind = 'text') => {
    setForm((prev) => ({
      ...prev,
      attributes: [
        ...prev.attributes,
        {
          id: `attr-${Date.now()}-${prev.attributes.length + 1}`,
          label: '',
          value: '',
          kind,
          ...(kind === 'link' ? { url: 'https://' } : {}),
        },
      ],
    }));
  };

  const updateAttribute = (id: string, patch: Partial<BrandAttributeItem>) => {
    setForm((prev) => ({
      ...prev,
      attributes: prev.attributes.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    }));
  };

  const removeAttribute = (id: string) => {
    setForm((prev) => ({
      ...prev,
      attributes: prev.attributes.filter((a) => a.id !== id),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(false);
    if (validationErrors.length > 0) {
      setError(validationErrors[0]);
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ settings: BrandSettingsRecord }>('/api/brand-settings', {
        method: 'PUT',
        body: JSON.stringify({
          brandName: form.brandName.trim(),
          signatureText: form.signatureText.trim(),
          whatsappNumber: form.whatsappNumber.trim(),
          whatsappUrl: form.whatsappUrl.trim(),
          contactEmail: form.contactEmail.trim(),
          contactPhone: form.contactPhone.trim(),
          websiteUrl: form.websiteUrl.trim(),
          attributes: form.attributes.map((a) => ({
            id: a.id,
            label: a.label.trim(),
            value: a.value.trim(),
            kind: a.kind,
            ...(a.kind === 'link' ? { url: (a.url || '').trim() } : {}),
          })),
        }),
      });
      setForm(res.settings);
      setSavedNotice(true);
      onSaved(res.settings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save brand attributes');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Brand Identity, Signature & Attributes"
      onClose={onClose}
      wide
    >
      <p className="mb-4 text-xs text-slate-600">
        All active fields and custom attributes are required (no optional blanks). Saved attributes are automatically embedded in every generated email.
      </p>
      {loading ? (
        <div role="status" className="py-12 text-center text-sm text-slate-500">
          Loading saved signature settings...
        </div>
      ) : loadError ? (
        <div className="space-y-4 py-6">
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            <button
              type="button"
              onClick={loadSettings}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Retry
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-5">
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {savedNotice && (
            <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
              <Check className="h-4 w-4 shrink-0" />
              <span>Brand signature saved — all new AI and starter emails will use these attributes automatically.</span>
            </div>
          )}

          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left column: editable fields */}
            <div className="space-y-4 lg:col-span-7">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
                    <Signature className="h-4 w-4 text-teal-700" />
                    Core Signature & Contact Details
                  </h3>
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    Every field required
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Brand Name *</span>
                    <input
                      type="text"
                      required
                      value={form.brandName}
                      onChange={(e) => setForm({ ...form, brandName: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Website URL *</span>
                    <input
                      type="text"
                      required
                      value={form.websiteUrl}
                      onChange={(e) => setForm({ ...form, websiteUrl: e.target.value })}
                      placeholder="https://northwind-demo.com"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="text-xs font-medium text-slate-700">Email Signature Sign-Off *</span>
                  <textarea
                    required
                    rows={2}
                    value={form.signatureText}
                    onChange={(e) => setForm({ ...form, signatureText: e.target.value })}
                    placeholder={'Best Regards,\nTeam Northwind Global'}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </label>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="flex items-center gap-1 text-xs font-medium text-slate-700">
                      <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                      WhatsApp Display Number *
                    </span>
                    <input
                      type="text"
                      required
                      value={form.whatsappNumber}
                      onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value })}
                      placeholder="+91 70248 04838"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </label>

                  <label className="block">
                    <span className="flex items-center gap-1 text-xs font-medium text-slate-700">
                      <ExternalLink className="h-3.5 w-3.5 text-emerald-600" />
                      WhatsApp Link (wa.me) *
                    </span>
                    <input
                      type="text"
                      required
                      value={form.whatsappUrl}
                      onChange={(e) => setForm({ ...form, whatsappUrl: e.target.value })}
                      placeholder="https://wa.me/917024804838"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Contact Email *</span>
                    <input
                      type="email"
                      required
                      value={form.contactEmail}
                      onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                      placeholder="contact@northwind-demo.com"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Contact Phone *</span>
                    <input
                      type="text"
                      required
                      value={form.contactPhone}
                      onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                      placeholder="+91 70248 04838"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              {/* Editable custom attributes section */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                      Custom Signature Attributes ({form.attributes.length})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Add role, office address, catalog link, GST/CIN, social handles — remove any unused row (active rows cannot be blank).
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => addAttribute('text')}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Text
                    </button>
                    <button
                      type="button"
                      onClick={() => addAttribute('link')}
                      className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Add Link
                    </button>
                  </div>
                </div>

                {form.attributes.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-center text-xs text-slate-400">
                    No custom attributes added yet. Click &ldquo;Add Text&rdquo; or &ldquo;Add Link&rdquo; above to customize further.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {form.attributes.map((attr, idx) => (
                      <div
                        key={attr.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-500">
                            Attribute #{idx + 1}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                updateAttribute(attr.id, {
                                  kind: attr.kind === 'link' ? 'text' : 'link',
                                  url: attr.kind === 'text' ? attr.url || 'https://' : undefined,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
                              title="Toggle Text vs Link"
                            >
                              {attr.kind === 'link' ? (
                                <>
                                  <Link2 className="h-3 w-3 text-teal-600" /> Clickable Link
                                </>
                              ) : (
                                <>
                                  <Type className="h-3 w-3 text-slate-500" /> Plain Text
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeAttribute(attr.id)}
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-0.5 text-[10px] font-medium text-rose-700 hover:bg-rose-50"
                              title="Remove attribute"
                            >
                              <Trash2 className="h-3 w-3" />
                              Remove
                            </button>
                          </div>
                        </div>

                        <div className={`grid gap-2 ${attr.kind === 'link' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                          <input
                            type="text"
                            required
                            placeholder="Label * (e.g. Catalog)"
                            value={attr.label}
                            onChange={(e) => updateAttribute(attr.id, { label: e.target.value })}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                          <input
                            type="text"
                            required
                            placeholder="Display Value * (e.g. View 2026 Lookbook)"
                            value={attr.value}
                            onChange={(e) => updateAttribute(attr.id, { value: e.target.value })}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                          {attr.kind === 'link' && (
                            <input
                              type="text"
                              required
                              placeholder="URL * (https://...)"
                              value={attr.url || ''}
                              onChange={(e) => updateAttribute(attr.id, { url: e.target.value })}
                              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right column: live signature preview */}
            <div className="flex flex-col rounded-xl border border-slate-200 bg-slate-50 p-4 lg:col-span-5">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                  Live Signature Preview
                </h3>
                <span className="text-[11px] text-slate-500">Rendered HTML block</span>
              </div>
              <p className="mb-3 text-[11px] text-slate-500">
                This standardized block appears automatically above the unsubscribe footer across templates and Gemini variations.
              </p>
              <div className="flex-1 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-inner">
                <iframe
                  title="Live Signature Preview"
                  sandbox=""
                  srcDoc={previewHtml}
                  className="h-72 w-full border-0 lg:h-full"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
            <span className="text-[11px] text-slate-500">
              {validationErrors.length > 0
                ? `${validationErrors.length} required field(s) missing`
                : 'All signature attributes complete & ready'}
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
                disabled={saving || validationErrors.length > 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving...' : 'Save Signature Settings'}
              </button>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
