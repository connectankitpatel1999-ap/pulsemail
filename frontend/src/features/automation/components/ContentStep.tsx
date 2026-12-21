import React, { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Code2, Edit3, Eye, FileUp, Loader2, Sparkles, X } from 'lucide-react';
import { AttachmentManager, AttachmentMeta } from '../../../components/AttachmentManager';
import type { GeneratedDraft } from '../../../components/TemplateCreatorModal';
import { sanitizeEmailHtmlForEditor } from '../../../lib/emailSanitizer';
import { resolvePreviewWithVariables } from '../../../lib/templateVariables';
import {
  AI_TEMPLATE_PRESETS,
  AiPresetId,
  EMAIL_FORMATS,
  EMAIL_TONES,
  GEMINI_MODELS,
  GeminiModelOption,
  VISUAL_THEMES,
  WRITING_STYLES,
} from '../../../lib/templateOptions';
import { Template } from '../../../types';
import { TemplateSource, VariableChip, canAdvanceFromContent } from '../automationWizardHelpers';
import { VariableToolbar } from './VariableToolbar';

const FIELD_CLS =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20';
const AREA_CLS =
  'w-full rounded-lg border border-slate-300 p-2.5 text-xs focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20';

const TEMPLATE_TABS: Array<{ id: TemplateSource; label: string }> = [
  { id: 'existing', label: 'Select Existing' },
  { id: 'auto', label: 'Auto-Create (Gemini AI)' },
  { id: 'upload', label: 'Upload HTML' },
];

interface ContentStepProps {
  templateSource: TemplateSource;
  onTemplateSourceChange: (src: TemplateSource) => void;
  templates: Template[];
  existingTemplateId: string;
  onExistingTemplateIdChange: (id: string) => void;
  baseTemplateId: string;
  onAdaptTemplate: (templateId: string) => void;
  onClearBaseTemplate: () => void;
  autoPrompt: string;
  onAutoPromptChange: (val: string) => void;
  selectedAiPreset: AiPresetId;
  onApplyAiPreset: (id: AiPresetId) => void;
  showAdvancedAi: boolean;
  onToggleAdvancedAi: () => void;
  autoFormat: string;
  onAutoFormatChange: (val: string) => void;
  visualTheme: string;
  onVisualThemeChange: (val: string) => void;
  autoTone: string;
  onAutoToneChange: (val: string) => void;
  autoWritingStyle: string;
  onAutoWritingStyleChange: (val: string) => void;
  geminiModel: GeminiModelOption;
  onGeminiModelChange: (val: GeminiModelOption) => void;
  includePersonalization: boolean;
  onIncludePersonalizationChange: (val: boolean) => void;
  brandName: string;
  onBrandNameChange: (val: string) => void;
  ctaUrl: string;
  onCtaUrlChange: (val: string) => void;
  accentColor: string;
  onAccentColorChange: (val: string) => void;
  generatingAi: boolean;
  aiVariations: GeneratedDraft[];
  onPreviewAiVariations: () => void;
  onOpenVariationsModal: () => void;
  uploadedName: string;
  onUploadedNameChange: (val: string) => void;
  uploadedSubject: string;
  onUploadedSubjectChange: (val: string) => void;
  setupSubjectOverride?: string;
  onSetupSubjectOverrideChange?: (val: string) => void;
  templateFile: File | null;
  onTemplateFileChange: (file: File | null) => void;
  uploadedFileHtml?: string;
  onUploadedFileHtmlChange?: (val: string) => void;
  previewSubject?: string;
  previewHtmlBody?: string;
  setupVariableChips: VariableChip[];
  onUpdateFallback: (key: string, nextFallback: string) => void;
  onOpenVariablesModal: () => void;
  formAttachments: AttachmentMeta[];
  attachBusy: boolean;
  onUploadAttachments: (files: File[]) => void;
  onRemoveAttachment: (index: number) => void;
  runName: string;
  onRunNameChange: (val: string) => void;
  onBack: () => void;
  onNext: () => void;
}

