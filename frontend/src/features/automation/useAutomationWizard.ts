import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AttachmentMeta } from '../../components/AttachmentManager';
import type { GeneratedDraft } from '../../components/TemplateCreatorModal';
import {
  applyVariablesToText,
} from '../../lib/templateVariables';
import { ApiError, apiRequest, getAuthToken } from '../../lib/api';
import { sanitizeEmailHtmlForEditor } from '../../lib/emailSanitizer';
import {
  AiPresetId,
  DEFAULT_GEMINI_MODEL,
  GeminiModelOption,
  resolveAiPreset,
} from '../../lib/templateOptions';
import {
  AutomationRun,
  CsvPreviewResponse,
  HealthStatus,
  RecipientList,
  Template,
  User,
} from '../../types';
import {
  AudienceTab,
  DEFAULT_VARIABLE_VALUES,
  ReportType,
  TemplateSource,
  WizardStep,
  buildAudienceSubmission,
  buildVariableChips,
  canAdvanceFromContent,
  computeEstimatedCost,
  mapAutomationErrorCode,
  mergeVariableFallbacks,
  nextWizardStep,
  prevWizardStep,
} from './automationWizardHelpers';

const ACTIVE_STATUSES = [
  'AWAITING_APPROVAL',
  'PENDING_APPROVAL',
  'DISPATCHING',
  'RUNNING',
  'FAILED',
];

export interface AudienceValidationPreview {
  total: number;
  deliverable: number;
  risky: number;
  undeliverable: number;
  duplicateCount: number;
  suppressedCount: number;
  sourceLabel: string;
}

type AutomationRunWithVariables = AutomationRun & {
  inputPayload?: {
    variableValues?: Record<string, string>;
  } | null;
  previewData?: (NonNullable<AutomationRun['previewData']> & {
    variableValues?: Record<string, string>;
  }) | null;
};

const appendUnique = (list: AttachmentMeta[], att: AttachmentMeta) =>
  list.some((a) => a.url === att.url) ? list : [...list, att];

function formatError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return mapAutomationErrorCode(err.code, err.message);
  }
  return fallback;
}

export interface UseAutomationWizardOptions {
  user?: User | null;
  health?: HealthStatus | null;
  onRefreshHealth?: () => void;
}

