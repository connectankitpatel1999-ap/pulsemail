import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../lib/useFocusTrap';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Code2,
  Edit3,
  Eye,
  Loader2,
  Monitor,
  RefreshCw,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import type { GeneratedDraft } from './TemplateCreatorModal';

interface AutomationVariationsViewProps {
  variations: GeneratedDraft[];
  selectedIdx: number;
  onSelectIdx: (idx: number) => void;
  onUpdateVariation?: (idx: number, patch: Partial<GeneratedDraft>) => void;
  onUseVariation: (draft: GeneratedDraft) => void;
  onSaveAsTemplate?: (draft: GeneratedDraft) => Promise<void> | void;
  onBack: () => void;
  onRegenerate: () => void;
  busy?: boolean;
  savingTemplate?: boolean;
  promptSummary?: string;
  fallbackReason?: string | null;
}

export const AutomationVariationsView: React.FC<AutomationVariationsViewProps> = ({
  variations,
  selectedIdx,
  onSelectIdx,
  onUpdateVariation,
  onUseVariation,
  onSaveAsTemplate,
  onBack,
  onRegenerate,
  busy = false,
  savingTemplate = false,
  promptSummary,
  fallbackReason,
}) => {
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [viewTab, setViewTab] = useState<'html' | 'text' | 'edit'>('html');
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const active = variations[selectedIdx] || variations[0];

  useFocusTrap(drawerRef, {
    active: true,
    onEscape: onBack,
    initialFocusRef: closeBtnRef,
    trapTab: true,
  });

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const drawerContent = (
    <div
      ref={drawerRef}
      role="dialog"
      aria-modal="true"
      aria-label="Choose Gemini AI email variation"
      tabIndex={-1}
      className="fixed inset-0 z-[100] flex justify-end bg-slate-950/50 backdrop-blur-sm outline-none"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onBack();
      }}
    >
      <div className="flex h-full w-full max-w-6xl flex-col overflow-y-auto bg-slate-50 px-4 py-5 shadow-2xl sm:px-7 sm:py-6">
        <div className="mx-auto w-full max-w-6xl space-y-5">
          {/* Modal/Drawer Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onBack}
                aria-label="Close variations drawer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
                Close
              </button>
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900 sm:text-lg">
                  <Sparkles className="h-4 w-4 shrink-0 text-[#B84D0D]" />
                  Compare &amp; Pick Email Variation ({variations.length})
                </h2>
                {promptSummary && (
                  <p className="max-w-2xl truncate text-xs text-slate-500" title={promptSummary}>
                    Prompt: {promptSummary}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onRegenerate}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {busy ? 'Generating...' : 'Remix 3 Fresh Angles'}
              </button>

              {active && onSaveAsTemplate && (
                <button
                  type="button"
                  disabled={busy || savingTemplate}
                  onClick={() => void onSaveAsTemplate(active)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-50"
                >
                  {savingTemplate ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BookmarkPlus className="h-3.5 w-3.5" />
                  )}
                  Save as Template
                </button>
              )}

              {active && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onUseVariation(active)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#B84D0D] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#963D0A] disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  {busy ? 'Applying...' : 'Use This'}
                </button>
              )}
            </div>
          </div>

          {(fallbackReason || active?.generatorMode === 'smart-semantic') && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <div className="font-semibold">Offline Smart Draft Fallback Active</div>
                <p className="mt-0.5 text-amber-900">
                  {fallbackReason ||
                    'Gemini AI was unavailable for this request, so PulseMail generated offline smart drafts instead. Configure a valid Gemini API key in Admin Settings to enable live Gemini AI.'}
                </p>
              </div>
            </div>
          )}

          {!active ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
              <p className="text-sm text-slate-600">No generated email variations loaded yet.</p>
              <button
                type="button"
                onClick={onBack}
                className="mt-3 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Return to Automation Bot
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Top 3-column Variation Comparison Selector */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {variations.map((v, idx) => {
                  const isSelected = idx === selectedIdx;
                  return (
                    <div
                      key={`${v.subject}-${idx}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectIdx(idx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectIdx(idx);
                        }
                      }}
                      className={`flex cursor-pointer flex-col justify-between rounded-2xl border p-3.5 text-left transition ${
                        isSelected
                          ? 'border-[#B84D0D] bg-orange-50/75 shadow-sm ring-1 ring-[#B84D0D]/30'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              isSelected
                                ? 'bg-[#B84D0D] text-white'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            Version {idx + 1} · {v.label || `Option ${idx + 1}`}
                          </span>
                          {v.format && (
                            <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                              {v.format.replace(/_/g, ' ')}
                            </span>
                          )}
                        </div>

                        <div className="mt-2 text-sm font-semibold leading-snug text-slate-900">
                          {v.subject}
                        </div>

                        {v.preheader && (
                          <div className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500">
                            {v.preheader}
                          </div>
                        )}

                        {v.angle && (
                          <div className="mt-2 rounded-lg border border-slate-200/70 bg-white/80 px-2.5 py-1 text-[11px] text-slate-600">
                            <strong className="text-slate-800">Approach:</strong> {v.angle}
                          </div>
                        )}
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap gap-1.5">
                          {v.tone && (
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                              {v.tone}
                            </span>
                          )}
                          {v.generatorMode && (
                            <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-800">
                              {v.generatorMode === 'gemini-ai' ? 'Gemini AI' : 'Smart Draft'}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectIdx(idx);
                            onUseVariation(v);
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                            isSelected
                              ? 'bg-[#B84D0D] text-white hover:bg-[#963D0A]'
                              : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          <Check className="h-3 w-3" />
                          Use This
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Preview / Edit Canvas */}
              <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-5 py-3.5">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Version {selectedIdx + 1}: {active.label || `Option ${selectedIdx + 1}`}
                    </div>
                    <div className="text-sm font-semibold text-slate-900">{active.subject}</div>
                    {active.preheader && (
                      <div className="text-xs text-slate-500">Preview text: {active.preheader}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setViewTab('html')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                          viewTab === 'html'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5" /> Visual Email
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewTab('text')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                          viewTab === 'text'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Code2 className="h-3.5 w-3.5" /> Plain Text
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewTab('edit')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                          viewTab === 'edit'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Edit3 className="h-3.5 w-3.5" /> Edit
                      </button>
                    </div>

                    {viewTab === 'html' && (
                      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setDevice('desktop')}
                          aria-label="Desktop preview width"
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                            device === 'desktop'
                              ? 'bg-teal-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Monitor className="h-3.5 w-3.5" /> Desktop
                        </button>
                        <button
                          type="button"
                          onClick={() => setDevice('mobile')}
                          aria-label="Mobile preview width"
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                            device === 'mobile'
                              ? 'bg-teal-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Smartphone className="h-3.5 w-3.5" /> Mobile
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {viewTab === 'html' ? (
                  <div className="flex-1 overflow-auto bg-slate-100/80 p-4 sm:p-6">
                    <iframe
                      title={`Full email preview - ${active.label || 'Variation'}`}
                      sandbox=""
                      srcDoc={active.htmlBody}
                      className={`mx-auto block min-h-[560px] w-full rounded-xl border border-slate-200 bg-white shadow-md transition-all ${
                        device === 'mobile' ? 'max-w-[390px]' : 'max-w-[760px]'
                      }`}
                    />
                  </div>
                ) : viewTab === 'text' ? (
                  <div className="min-h-[480px] flex-1 overflow-auto bg-slate-50 p-6">
                    <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-800">
                      {active.textBody}
                    </pre>
                  </div>
                ) : (
                  <div className="space-y-3 p-5">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Subject Line
                      </label>
                      <input
                        type="text"
                        value={active.subject}
                        onChange={(e) =>
                          onUpdateVariation?.(selectedIdx, { subject: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        HTML Body
                      </label>
                      <textarea
                        rows={16}
                        value={active.htmlBody}
                        onChange={(e) =>
                          onUpdateVariation?.(selectedIdx, { htmlBody: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? drawerContent : createPortal(drawerContent, document.body);
};