export const ContentStep: React.FC<ContentStepProps> = ({
  templateSource,
  onTemplateSourceChange,
  templates,
  existingTemplateId,
  onExistingTemplateIdChange,
  baseTemplateId,
  onAdaptTemplate,
  onClearBaseTemplate,
  autoPrompt,
  onAutoPromptChange,
  selectedAiPreset,
  onApplyAiPreset,
  showAdvancedAi,
  onToggleAdvancedAi,
  autoFormat,
  onAutoFormatChange,
  visualTheme,
  onVisualThemeChange,
  autoTone,
  onAutoToneChange,
  autoWritingStyle,
  onAutoWritingStyleChange,
  geminiModel,
  onGeminiModelChange,
  includePersonalization,
  onIncludePersonalizationChange,
  brandName,
  onBrandNameChange,
  ctaUrl,
  onCtaUrlChange,
  accentColor,
  onAccentColorChange,
  generatingAi,
  aiVariations,
  onPreviewAiVariations,
  onOpenVariationsModal,
  uploadedName,
  onUploadedNameChange,
  uploadedSubject,
  onUploadedSubjectChange,
  setupSubjectOverride = '',
  onSetupSubjectOverrideChange,
  templateFile,
  onTemplateFileChange,
  uploadedFileHtml = '',
  onUploadedFileHtmlChange,
  previewSubject = '',
  previewHtmlBody = '',
  setupVariableChips,
  onUpdateFallback,
  onOpenVariablesModal,
  formAttachments,
  attachBusy,
  onUploadAttachments,
  onRemoveAttachment,
  runName,
  onRunNameChange,
  onBack,
  onNext,
}) => {
  const htmlFileInputRef = useRef<HTMLInputElement>(null);
  const [contentViewTab, setContentViewTab] = useState<'preview' | 'quick' | 'code'>('preview');

  const readiness = canAdvanceFromContent({
    templateSource,
    existingTemplateId,
    autoPrompt,
    baseTemplateId,
    uploadedSubject,
    templateFile,
  });

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (idx + delta + TEMPLATE_TABS.length) % TEMPLATE_TABS.length;
    onTemplateSourceChange(TEMPLATE_TABS[nextIdx].id);
    const nextBtn = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[
      nextIdx
    ];
    nextBtn?.focus();
  };

  const fallbackSampleMap = Object.fromEntries(
    setupVariableChips.map((c) => [c.key, c.sampleValue || c.fallback || c.key])
  );
  const fallbackDefaultsMap = Object.fromEntries(
    setupVariableChips.map((c) => [c.key, c.fallback || ''])
  );
  const renderedSubjectPreview = resolvePreviewWithVariables(
    previewSubject,
    fallbackSampleMap,
    fallbackDefaultsMap
  );
  const renderedHtmlPreview = sanitizeEmailHtmlForEditor(
    resolvePreviewWithVariables(previewHtmlBody, fallbackSampleMap, fallbackDefaultsMap)
  );

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">
          Step 2: Email Content &amp; Attachments
        </h2>
        <p className="text-xs text-slate-500">
          Choose an existing template, auto-generate with Gemini AI, or upload an HTML file.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Template source">
        {TEMPLATE_TABS.map((tab, idx) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            tabIndex={templateSource === tab.id ? 0 : -1}
            aria-selected={templateSource === tab.id}
            onClick={() => onTemplateSourceChange(tab.id)}
            onKeyDown={(e) => handleTabKeyDown(e, idx)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
              templateSource === tab.id
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {templateSource === 'existing' && (
        <div className="space-y-2.5">
          <div>
            <label htmlFor="template-select" className="mb-1 block text-xs font-medium text-slate-700">
              Template
            </label>
            <select
              id="template-select"
              value={existingTemplateId}
              onChange={(e) => onExistingTemplateIdChange(e.target.value)}
              className={FIELD_CLS}
            >
              <option value="">Choose a saved template...</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — {t.subject}
                </option>
              ))}
            </select>
          </div>
          {existingTemplateId && (
            <button
              type="button"
              onClick={() => onAdaptTemplate(existingTemplateId)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-[11px] font-medium text-[#B84D0D] hover:bg-orange-100"
            >
              <Sparkles className="h-3 w-3" />
              Adapt Selected Template with Gemini AI
            </button>
          )}
        </div>
      )}

      {templateSource === 'auto' && (
        <div className="space-y-3">
          {baseTemplateId && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-[11px] text-[#B84D0D]">
              <span>
                Adapting template:{' '}
                <strong>
                  {templates.find((t) => t.id === baseTemplateId)?.name || baseTemplateId}
                </strong>
              </span>
              <button type="button" onClick={onClearBaseTemplate} className="font-semibold underline">
                Clear
              </button>
            </div>
          )}

          <div>
            <label htmlFor="auto-prompt" className="mb-1 block text-xs font-medium text-slate-700">
              Describe the email you want
            </label>
            <textarea
              id="auto-prompt"
              rows={3}
              value={autoPrompt}
              onChange={(e) => onAutoPromptChange(e.target.value)}
              placeholder="e.g. Write to HR teams about Northwind festive corporate gift hampers..."
              className={AREA_CLS}
            />
            <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={includePersonalization}
                onChange={(e) => onIncludePersonalizationChange(e.target.checked)}
                className="rounded border-slate-300"
              />
              Optional: Include personalization variables ({'{{first_name}}'} &amp; {'{{company}}'})
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700">Style Preset</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {AI_TEMPLATE_PRESETS.map((preset) => {
                const active = selectedAiPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onApplyAiPreset(preset.id)}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      active
                        ? 'border-[#B84D0D] bg-orange-50/80 ring-1 ring-[#B84D0D]/30'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">{preset.label}</div>
                    <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-500">
                      {preset.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70">
            <button
              type="button"
              aria-expanded={showAdvancedAi}
              onClick={onToggleAdvancedAi}
              className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-slate-700 hover:text-slate-900"
            >
              <span>Advanced / Customize (Format, Tone, Theme, Model &amp; Brand)</span>
              <span className="text-[11px] font-semibold text-[#B84D0D]">
                {showAdvancedAi ? 'Hide' : 'Customize'}
              </span>
            </button>

            {showAdvancedAi && (
              <div className="grid grid-cols-1 gap-2.5 border-t border-slate-200 p-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="auto-format" className="mb-1 block text-xs font-medium text-slate-700">
                    Email Format
                  </label>
                  <select
                    id="auto-format"
                    value={autoFormat}
                    onChange={(e) => onAutoFormatChange(e.target.value)}
                    className={FIELD_CLS}
                  >
                    {EMAIL_FORMATS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="visual-theme" className="mb-1 block text-xs font-medium text-slate-700">
                    Visual Theme
                  </label>
                  <select
                    id="visual-theme"
                    value={visualTheme}
                    onChange={(e) => onVisualThemeChange(e.target.value)}
                    className={FIELD_CLS}
                  >
                    {VISUAL_THEMES.map((v) => (
                      <option key={v.value} value={v.value}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="auto-tone" className="mb-1 block text-xs font-medium text-slate-700">
                    Tone
                  </label>
                  <select
                    id="auto-tone"
                    value={autoTone}
                    onChange={(e) => onAutoToneChange(e.target.value)}
                    className={FIELD_CLS}
                  >
                    {EMAIL_TONES.map((t) => (
                      <option key={t.value || 'auto'} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="auto-style" className="mb-1 block text-xs font-medium text-slate-700">
                    Writing Style
                  </label>
                  <select
                    id="auto-style"
                    value={autoWritingStyle}
                    onChange={(e) => onAutoWritingStyleChange(e.target.value)}
                    className={FIELD_CLS}
                  >
                    {WRITING_STYLES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="auto-gemini-model" className="mb-1 block text-xs font-medium text-slate-700">
                    Gemini Model
                  </label>
                  <select
                    id="auto-gemini-model"
                    value={geminiModel}
                    onChange={(e) => onGeminiModelChange(e.target.value as GeminiModelOption)}
                    className={FIELD_CLS}
                  >
                    {GEMINI_MODELS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="brand-name" className="mb-1 block text-xs font-medium text-slate-700">
                    Brand Name
                  </label>
                  <input
                    id="brand-name"
                    type="text"
                    value={brandName}
                    onChange={(e) => onBrandNameChange(e.target.value)}
                    className={FIELD_CLS}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="auto-cta-url" className="mb-1 block text-xs font-medium text-slate-700">
                    CTA Link (Optional) &amp; Accent Color
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="auto-cta-url"
                      type="url"
                      value={ctaUrl}
                      onChange={(e) => onCtaUrlChange(e.target.value)}
                      placeholder="https://northwind-demo.com/products"
                      className={FIELD_CLS}
                    />
                    <input
                      type="color"
                      aria-label="Theme accent color"
                      value={accentColor}
                      onChange={(e) => onAccentColorChange(e.target.value)}
                      className="h-8 w-9 shrink-0 cursor-pointer rounded border border-slate-300 bg-white p-0.5"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              Preview 3 distinct layouts before launching, or continue directly to Review.
            </span>
            <button
              type="button"
              disabled={generatingAi}
              onClick={onPreviewAiVariations}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-[#B84D0D] hover:bg-orange-100 disabled:opacity-50"
            >
              {generatingAi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {generatingAi ? 'Designing...' : 'Preview 3 AI Variations'}
            </button>
          </div>

          {aiVariations.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-200 bg-orange-50/70 p-3 text-xs">
              <div>
                <span className="font-semibold text-slate-900">
                  {aiVariations.length} Gemini email versions ready
                </span>
                <p className="text-[11px] text-slate-600">
                  Compare previews inside the drawer and apply or save your favorite.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenVariationsModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#B84D0D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#963D0A]"
              >
                <Eye className="h-3.5 w-3.5" />
                Open Variations ({aiVariations.length})
              </button>
            </div>
          )}
        </div>
      )}

      {templateSource === 'upload' && (
        <div className="space-y-2.5">
          <input
            type="text"
            aria-label="Email subject line"
            value={uploadedSubject}
            onChange={(e) => onUploadedSubjectChange(e.target.value)}
            placeholder="Email subject line"
            className={FIELD_CLS}
          />
          <input
            type="text"
            aria-label="Template name"
            value={uploadedName}
            onChange={(e) => onUploadedNameChange(e.target.value)}
            placeholder="Template name (optional)"
            className={FIELD_CLS}
          />
          <div className="flex min-w-0 items-center gap-2">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs text-slate-600 hover:bg-slate-100">
              <FileUp className="h-4 w-4 shrink-0 text-teal-700" />
              <span className="min-w-0 flex-1 truncate">
                {templateFile ? templateFile.name : 'Choose an .html / .htm file...'}
              </span>
              <input
                ref={htmlFileInputRef}
                type="file"
                accept=".html,.htm,text/html"
                className="sr-only"
                onChange={(e) => onTemplateFileChange(e.target.files?.[0] || null)}
              />
            </label>
            {templateFile && (
              <button
                type="button"
                aria-label="Deselect HTML template file"
                onClick={() => {
                  if (htmlFileInputRef.current) htmlFileInputRef.current.value = '';
                  onTemplateFileChange(null);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                <X className="h-3.5 w-3.5" />
                Remove
              </button>
            )}
          </div>
        </div>
      )}

      {/* Responsive Preview + Subject/Quick-Text + Opt-in Code View (mobile-friendly without feature lockout) */}
      {(previewSubject || previewHtmlBody) && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800">
              Live Preview &amp; Urgent Edits
            </span>
            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setContentViewTab('preview')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium ${
                  contentViewTab === 'preview'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Eye className="h-3 w-3" />
                Preview
              </button>
              <button
                type="button"
                onClick={() => setContentViewTab('quick')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium ${
                  contentViewTab === 'quick'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Edit3 className="h-3 w-3" />
                Subject / Quick Edit
              </button>
              <button
                type="button"
                onClick={() => setContentViewTab('code')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium ${
                  contentViewTab === 'code'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Code2 className="h-3 w-3" />
                Code View
              </button>
            </div>
          </div>

          {contentViewTab === 'preview' && (
            <div className="space-y-2">
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
                <span className="text-slate-500">Subject: </span>
                <span className="font-semibold text-slate-900">
                  {renderedSubjectPreview || '(no subject yet)'}
                </span>
              </div>
              {renderedHtmlPreview ? (
                <iframe
                  title="Step 2 Email Preview"
                  sandbox=""
                  srcDoc={renderedHtmlPreview}
                  className="h-56 w-full rounded-lg border border-slate-200 bg-white sm:h-64"
                />
              ) : (
                <p className="rounded-lg border border-dashed border-slate-300 bg-white p-4 text-center text-xs text-slate-500">
                  Select a template, write an AI prompt, or upload an HTML file to preview.
                </p>
              )}
            </div>
          )}

          {contentViewTab === 'quick' && (
            <div className="space-y-2.5">
              {templateSource === 'existing' && onSetupSubjectOverrideChange && (
                <div>
                  <label htmlFor="step2-subject-override" className="mb-1 block text-xs font-medium text-slate-700">
                    Subject Override (optional)
                  </label>
                  <input
                    id="step2-subject-override"
                    type="text"
                    value={setupSubjectOverride}
                    onChange={(e) => onSetupSubjectOverrideChange(e.target.value)}
                    placeholder={previewSubject || 'Override template subject line'}
                    className={FIELD_CLS}
                  />
                </div>
              )}
              {templateSource === 'upload' && (
                <div>
                  <label htmlFor="step2-upload-subject" className="mb-1 block text-xs font-medium text-slate-700">
                    Subject Line
                  </label>
                  <input
                    id="step2-upload-subject"
                    type="text"
                    value={uploadedSubject}
                    onChange={(e) => onUploadedSubjectChange(e.target.value)}
                    className={FIELD_CLS}
                  />
                </div>
              )}
              {templateSource === 'auto' && (
                <div>
                  <label htmlFor="step2-quick-prompt" className="mb-1 block text-xs font-medium text-slate-700">
                    Quick Prompt Adjustment
                  </label>
                  <textarea
                    id="step2-quick-prompt"
                    rows={3}
                    value={autoPrompt}
                    onChange={(e) => onAutoPromptChange(e.target.value)}
                    className={AREA_CLS}
                  />
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Use the variable chips below to set fallback values. Full HTML editing is always
                available via Code View or at the Step 3 Review gate.
              </p>
            </div>
          )}

          {contentViewTab === 'code' && (
            <div className="space-y-2">
              {templateSource === 'upload' && onUploadedFileHtmlChange ? (
                <textarea
                  rows={8}
                  aria-label="Uploaded HTML code editor"
                  value={uploadedFileHtml}
                  onChange={(e) => onUploadedFileHtmlChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') e.currentTarget.blur();
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs focus:border-teal-600 focus:outline-none"
                />
              ) : (
                <textarea
                  rows={8}
                  readOnly
                  aria-label="HTML source code preview"
                  value={previewHtmlBody}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') e.currentTarget.blur();
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-slate-100 p-3 font-mono text-xs text-slate-700 focus:outline-none"
                />
              )}
              {templateSource !== 'upload' && (
                <p className="text-[11px] text-slate-500">
                  Tip: Click <strong>Next: Review &amp; Send</strong> and run preparation to edit the
                  rendered HTML directly before dispatch.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <VariableToolbar
        title="Email Variables & Fallback Values"
        chips={setupVariableChips}
        allowInsert={false}
        onUpdateFallback={onUpdateFallback}
        onOpenFullModal={onOpenVariablesModal}
      />

      <AttachmentManager
        title="Attachments (Optional)"
        tone="soft"
        attachments={formAttachments}
        busy={attachBusy}
        onUpload={onUploadAttachments}
        onRemove={onRemoveAttachment}
      />

      <div>
        <label htmlFor="run-name" className="mb-1 block text-xs font-medium text-slate-700">
          Campaign Name (optional)
        </label>
        <input
          id="run-name"
          type="text"
          value={runName}
          onChange={(e) => onRunNameChange(e.target.value)}
          placeholder="Auto-named if left blank"
          className={FIELD_CLS}
        />
      </div>

      <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:w-auto"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Audience
        </button>

        <button
          type="button"
          disabled={!readiness.ok}
          onClick={onNext}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 sm:w-auto"
        >
          Next: Review &amp; Send
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
};