export function useAutomationWizard(options: UseAutomationWizardOptions = {}) {
  const { user = null, health = null, onRefreshHealth } = options;
  const isAdmin = user?.role === 'ADMIN';

  /* ----- Workspace data ----- */
  const [templates, setTemplates] = useState<Template[]>([]);
  const [lists, setLists] = useState<RecipientList[]>([]);
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<AutomationRun[]>([]);
  const [activeRun, setActiveRun] = useState<AutomationRun | null>(null);
  const [modeBusy, setModeBusy] = useState(false);

  /* ----- Stepper navigation ----- */
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [showSetupWizard, setShowSetupWizard] = useState(true);

  /* ----- Step 1: Audience ----- */
  const [audienceTab, setAudienceTab] = useState<AudienceTab>('csv');
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvEstimatedCount, setCsvEstimatedCount] = useState(0);
  const [manualEmails, setManualEmails] = useState('');
  const [existingListId, setExistingListId] = useState('');
  const [skipRiskyEmails, setSkipRiskyEmails] = useState(false);
  const [validatingAudience, setValidatingAudience] = useState(false);
  const [audienceValidation, setAudienceValidation] =
    useState<AudienceValidationPreview | null>(null);

  /* ----- Step 2: Content & Attachments ----- */
  const [runName, setRunName] = useState('');
  const [templateSource, setTemplateSource] = useState<TemplateSource>('existing');
  const [existingTemplateId, setExistingTemplateId] = useState('');
  const [autoPrompt, setAutoPrompt] = useState('');
  const [selectedAiPreset, setSelectedAiPreset] = useState<AiPresetId>('marketing');
  const [showAdvancedAi, setShowAdvancedAi] = useState(false);
  const [autoFormat, setAutoFormat] = useState<string>(resolveAiPreset('marketing').format);
  const [autoTone, setAutoTone] = useState<string>(resolveAiPreset('marketing').tone);
  const [autoWritingStyle, setAutoWritingStyle] = useState<string>(
    resolveAiPreset('marketing').writingStyle
  );
  const [visualTheme, setVisualTheme] = useState<string>(
    resolveAiPreset('marketing').visualTheme
  );
  const [geminiModel, setGeminiModel] = useState<GeminiModelOption>(DEFAULT_GEMINI_MODEL);
  const [includePersonalization, setIncludePersonalization] = useState(false);
  const [brandName, setBrandName] = useState('Northwind Global');
  const [accentColor, setAccentColor] = useState('#B84D0D');
  const [ctaUrl, setCtaUrl] = useState('https://northwind-demo.com/products');
  const [baseTemplateId, setBaseTemplateId] = useState<string>('');
  const [aiVariations, setAiVariations] = useState<GeneratedDraft[]>([]);
  const [aiFallbackReason, setAiFallbackReason] = useState<string | null>(null);
  const [selectedAiIdx, setSelectedAiIdx] = useState(0);
  const [showVariationsModal, setShowVariationsModal] = useState(false);
  const [savingVariationTemplate, setSavingVariationTemplate] = useState(false);
  const [generatingAi, setGeneratingAi] = useState(false);

  const [uploadedName, setUploadedName] = useState('');
  const [uploadedSubject, setUploadedSubject] = useState('');
  const [setupSubjectOverride, setSetupSubjectOverride] = useState('');
  const [templateFile, setTemplateFile] = useState<File | null>(null);
  const [uploadedFileHtml, setUploadedFileHtml] = useState('');

  const [testEmail, setTestEmail] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [testNotice, setTestNotice] = useState<string | null>(null);

  const [formAttachments, setFormAttachments] = useState<AttachmentMeta[]>([]);
  const [variableValues, setVariableValues] = useState<Record<string, string>>({
    ...DEFAULT_VARIABLE_VALUES,
  });
  const [showVariablesModal, setShowVariablesModal] = useState<'setup' | 'approval' | null>(null);

  /* ----- Step 3: Approval review & inline editing ----- */
  const [approvalView, setApprovalView] = useState<'preview' | 'edit'>('preview');
  const [previewTab, setPreviewTab] = useState<'html' | 'text'>('html');
  const [editCodeMode, setEditCodeMode] = useState(false);
  const [editSubject, setEditSubject] = useState('');
  const [editHtmlBody, setEditHtmlBody] = useState('');
  const [editAttachments, setEditAttachments] = useState<AttachmentMeta[]>([]);
  const [editSyncKey, setEditSyncKey] = useState(0);
  const [insertTarget, setInsertTarget] = useState<'subject' | 'body'>('body');
  const [draftDirty, setDraftDirty] = useState(false);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);

  /* ----- UI state ----- */
  const [busy, setBusy] = useState(false);
  const [attachBusy, setAttachBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [exportingReport, setExportingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showCelebration, setShowCelebration] = useState(false);

  /* ----- Refs ----- */
  const approvalCardRef = useRef<HTMLDivElement>(null);
  const visualEditorRef = useRef<HTMLDivElement>(null);
  const editSubjectRef = useRef<HTMLInputElement>(null);
  const editCodeAreaRef = useRef<HTMLTextAreaElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const prevStatusRef = useRef<{ id?: string; status?: string }>({});
  const syncedPreviewRef = useRef<{ runId?: string; preview?: AutomationRun['previewData'] }>({});
  const timersRef = useRef<number[]>([]);

  const later = useCallback((fn: () => void, ms: number) => {
    timersRef.current.push(window.setTimeout(fn, ms));
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const applyRun = useCallback((run: AutomationRun) => {
    setActiveRun(run);
    setRuns((prev) =>
      prev.some((r) => r.id === run.id) ? prev.map((r) => (r.id === run.id ? run : r)) : [run, ...prev]
    );
  }, []);

  const startCelebration = useCallback(() => {
    summaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    later(() => setShowCelebration(true), 500);
  }, [later]);

  const loadWorkspace = useCallback(async () => {
    try {
      const [tplRes, listRes, runsRes, pendingRes, aiConfigRes] = await Promise.all([
        apiRequest<{ templates: Template[] }>('/api/templates'),
        apiRequest<{ lists: RecipientList[] }>('/api/lists'),
        apiRequest<{ runs: AutomationRun[] }>('/api/automation/runs'),
        isAdmin
          ? apiRequest<{ runs: AutomationRun[] }>('/api/automation/pending-approvals').catch(() => ({
              runs: [],
            }))
          : Promise.resolve({ runs: [] as AutomationRun[] }),
        apiRequest<{ defaultModel?: GeminiModelOption }>('/api/templates/ai-config').catch(() => ({
          defaultModel: undefined,
        })),
      ]);
      setTemplates(tplRes.templates);
      setLists(listRes.lists);
      setRuns(runsRes.runs);
      setPendingApprovals(pendingRes.runs);
      if (aiConfigRes.defaultModel) {
        setGeminiModel(aiConfigRes.defaultModel);
      }

      setExistingTemplateId((prev) => prev || tplRes.templates[0]?.id || '');

      if (runsRes.runs.length > 0) {
        setActiveRun((prev) => {
          if (prev) return prev;
          const chosen =
            runsRes.runs.find((r) => ACTIVE_STATUSES.includes(r.status)) || runsRes.runs[0];
          prevStatusRef.current = { id: chosen.id, status: chosen.status };
          return chosen;
        });
      }
    } catch (err) {
      setError(formatError(err, 'Could not load your workspace. Please refresh the page.'));
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Poll live progress while background preparation or dispatch is running
  const activeId = activeRun?.id;
  const activeStatus = activeRun?.status;
  useEffect(() => {
    if (!activeId || (activeStatus !== 'RUNNING' && activeStatus !== 'DISPATCHING')) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      apiRequest<{ run: AutomationRun }>(`/api/automation/runs/${activeId}`)
        .then((res) => {
          if (!cancelled) applyRun(res.run);
        })
        .catch(() => {
          /* transient hiccup */
        });
    }, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeId, activeStatus, applyRun]);

  // React to status transitions
  useEffect(() => {
    if (!activeRun) return;
    const prev = prevStatusRef.current;

    const justCompleted =
      prev.id === activeRun.id && prev.status !== 'COMPLETED' && activeRun.status === 'COMPLETED';
    const delivery = activeRun.summaryData?.delivery;
    if (justCompleted && ((delivery?.FAILED ?? 0) === 0 || (delivery?.SENT ?? 0) > 0)) {
      startCelebration();
    }

    if (
      activeRun.status === 'AWAITING_APPROVAL' &&
      activeRun.previewData &&
      (prev.id !== activeRun.id || prev.status !== 'AWAITING_APPROVAL')
    ) {
      setDraftNotice(null);
      setApprovalView('preview');
      setEditCodeMode(false);
      setWizardStep(3);
      later(() => approvalCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
    }

    prevStatusRef.current = { id: activeRun.id, status: activeRun.status };
  }, [activeRun, later, startCelebration]);

  // Read uploaded HTML template text & parse CSV headers for variable chips
  useEffect(() => {
    if (!templateFile) {
      setUploadedFileHtml('');
      return;
    }
    let cancelled = false;
    void templateFile.text().then((txt) => {
      if (!cancelled) setUploadedFileHtml(txt);
    });
    return () => {
      cancelled = true;
    };
  }, [templateFile]);

  useEffect(() => {
    if (!csvFile) {
      setCsvHeaders([]);
      setCsvEstimatedCount(0);
      return;
    }
    let cancelled = false;
    const fd = new FormData();
    fd.append('file', csvFile);
    apiRequest<CsvPreviewResponse>('/api/lists/preview-csv', {
      method: 'POST',
      body: fd,
    })
      .then((res) => {
        if (!cancelled) {
          setCsvHeaders(
            (res.headers || []).filter((h) => h.trim().toLowerCase() !== 'email')
          );
          setCsvEstimatedCount(res.summary?.validCount ?? res.summary?.totalRows ?? 0);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCsvHeaders([]);
          setCsvEstimatedCount(0);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [csvFile]);

  // Sync approval editor state when activeRun changes
  useEffect(() => {
    if (!activeRun) {
      syncedPreviewRef.current = {};
      setDraftDirty(false);
      return;
    }

    const isRunChanged = syncedPreviewRef.current.runId !== activeRun.id;
    if (isRunChanged) {
      setDraftDirty(false);
      setDraftNotice(null);
      setApprovalView('preview');
      setEditCodeMode(false);
    }

    const runWithVars = activeRun as AutomationRunWithVariables;
    const savedVars = runWithVars.previewData?.variableValues ?? runWithVars.inputPayload?.variableValues;

    const isGateStatus =
      activeRun.status === 'AWAITING_APPROVAL' || activeRun.status === 'PENDING_APPROVAL';
    if (!isGateStatus || !activeRun.previewData) {
      if (isRunChanged || !isGateStatus) {
        if (isRunChanged && (savedVars || activeRun.previewData)) {
          setVariableValues(
            mergeVariableFallbacks(
              savedVars ?? {},
              activeRun.previewData?.rawSubject || activeRun.previewData?.renderedSubject,
              activeRun.previewData?.rawHtmlBody || activeRun.previewData?.renderedHtml,
              csvHeaders
            )
          );
        }
        syncedPreviewRef.current = { runId: activeRun.id, preview: activeRun.previewData };
        if (!isRunChanged) setDraftDirty(false);
      }
      return;
    }

    if (!isRunChanged && draftDirty) return;

    const previewChanged = syncedPreviewRef.current.preview !== activeRun.previewData;
    if (isRunChanged || previewChanged) {
      const p = activeRun.previewData;
      const rawSubj = p.rawSubject || p.renderedSubject;
      const rawHtml = p.rawHtmlBody || p.renderedHtml;
      setEditSubject(rawSubj);
      setEditHtmlBody(rawHtml);
      setEditAttachments(p.attachments || []);
      setVariableValues((prev) =>
        mergeVariableFallbacks(
          savedVars ?? (isRunChanged ? {} : prev),
          rawSubj,
          rawHtml,
          csvHeaders
        )
      );
      setEditSyncKey((k) => k + 1);
      syncedPreviewRef.current = { runId: activeRun.id, preview: activeRun.previewData };
    }
  }, [activeRun, draftDirty, csvHeaders]);

  // Fill visual contentEditable editor cleanly using DOMPurify sanitizer
  useEffect(() => {
    if (approvalView === 'edit' && !editCodeMode && visualEditorRef.current) {
      visualEditorRef.current.innerHTML = sanitizeEmailHtmlForEditor(editHtmlBody);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvalView, editCodeMode, editSyncKey]);

  /* ----- Actions ----- */

  const applyAiPreset = useCallback((presetId: AiPresetId) => {
    const preset = resolveAiPreset(presetId);
    setSelectedAiPreset(preset.id);
    setAutoFormat(preset.format);
    setAutoTone(preset.tone);
    setAutoWritingStyle(preset.writingStyle);
    setVisualTheme(preset.visualTheme);
  }, []);

  const validateAudienceNow = useCallback(async () => {
    setError(null);
    const check = buildAudienceSubmission(audienceTab, {
      csvFile,
      manualEmails,
      existingListId,
    });
    if (!check.ok) {
      setError(check.error || 'Please provide recipients to validate.');
      return;
    }

    if (audienceTab === 'list' && check.existingListId) {
      const listObj = lists.find((l) => l.id === check.existingListId);
      const count = listObj?._count.contacts ?? 0;
      if (count === 0) {
        setError(mapAutomationErrorCode('EMPTY_LIST'));
        return;
      }
      setAudienceValidation({
        total: count,
        deliverable: count,
        risky: 0,
        undeliverable: 0,
        duplicateCount: 0,
        suppressedCount: 0,
        sourceLabel: listObj?.name || 'Saved List',
      });
      return;
    }

    setValidatingAudience(true);
    try {
      const fd = new FormData();
      if (audienceTab === 'csv' && check.csvFile) fd.append('csvFile', check.csvFile);
      if (audienceTab === 'manual' && check.manualEmails) fd.append('emailsText', check.manualEmails);
      fd.append('checkDns', 'true');

      const res = await apiRequest<{
        summary: {
          total: number;
          duplicateCount: number;
          deliverable: number;
          risky: number;
          undeliverable: number;
          suppressedCount: number;
        };
      }>('/api/validate-emails', { method: 'POST', body: fd });

      setAudienceValidation({
        total: res.summary.total,
        deliverable: res.summary.deliverable,
        risky: res.summary.risky,
        undeliverable: res.summary.undeliverable,
        duplicateCount: res.summary.duplicateCount,
        suppressedCount: res.summary.suppressedCount,
        sourceLabel: audienceTab === 'csv' ? csvFile?.name || 'CSV Upload' : 'Manual Input',
      });
    } catch (err) {
      setError(formatError(err, 'Could not validate recipients'));
    } finally {
      setValidatingAudience(false);
    }
  }, [audienceTab, csvFile, manualEmails, existingListId, lists]);

  const goNextStep = useCallback(() => {
    setError(null);
    if (wizardStep === 1) {
      const check = buildAudienceSubmission(audienceTab, {
        csvFile,
        manualEmails,
        existingListId,
      });
      if (!check.ok) {
        setError(check.error || 'Please configure recipients first.');
        return;
      }
      setWizardStep(nextWizardStep(1));
      return;
    }
    if (wizardStep === 2) {
      const check = canAdvanceFromContent({
        templateSource,
        existingTemplateId,
        autoPrompt,
        baseTemplateId,
        uploadedSubject,
        templateFile,
      });
      if (!check.ok) {
        setError(check.error || 'Please configure email content first.');
        return;
      }
      setWizardStep(nextWizardStep(2));
    }
  }, [
    wizardStep,
    audienceTab,
    csvFile,
    manualEmails,
    existingListId,
    templateSource,
    existingTemplateId,
    autoPrompt,
    baseTemplateId,
    uploadedSubject,
    templateFile,
  ]);

  const goPrevStep = useCallback(() => {
    setError(null);
    setWizardStep((s) => prevWizardStep(s));
  }, []);

  const addAttachment = (target: 'form' | 'approval', att: AttachmentMeta) => {
    if (target === 'form') {
      setFormAttachments((prev) => appendUnique(prev, att));
    } else {
      setEditAttachments((prev) => appendUnique(prev, att));
      setDraftDirty(true);
    }
  };

  const removeAttachment = (target: 'form' | 'approval', index: number) => {
    if (target === 'form') {
      setFormAttachments((prev) => prev.filter((_, i) => i !== index));
    } else {
      setEditAttachments((prev) => prev.filter((_, i) => i !== index));
      setDraftDirty(true);
    }
  };

  const uploadAttachments = async (files: File[], target: 'form' | 'approval') => {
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
        addAttachment(target, res.attachment);
      }
    } catch (err) {
      setError(formatError(err, 'Could not upload attachment'));
    } finally {
      setAttachBusy(false);
    }
  };

  const exportRunReport = async (reportType: ReportType) => {
    setExportingReport(true);
    setError(null);
    try {
      const res = await apiRequest<{ attachment: { id: string; filename: string } }>(
        '/api/attachments/report',
        {
          method: 'POST',
          body: JSON.stringify({
            reportType,
            campaignId: activeRun?.campaignId || undefined,
          }),
        }
      );
      const token = getAuthToken();
      const apiBase = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
      const dlResp = await fetch(`${apiBase}/api/attachments/${res.attachment.id}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!dlResp.ok) throw new Error('Could not download generated report');
      const blob = await dlResp.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = res.attachment.filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`Exported report: ${res.attachment.filename}`);
    } catch (err) {
      setError(formatError(err, 'Could not export report'));
    } finally {
      setExportingReport(false);
    }
  };

  const handlePreviewAiVariations = async () => {
    if (!autoPrompt.trim() && !baseTemplateId) {
      setError('Please describe the email you want Gemini to design first.');
      return;
    }
    setGeneratingAi(true);
    setError(null);
    setAiFallbackReason(null);
    try {
      const recipientHints: string[] = [];
      if (audienceTab === 'csv' && csvFile) recipientHints.push(`Uploaded CSV: ${csvFile.name}`);
      if (audienceTab === 'list' && existingListId) {
        const listObj = lists.find((l) => l.id === existingListId);
        if (listObj) recipientHints.push(`List "${listObj.name}"`);
      }
      if (audienceTab === 'manual' && manualEmails.trim()) {
        recipientHints.push('Manual recipients provided');
      }

      const res = await apiRequest<{
        draft: GeneratedDraft;
        variations?: GeneratedDraft[];
        usedFallback?: boolean;
        fallbackReason?: string;
      }>('/api/templates/generate', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'prompt',
          prompt: autoPrompt,
          format: autoFormat,
          tone: autoTone || undefined,
          writingStyle: autoWritingStyle,
          visualTheme,
          geminiModel,
          brandName,
          accentColor,
          ctaUrl: ctaUrl.trim() || undefined,
          includePersonalization,
          recipientContext: recipientHints.join(' · ') || undefined,
          baseTemplateId: baseTemplateId || undefined,
          variationsCount: 3,
          attachments: formAttachments,
          save: false,
        }),
      });
      const list = res.variations && res.variations.length > 0 ? res.variations : [res.draft];
      setAiVariations(list);
      setAiFallbackReason(
        res.usedFallback
          ? res.fallbackReason || 'Gemini AI was unavailable; showing offline smart drafts.'
          : null
      );
      setSelectedAiIdx(0);
      setShowVariationsModal(true);
    } catch (err) {
      setError(formatError(err, 'Could not generate Gemini variations'));
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleUpdateVariation = (idx: number, patch: Partial<GeneratedDraft>) => {
    setAiVariations((prev) => prev.map((v, i) => (i === idx ? { ...v, ...patch } : v)));
  };

  const saveVariationTemplate = async (draft: GeneratedDraft): Promise<Template> => {
    const res = await apiRequest<{ template: Template }>('/api/templates', {
      method: 'POST',
      body: JSON.stringify({
        name: draft.name,
        subject: draft.subject,
        preheader: draft.preheader || null,
        attachments: formAttachments,
        htmlBody: draft.htmlBody,
        textBody: draft.textBody,
      }),
    });
    setTemplates((prev) => [res.template, ...prev]);
    return res.template;
  };

  const handleSaveVariationAsTemplate = async (draft: GeneratedDraft) => {
    setSavingVariationTemplate(true);
    setError(null);
    try {
      const saved = await saveVariationTemplate(draft);
      setNotice(`Saved "${saved.name}" to your Templates library.`);
    } catch (err) {
      setError(formatError(err, 'Could not save template'));
    } finally {
      setSavingVariationTemplate(false);
    }
  };

  const handleUseAiVariation = async (draft: GeneratedDraft) => {
    setGeneratingAi(true);
    setError(null);
    try {
      const saved = await saveVariationTemplate(draft);
      setExistingTemplateId(saved.id);
      setTemplateSource('existing');
      setNotice(`Selected "${saved.name}" (${draft.label || 'Gemini variation'}) — ready to Review & Launch.`);
      setBaseTemplateId('');
      setShowVariationsModal(false);
    } catch (err) {
      setError(formatError(err, 'Could not save selected variation'));
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleRunAll = async () => {
    const audienceCheck = buildAudienceSubmission(audienceTab, {
      csvFile,
      manualEmails,
      existingListId,
    });
    if (!audienceCheck.ok) {
      setError(audienceCheck.error || 'Please configure recipients.');
      setWizardStep(1);
      return;
    }

    const contentCheck = canAdvanceFromContent({
      templateSource,
      existingTemplateId,
      autoPrompt,
      baseTemplateId,
      uploadedSubject,
      templateFile,
    });
    if (!contentCheck.ok) {
      setError(contentCheck.error || 'Please configure email content.');
      setWizardStep(2);
      return;
    }

    setError(null);
    setBusy(true);
    try {
      const fd = new FormData();
      if (runName.trim()) fd.append('runName', runName.trim());
      if (audienceCheck.csvFile) fd.append('csvFile', audienceCheck.csvFile);
      if (audienceCheck.manualEmails) fd.append('manualEmails', audienceCheck.manualEmails);
      if (audienceCheck.existingListId) fd.append('existingListId', audienceCheck.existingListId);
      fd.append('skipRiskyEmails', String(skipRiskyEmails));
      fd.append('templateSource', templateSource);

      if (templateSource === 'existing') {
        fd.append('existingTemplateId', existingTemplateId);
        if (setupSubjectOverride.trim()) {
          fd.append('subjectOverride', setupSubjectOverride.trim());
        }
      } else if (templateSource === 'auto') {
        fd.append('autoPrompt', autoPrompt);
        fd.append('autoFormat', autoFormat);
        if (autoTone) fd.append('autoTone', autoTone);
        if (autoWritingStyle) fd.append('autoWritingStyle', autoWritingStyle);
        if (visualTheme) fd.append('visualTheme', visualTheme);
        fd.append('brandName', brandName);
        fd.append('accentColor', accentColor);
        fd.append('includePersonalization', String(includePersonalization));
        if (ctaUrl.trim()) fd.append('ctaUrl', ctaUrl.trim());
      } else {
        if (uploadedName.trim()) fd.append('uploadedName', uploadedName.trim());
        fd.append('uploadedSubject', uploadedSubject);
        if (templateFile) fd.append('templateFile', templateFile);
      }

      if (formAttachments.length > 0) {
        fd.append('attachmentsJson', JSON.stringify(formAttachments));
      }
      if (Object.keys(variableValues).length > 0) {
        fd.append('variableValuesJson', JSON.stringify(variableValues));
      }

      const res = await apiRequest<{ run: AutomationRun }>('/api/automation/runs', {
        method: 'POST',
        body: fd,
      });
      applyRun(res.run);
      setShowSetupWizard(false);
    } catch (err) {
      setError(formatError(err, 'Could not start automation'));
    } finally {
      setBusy(false);
    }
  };

  const patchDraft = async (): Promise<AutomationRun | null> => {
    if (!activeRun) return null;
    const res = await apiRequest<{ run: AutomationRun }>(`/api/automation/runs/${activeRun.id}/draft`, {
      method: 'PATCH',
      body: JSON.stringify({
        subject: editSubject,
        htmlBody: editHtmlBody,
        attachments: editAttachments,
        variableValues,
      }),
    });
    setDraftDirty(false);
    return res.run;
  };

  const handleSaveDraft = async () => {
    setActionBusy(true);
    setError(null);
    setDraftNotice(null);
    try {
      const run = await patchDraft();
      if (run) {
        applyRun(run);
        setDraftNotice('Draft & attachments saved. Preview updated.');
      }
    } catch (err) {
      setError(formatError(err, 'Could not save template changes'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!activeRun) return;
    setActionBusy(true);
    setError(null);
    try {
      let runId = activeRun.id;
      if (draftDirty) {
        const saved = await patchDraft();
        if (saved) {
          runId = saved.id;
          applyRun(saved);
        }
      }
      const res = await apiRequest<{ run: AutomationRun }>(`/api/automation/runs/${runId}/approve`, {
        method: 'POST',
      });
      applyRun(res.run);
      setPendingApprovals((prev) => prev.filter((r) => r.id !== res.run.id));
      setNotice('Campaign approved and queued for delivery.');
    } catch (err) {
      setError(formatError(err, 'Approval failed'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleRequestApproval = async (note?: string) => {
    if (!activeRun || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ run: AutomationRun }>(
        `/api/automation/runs/${activeRun.id}/request-approval`,
        {
          method: 'POST',
          body: JSON.stringify({ note: note?.trim() || undefined }),
        }
      );
      applyRun(res.run);
      setNotice('Approval requested! A Workspace Admin can now review and dispatch this run.');
    } catch (err) {
      setError(formatError(err, 'Could not request approval'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleRejectRun = async (runId: string, reason: string) => {
    if (!isAdmin || actionBusy) return;
    const trimmed = reason.trim();
    if (trimmed.length < 2) {
      setError('Please enter a brief note explaining why this run is being returned.');
      return;
    }
    setActionBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ run: AutomationRun }>(
        `/api/automation/runs/${runId}/reject`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: trimmed }),
        }
      );
      applyRun(res.run);
      setPendingApprovals((prev) => prev.filter((r) => r.id !== res.run.id));
      setNotice('Run returned with feedback note.');
    } catch (err) {
      setError(formatError(err, 'Could not reject run'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleEmailMode = async (nextMode: 'sandbox' | 'production') => {
    if (!isAdmin || modeBusy) return;
    setModeBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ policy?: { emailMode?: 'sandbox' | 'production' } }>(
        '/api/delivery-policy/mode',
        {
          method: 'PUT',
          body: JSON.stringify({ emailMode: nextMode }),
        }
      );
      const confirmedMode = res?.policy?.emailMode ?? nextMode;
      window.dispatchEvent(
        new CustomEvent('pulsemail:email-mode-changed', {
          detail: { emailMode: confirmedMode, source: 'automation-review' },
        })
      );
      onRefreshHealth?.();
      setNotice(
        confirmedMode === 'sandbox'
          ? 'Switched to Sandbox Mode — all sends will be isolated.'
          : 'Switched to Live Production Mode — sends will go to real recipients.'
      );
    } catch (err) {
      setError(formatError(err, 'Failed to switch Sandbox / Live mode'));
    } finally {
      setModeBusy(false);
    }
  };

  const handleRetry = async () => {
    if (!activeRun) return;
    setActionBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ run: AutomationRun }>(`/api/automation/runs/${activeRun.id}/retry`, {
        method: 'POST',
      });
      applyRun(res.run);
    } catch (err) {
      setError(formatError(err, 'Retry failed'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!activeRun || actionBusy) return;
    if (!window.confirm('Cancel this automation run?')) return;
    setActionBusy(true);
    setCancelling(true);
    setError(null);
    try {
      const res = await apiRequest<{ run: AutomationRun }>(`/api/automation/runs/${activeRun.id}/cancel`, {
        method: 'POST',
      });
      prevStatusRef.current = { id: res.run.id, status: res.run.status };
      applyRun(res.run);
    } catch (err) {
      setError(formatError(err, 'Could not cancel automation run'));
    } finally {
      setCancelling(false);
      setActionBusy(false);
    }
  };

  const openEditor = () => {
    setApprovalView('edit');
    setEditSyncKey((k) => k + 1);
    approvalCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const markDirty = () => setDraftDirty(true);

  const captureEditorSelection = () => {
    const el = visualEditorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  };

  const insertTokenIntoDraft = (token: string) => {
    const shouldFocus = showVariablesModal === null;
    if (insertTarget === 'subject') {
      const input = editSubjectRef.current;
      const start = input?.selectionStart ?? editSubject.length;
      const end = input?.selectionEnd ?? editSubject.length;
      const next = editSubject.slice(0, start) + token + editSubject.slice(end);
      setEditSubject(next);
      markDirty();
      if (shouldFocus && input) {
        window.requestAnimationFrame(() => {
          input.focus();
          const pos = start + token.length;
          input.setSelectionRange(pos, pos);
        });
      }
      return;
    }

    if (editCodeMode) {
      const textarea = editCodeAreaRef.current;
      const start = textarea?.selectionStart ?? editHtmlBody.length;
      const end = textarea?.selectionEnd ?? editHtmlBody.length;
      const next = editHtmlBody.slice(0, start) + token + editHtmlBody.slice(end);
      setEditHtmlBody(next);
      markDirty();
      if (shouldFocus && textarea) {
        window.requestAnimationFrame(() => {
          textarea.focus();
          const pos = start + token.length;
          textarea.setSelectionRange(pos, pos);
        });
      }
      return;
    }

    const el = visualEditorRef.current;
    if (el) {
      const saved =
        savedRangeRef.current && el.contains(savedRangeRef.current.commonAncestorContainer)
          ? savedRangeRef.current
          : null;
      if (saved) {
        saved.deleteContents();
        const textNode = document.createTextNode(token);
        saved.insertNode(textNode);
        saved.setStartAfter(textNode);
        saved.collapse(true);
        savedRangeRef.current = saved.cloneRange();
        if (shouldFocus) {
          el.focus();
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(saved);
          }
        }
      } else {
        const prefix = el.textContent?.trim() ? ' ' : '';
        el.appendChild(document.createTextNode(`${prefix}${token}`));
        if (shouldFocus) el.focus();
      }
      setEditHtmlBody(el.innerHTML);
      markDirty();
    } else {
      setEditHtmlBody((prev) => `${prev}${prev ? ' ' : ''}${token}`);
      setEditSyncKey((k) => k + 1);
      markDirty();
    }
  };

  const updateInlineFallback = (key: string, nextFallback: string, scope: 'setup' | 'approval') => {
    const nextMap = { ...variableValues, [key]: nextFallback };
    setVariableValues(nextMap);
    if (scope === 'approval') {
      setEditSubject((prev) => applyVariablesToText(prev, nextMap));
      setEditHtmlBody((prev) => applyVariablesToText(prev, nextMap));
      setEditSyncKey((k) => k + 1);
      markDirty();
      setDraftNotice(`Updated fallback for {{${key}}} — save draft or approve to apply.`);
    } else if (templateSource === 'upload') {
      setUploadedSubject((prev) => applyVariablesToText(prev, nextMap));
      setUploadedFileHtml((prev) => applyVariablesToText(prev, nextMap));
    }
  };

  const selectedExistingTemplate = templates.find((t) => t.id === existingTemplateId);
  const selectedBaseTemplate = templates.find((t) => t.id === baseTemplateId);
  useEffect(() => {
    setTestEmail((prev) => {
      if (prev.trim()) return prev;
      return health?.deliveryConfig.sandboxRedirectEmail || user?.email || '';
    });
  }, [health?.deliveryConfig.sandboxRedirectEmail, user?.email]);

  const handleSendTest = async (explicitRecipient?: string) => {
    if (sendingTest) return;
    const recipient = (explicitRecipient ?? testEmail).trim() || user?.email || '';
    setSendingTest(true);
    setError(null);
    setTestNotice(null);
    try {
      const inApprovalGate =
        Boolean(activeRun?.previewData) &&
        (activeRun?.status === 'AWAITING_APPROVAL' || activeRun?.status === 'PENDING_APPROVAL') &&
        !showSetupWizard;

      const payload = inApprovalGate && activeRun
        ? {
            runId: activeRun.id,
            subject: editSubject || undefined,
            htmlBody: editHtmlBody || undefined,
            attachments: editAttachments,
            variableValues,
            recipientEmail: recipient || undefined,
          }
        : {
            templateId: templateSource === 'existing' ? existingTemplateId || undefined : undefined,
            subject: setupTemplateSubject || undefined,
            htmlBody: setupTemplateHtmlBody || undefined,
            attachments: formAttachments,
            variableValues,
            recipientEmail: recipient || undefined,
          };

      const res = await apiRequest<{
        ok: boolean;
        targetEmail: string;
        deliveredTo: string;
        sandboxRerouted: boolean;
        emailMode: 'sandbox' | 'production';
        provider: string;
      }>('/api/automation/send-test', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setTestNotice(
        res.sandboxRerouted
          ? `Test email routed via Sandbox to ${res.deliveredTo} (for ${res.targetEmail}).`
          : `Test email sent to ${res.deliveredTo} via ${res.provider.toUpperCase()}.`
      );
    } catch (err) {
      setError(formatError(err, 'Could not send test email'));
    } finally {
      setSendingTest(false);
    }
  };

  const applyQuickStartPreset = (preset: 'ai_outreach' | 'csv_import' | 'saved_combo') => {
    setError(null);
    setShowSetupWizard(true);
    if (preset === 'ai_outreach') {
      setAudienceTab('manual');
      setTemplateSource('auto');
      applyAiPreset('marketing');
      if (!autoPrompt.trim()) {
        setAutoPrompt('Introduce our new product capabilities and invite recipients for a quick 15-minute walkthrough.');
      }
      setWizardStep(1);
    } else if (preset === 'csv_import') {
      setAudienceTab('csv');
      setWizardStep(1);
    } else {
      setAudienceTab('list');
      setTemplateSource('existing');
      if (!existingListId && lists[0]) setExistingListId(lists[0].id);
      if (!existingTemplateId && templates[0]) setExistingTemplateId(templates[0].id);
      setWizardStep(1);
    }
  };

  const activeAiDraft = aiVariations[selectedAiIdx];

  const setupTemplateSubject =
    templateSource === 'existing'
      ? setupSubjectOverride.trim() || selectedExistingTemplate?.subject || ''
      : templateSource === 'upload'
      ? uploadedSubject
      : activeAiDraft?.subject ||
        selectedBaseTemplate?.subject ||
        autoPrompt.trim() ||
        'Hello {{first_name}}';

  const setupTemplateHtmlBody =
    templateSource === 'existing'
      ? selectedExistingTemplate?.htmlBody || ''
      : templateSource === 'upload'
      ? uploadedFileHtml
      : activeAiDraft?.htmlBody ||
        selectedBaseTemplate?.htmlBody ||
        '<p>Hi {{first_name}},</p><p>We would love to connect with your team at {{company}}.</p>';

  const setupVariableChips = useMemo(
    () =>
      buildVariableChips(
        variableValues,
        setupTemplateSubject,
        setupTemplateHtmlBody,
        csvHeaders
      ),
    [variableValues, setupTemplateSubject, setupTemplateHtmlBody, csvHeaders]
  );

  const approvalVariableChips = useMemo(
    () => buildVariableChips(variableValues, editSubject, editHtmlBody, csvHeaders),
    [variableValues, editSubject, editHtmlBody, csvHeaders]
  );

  const estimatedRecipientCount = useMemo(() => {
    if (audienceTab === 'csv') {
      return audienceValidation ? audienceValidation.deliverable : csvEstimatedCount;
    }
    if (audienceTab === 'manual') {
      if (audienceValidation) return audienceValidation.deliverable;
      return manualEmails
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean).length;
    }
    const list = lists.find((l) => l.id === existingListId);
    return list?._count.contacts ?? 0;
  }, [audienceTab, audienceValidation, csvEstimatedCount, manualEmails, lists, existingListId]);

  const currentEmailMode: 'sandbox' | 'production' =
    health?.deliveryConfig.emailMode ?? activeRun?.previewData?.emailMode ?? 'sandbox';

  const currentCostPerEmail = health?.deliveryConfig.costPerEmail ?? 0;
  const currentCurrency =
    health?.deliveryConfig.currency ?? activeRun?.previewData?.currency ?? 'INR';

  const liveCostEstimate = useMemo(
    () =>
      computeEstimatedCost({
        recipientCount: estimatedRecipientCount,
        costPerEmail: currentCostPerEmail,
        currency: currentCurrency,
        emailMode: currentEmailMode,
      }),
    [estimatedRecipientCount, currentCostPerEmail, currentCurrency, currentEmailMode]
  );

  return {
    isAdmin,
    user,
    health,
    pendingApprovals,
    modeBusy,
    currentEmailMode,
    currentCostPerEmail,
    currentCurrency,
    estimatedRecipientCount,
    liveCostEstimate,
    templates,
    lists,
    runs,
    activeRun,
    setActiveRun,
    prevStatusRef,
    wizardStep,
    setWizardStep,
    showSetupWizard,
    setShowSetupWizard,
    goNextStep,
    goPrevStep,
    audienceTab,
    setAudienceTab,
    csvFile,
    setCsvFile,
    csvHeaders,
    manualEmails,
    setManualEmails,
    existingListId,
    setExistingListId,
    skipRiskyEmails,
    setSkipRiskyEmails,
    validatingAudience,
    audienceValidation,
    setAudienceValidation,
    validateAudienceNow,
    runName,
    setRunName,
    templateSource,
    setTemplateSource,
    existingTemplateId,
    setExistingTemplateId,
    autoPrompt,
    setAutoPrompt,
    selectedAiPreset,
    applyAiPreset,
    showAdvancedAi,
    setShowAdvancedAi,
    autoFormat,
    setAutoFormat,
    autoTone,
    setAutoTone,
    autoWritingStyle,
    setAutoWritingStyle,
    visualTheme,
    setVisualTheme,
    geminiModel,
    setGeminiModel,
    includePersonalization,
    setIncludePersonalization,
    brandName,
    setBrandName,
    accentColor,
    setAccentColor,
    ctaUrl,
    setCtaUrl,
    baseTemplateId,
    setBaseTemplateId,
    aiVariations,
    setAiVariations,
    aiFallbackReason,
    selectedAiIdx,
    setSelectedAiIdx,
    showVariationsModal,
    setShowVariationsModal,
    savingVariationTemplate,
    generatingAi,
    uploadedName,
    setUploadedName,
    uploadedSubject,
    setUploadedSubject,
    setupSubjectOverride,
    setSetupSubjectOverride,
    templateFile,
    setTemplateFile,
    uploadedFileHtml,
    setUploadedFileHtml,
    testEmail,
    setTestEmail,
    sendingTest,
    testNotice,
    setTestNotice,
    handleSendTest,
    applyQuickStartPreset,
    formAttachments,
    variableValues,
    setVariableValues,
    showVariablesModal,
    setShowVariablesModal,
    approvalView,
    setApprovalView,
    previewTab,
    setPreviewTab,
    editCodeMode,
    setEditCodeMode,
    editSubject,
    setEditSubject,
    editHtmlBody,
    setEditHtmlBody,
    editAttachments,
    editSyncKey,
    setEditSyncKey,
    insertTarget,
    setInsertTarget,
    draftDirty,
    draftNotice,
    setDraftNotice,
    busy,
    attachBusy,
    actionBusy,
    cancelling,
    exportingReport,
    error,
    setError,
    notice,
    setNotice,
    showCelebration,
    setShowCelebration,
    approvalCardRef,
    visualEditorRef,
    editSubjectRef,
    editCodeAreaRef,
    summaryRef,
    startCelebration,
    uploadAttachments,
    removeAttachment,
    exportRunReport,
    handlePreviewAiVariations,
    handleUpdateVariation,
    handleSaveVariationAsTemplate,
    handleUseAiVariation,
    handleRunAll,
    handleSaveDraft,
    handleApprove,
    handleRequestApproval,
    handleRejectRun,
    handleToggleEmailMode,
    handleRetry,
    handleCancel,
    openEditor,
    markDirty,
    captureEditorSelection,
    insertTokenIntoDraft,
    updateInlineFallback,
    setupTemplateSubject,
    setupTemplateHtmlBody,
    setupVariableChips,
    approvalVariableChips,
  };
}
