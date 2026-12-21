import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  FileBarChart2,
  FileText,
  Loader2,
  Paperclip,
  RefreshCw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import {
  ACCENT_PRESETS,
  AI_TEMPLATE_PRESETS,
  AiPresetId,
  DEFAULT_GEMINI_MODEL,
  EMAIL_FORMATS,
  EMAIL_TONES,
  EmailFormatOption,
  GEMINI_MODELS,
  GeminiModelOption,
  ToneOption,
  VISUAL_THEMES,
  VisualThemeOption,
  WRITING_STYLES,
  WritingStyleOption,
  resolveAiPreset,
} from '../lib/templateOptions';
import { Modal } from './Modal';

export interface AttachmentMeta {
  filename: string;
  url: string;
  contentType?: string;
}

export type { EmailFormatOption };

export interface GeneratedDraft {
  label?: string;
  angle?: string;
  name: string;
  subject: string;
  preheader?: string;
  htmlBody: string;
  textBody: string;
  variables: string[];
  detectedCategory: string;
  tone: string;
  format?: string;
  visualTheme?: string;
  generatorMode?: string;
  modelUsed?: string;
  attachments?: AttachmentMeta[];
  extracted?: {
    audience?: string;
    topic: string;
    offer?: string;
    promoCode?: string;
    dateTime?: string;
  };
}

interface TemplateCreatorModalProps {
  onClose: () => void;
  onUseDraft: (draft: GeneratedDraft) => void;
  onSaved: () => Promise<void>;
}

const QUICK_PROMPTS = [
  {
    label: 'Festive Corporate Gifting (HR)',
    text: 'Write an outreach email to HR leads about curated Christmas & New Year employee gift hampers from Northwind Global — custom company branding, 1-working-day shortlist, and doorstep delivery across India.',
  },
  {
    label: 'Onboarding Welcome Kits',
    text: 'Introduce Northwind day-one employee welcome kits (apparel, smart bag, drinkware, stationery) to People Ops managers at fast-growing tech teams. Include https://northwind-demo.com/products?bestFor=Onboarding',
  },
  {
    label: 'Northwind Colored Showcase',
    text: 'Create an email highlighting Northwind Global client & partner gifting programmes (gourmet hampers, tech accessories, custom packaging) in a full colored Northwind theme. Pick modern format from web.',
  },
  {
    label: 'B2B Gifting Digest',
    text: 'Quarterly corporate gifting digest for procurement teams: 1) Same-day dispatch in 40+ cities 2) Custom branded bags & apparel 3) Institutional pricing with 1-day curation shortlist.',
  },
];

const REPORT_TYPES: Array<{
  type: 'send_logs_csv' | 'campaign_summary_csv' | 'campaign_summary_html';
  label: string;
}> = [
  { type: 'send_logs_csv', label: 'Send Logs Report (CSV)' },
  { type: 'campaign_summary_csv', label: 'Campaign Summary (CSV)' },
  { type: 'campaign_summary_html', label: 'Campaign Report (HTML)' },
];

export const TemplateCreatorModal: React.FC<TemplateCreatorModalProps> = ({
  onClose,
  onUseDraft,
  onSaved,
}) => {
  const [prompt, setPrompt] = useState(QUICK_PROMPTS[0].text);
  const [selectedPreset, setSelectedPreset] = useState<AiPresetId>('marketing');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [format, setFormat] = useState<EmailFormatOption>(
    resolveAiPreset('marketing').format
  );
  const [visualTheme, setVisualTheme] = useState<VisualThemeOption>(
    resolveAiPreset('marketing').visualTheme
  );
  const [tone, setTone] = useState<ToneOption>(resolveAiPreset('marketing').tone);
  const [writingStyle, setWritingStyle] = useState<WritingStyleOption>(
    resolveAiPreset('marketing').writingStyle
  );
  const [brandName, setBrandName] = useState('Northwind Global');
  const [accentColor, setAccentColor] = useState('#B84D0D');
  const [ctaUrl, setCtaUrl] = useState('https://northwind-demo.com/products');
  const [brandContext, setBrandContext] = useState('');
  const [geminiModel, setGeminiModel] = useState<GeminiModelOption>(DEFAULT_GEMINI_MODEL);

  const applyAiPreset = (presetId: AiPresetId) => {
    const preset = resolveAiPreset(presetId);
    setSelectedPreset(preset.id);
    setFormat(preset.format);
    setTone(preset.tone);
    setWritingStyle(preset.writingStyle);
    setVisualTheme(preset.visualTheme);
  };
  const [includePersonalization, setIncludePersonalization] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);

  const [variations, setVariations] = useState<GeneratedDraft[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [previewMode, setPreviewMode] = useState<'html' | 'text'>('html');
  const [busy, setBusy] = useState(false);
  const [attachBusy, setAttachBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ defaultModel?: GeminiModelOption }>('/api/templates/ai-config')
      .then((res) => {
        if (active && res.defaultModel) {
          setGeminiModel(res.defaultModel);
        }
      })
      .catch(() => {
        /* non-blocking default lookup */
      });
    return () => {
      active = false;
    };
  }, []);

  const activeDraft = variations[selectedIdx] ?? null;

  const runGeneration = async (variationHint?: string) => {
    setBusy(true);
    setError(null);
    setFallbackReason(null);
    try {
      const res = await apiRequest<{
        draft: GeneratedDraft;
        variations?: GeneratedDraft[];
        usedFallback?: boolean;
        fallbackReason?: string;
      }>('/api/templates/generate', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'prompt',
          prompt,
          format,
          visualTheme,
          tone: tone || undefined,
          writingStyle,
          brandName,
          brandContext: brandContext.trim() || undefined,
          ctaUrl: ctaUrl.trim() || undefined,
          accentColor,
          includePersonalization,
          geminiModel,
          variationsCount: 3,
          variationHint,
          attachments,
          save: false,
        }),
      });
      const list = (
        res.variations && res.variations.length > 0 ? res.variations : [res.draft]
      ).map((item) => ({ ...item, attachments }));
      setVariations(list);
      setFallbackReason(
        res.usedFallback
          ? res.fallbackReason || 'Gemini AI fell back to offline smart drafts.'
          : null
      );
      setSelectedIdx(0);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not generate template variations');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    await runGeneration();
  };

  const handleUploadAttachments = async (files: File[]) => {
    if (!files.length) return;
    setAttachBusy(true);
    setError(null);
    try {
      for (const file of files) {
        const form = new FormData();
        form.append('file', file);
        const res = await apiRequest<{ attachment: AttachmentMeta }>('/api/attachments/upload', {
          method: 'POST',
          body: form,
        });
        setAttachments((prev) =>
          prev.some((a) => a.url === res.attachment.url) ? prev : [...prev, res.attachment]
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not upload attachment');
    } finally {
      setAttachBusy(false);
    }
  };

  const handleAttachGeneratedReport = async (
    reportType: 'send_logs_csv' | 'campaign_summary_csv' | 'campaign_summary_html'
  ) => {
    setAttachBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ attachment: AttachmentMeta }>('/api/attachments/report', {
        method: 'POST',
        body: JSON.stringify({ reportType }),
      });
      setAttachments((prev) =>
        prev.some((a) => a.url === res.attachment.url) ? prev : [...prev, res.attachment]
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not generate report attachment');
    } finally {
      setAttachBusy(false);
    }
  };

  const removeAttachment = (idx: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveNow = async () => {
    if (!activeDraft) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/api/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: activeDraft.name,
          subject: activeDraft.subject,
          preheader: activeDraft.preheader || null,
          attachments,
          htmlBody: activeDraft.htmlBody,
          textBody: activeDraft.textBody,
        }),
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save generated template');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Automated Template Creator (Gemini AI)" onClose={onClose} wide>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1 text-xs font-medium text-[#B84D0D]">
            <Sparkles className="h-3.5 w-3.5" />
            Real Northwind Identity · 3 Distinct HTML Variations
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={includePersonalization}
              onChange={(e) => setIncludePersonalization(e.target.checked)}
              className="rounded border-slate-300"
            />
            Optional: Include personalization variables ({'{{first_name}}'} &amp; {'{{company}}'})
          </label>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleGenerate} className="space-y-4">
          {/* 4 Clean AI Presets */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">Choose Email Style Preset</span>
              <span className="text-[11px] text-slate-500">
                Auto-selects format, tone, style &amp; Gemini 4 Hydrogen
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {AI_TEMPLATE_PRESETS.map((preset) => {
                const active = selectedPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => applyAiPreset(preset.id)}
                    className={`rounded-xl border p-3 text-left transition ${
                      active
                        ? 'border-[#B84D0D] bg-orange-50/75 ring-1 ring-[#B84D0D]/30'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">{preset.label}</div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">
                      {preset.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible Advanced / Customize Panel */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60">
            <button
              type="button"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 hover:text-slate-900"
            >
              <span>Advanced / Customize (Format, Tone, Theme, Model &amp; Brand)</span>
              <span className="text-[11px] font-medium text-[#B84D0D]">
                {showAdvanced ? 'Hide' : 'Customize'}
              </span>
            </button>

            {showAdvanced && (
              <div className="space-y-3 border-t border-slate-200 p-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Email Format</label>
                    <select
                      aria-label="Email format"
                      value={format}
                      onChange={(e) => setFormat(e.target.value as EmailFormatOption)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      {EMAIL_FORMATS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Visual Theme</label>
                    <select
                      aria-label="Visual theme"
                      value={visualTheme}
                      onChange={(e) => setVisualTheme(e.target.value as VisualThemeOption)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      {VISUAL_THEMES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Tone</label>
                    <select
                      aria-label="Tone"
                      value={tone}
                      onChange={(e) => setTone(e.target.value as ToneOption)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      {EMAIL_TONES.map((opt) => (
                        <option key={opt.value || 'auto'} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Writing Style</label>
                    <select
                      aria-label="Writing style"
                      value={writingStyle}
                      onChange={(e) => setWritingStyle(e.target.value as WritingStyleOption)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      {WRITING_STYLES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Gemini Model</label>
                    <select
                      aria-label="Gemini model"
                      value={geminiModel}
                      onChange={(e) => setGeminiModel(e.target.value as GeminiModelOption)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      {GEMINI_MODELS.map((opt) => (
                        <option key={opt.value} value={opt.value} title={opt.hint}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Brand Name</label>
                    <input
                      type="text"
                      value={brandName}
                      onChange={(e) => setBrandName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">CTA / Destination URL</label>
                    <input
                      type="url"
                      value={ctaUrl}
                      onChange={(e) => setCtaUrl(e.target.value)}
                      placeholder="https://northwind-demo.com/products"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Theme Accent Color</label>
                    <div className="flex items-center gap-1.5">
                      {ACCENT_PRESETS.map((color) => (
                        <button
                          key={color.value}
                          type="button"
                          title={color.label}
                          onClick={() => setAccentColor(color.value)}
                          style={{ backgroundColor: color.value }}
                          className={`h-7 w-7 rounded-full border-2 ${
                            accentColor.toLowerCase() === color.value.toLowerCase()
                              ? 'border-slate-900 ring-2 ring-slate-300'
                              : 'border-white'
                          }`}
                        />
                      ))}
                      <input
                        type="color"
                        aria-label="Custom brand color"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="h-7 w-9 cursor-pointer rounded border border-slate-300 bg-white p-0.5"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Optional Extra Brand Context (uses real Northwind Global website profile by default)
                  </label>
                  <textarea
                    rows={2}
                    value={brandContext}
                    onChange={(e) => setBrandContext(e.target.value)}
                    placeholder="Override Northwind default context or add specific campaign details, sender signature name, pricing..."
                    className="w-full rounded-lg border border-slate-300 bg-white p-2 text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700">
              Describe the email you want to create
            </label>
            <textarea
              required
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe the recipient, purpose, offer, or styling direction..."
              className="w-full rounded-lg border border-slate-300 p-3 text-xs leading-relaxed"
            />
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setPrompt(preset.text)}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>



          {/* Attachments */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Paperclip className="h-3.5 w-3.5 text-[#B84D0D]" />
                Attachments (Optional — Files &amp; Reports)
              </span>
              {attachBusy && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[#B84D0D]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Preparing attachment...
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                <Upload className="h-3.5 w-3.5 text-[#B84D0D]" />
                Upload File
                <input
                  type="file"
                  multiple
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.gif,.webp"
                  disabled={attachBusy}
                  className="sr-only"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    void handleUploadAttachments(files);
                  }}
                />
              </label>

              {REPORT_TYPES.map((rep) => (
                <button
                  key={rep.type}
                  type="button"
                  disabled={attachBusy}
                  onClick={() => void handleAttachGeneratedReport(rep.type)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-900 hover:bg-indigo-100 disabled:opacity-50"
                >
                  <FileBarChart2 className="h-3.5 w-3.5" />+ {rep.label}
                </button>
              ))}
            </div>

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {attachments.map((att, idx) => (
                  <span
                    key={`${att.url}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700"
                  >
                    <FileText className="h-3 w-3 text-[#B84D0D]" />
                    <span className="max-w-[200px] truncate">{att.filename}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${att.filename}`}
                      onClick={() => removeAttachment(idx)}
                      className="rounded-full p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {variations.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runGeneration(
                    'Generate fresh angles, different opening hooks, and distinct HTML arrangements from the previous batch.'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={'h-3.5 w-3.5 ' + (busy ? 'animate-spin' : '')} />
                Remix 3 Fresh Angles
              </button>
            )}
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#B84D0D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#963D0A] disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {busy ? 'Generating 3 Variations...' : 'Generate 3 Variations'}
            </button>
          </div>
        </form>

        {activeDraft && (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            {(fallbackReason || activeDraft.generatorMode === 'smart-semantic') && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                <div>
                  <span className="font-semibold">Offline Smart Draft Fallback: </span>
                  {fallbackReason ||
                    'Gemini AI was unavailable; set a valid Gemini API key in Admin Settings to enable live Gemini AI.'}
                </div>
              </div>
            )}
            {/* Variation Switcher */}
            {variations.length > 1 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {variations.map((v, idx) => (
                  <button
                    key={`${v.subject}-${idx}`}
                    type="button"
                    onClick={() => setSelectedIdx(idx)}
                    className={`rounded-xl border p-2.5 text-left transition ${
                      selectedIdx === idx
                        ? 'border-[#B84D0D] bg-orange-50/70 ring-1 ring-[#B84D0D]/30'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-900">
                      <span className="truncate">{v.label || `Variation ${idx + 1}`}</span>
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] capitalize text-slate-600">
                        {(v.format || '').replace(/_/g, ' ')}
                      </span>
                    </div>
                    {v.angle && (
                      <p className="mt-1 line-clamp-2 text-[10px] text-slate-500">{v.angle}</p>
                    )}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900">{activeDraft.name}</div>
                <div className="text-xs text-slate-700">Subject: {activeDraft.subject}</div>
                {activeDraft.preheader && (
                  <div className="text-[11px] text-slate-500">
                    Preheader: {activeDraft.preheader}
                  </div>
                )}
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setPreviewMode('html')}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    previewMode === 'html' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600'
                  }`}
                >
                  HTML Preview
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('text')}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    previewMode === 'text' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600'
                  }`}
                >
                  Plain Text
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="rounded-full bg-orange-50 px-2 py-0.5 font-medium text-[#B84D0D]">
                Format: {(activeDraft.format || 'announcement').replace(/_/g, ' ')}
              </span>
              <span className="rounded-full bg-slate-200/70 px-2 py-0.5 font-medium text-slate-800">
                Tone: {activeDraft.tone}
              </span>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-800">
                Engine:{' '}
                {activeDraft.generatorMode === 'gemini-ai'
                  ? `Gemini AI (${activeDraft.modelUsed || geminiModel})`
                  : 'Smart Fallback'}
              </span>
              {attachments.length > 0 && (
                <span className="rounded-full bg-slate-200 px-2 py-0.5 font-medium text-slate-800">
                  {attachments.length} attachment(s)
                </span>
              )}
            </div>

            {previewMode === 'html' ? (
              <iframe
                title="Generated template preview"
                sandbox=""
                srcDoc={activeDraft.htmlBody}
                className="h-80 w-full rounded-lg border border-slate-200 bg-white"
              />
            ) : (
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 font-mono text-xs text-slate-800">
                {activeDraft.textBody}
              </pre>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => onUseDraft({ ...activeDraft, attachments })}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Open in Visual Editor
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveNow()}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Selected Template'}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
