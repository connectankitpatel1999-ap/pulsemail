import React, { useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertTriangle,
  Calendar,
  Clock,
  ExternalLink,
  Eye,
  GripVertical,
  Mail,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { RecipientList, Template } from '../../../types';
import {
  SEQUENCE_PRESETS_FALLBACK,
  computeStepTimeline,
  createDraftStepId,
  getTemplateValidationIssues,
} from '../presets';
import { DraftStep, SequenceTemplatePresetDto } from '../types';
import { ContextualDocModal, InfoTooltip } from './HelpTooltip';

export const SEQUENCE_DRAFT_STORAGE_KEY = 'pulsemail_autopilot_seq_draft_v1';

export interface SequenceDraftState {
  name: string;
  listId: string;
  steps: DraftStep[];
  savedAt: string;
}

interface SortableStepCardProps {
  step: DraftStep;
  index: number;
  projectedDate: Date;
  dayOffset: number;
  templates: Template[];
  selectedList?: RecipientList;
  canRemove: boolean;
  onUpdate: (patch: Partial<DraftStep>) => void;
  onRemove: () => void;
  onLearnThreadHeaders: () => void;
}

const SortableStepCard: React.FC<SortableStepCardProps> = ({
  step,
  index,
  projectedDate,
  dayOffset,
  templates,
  selectedList,
  canRemove,
  onUpdate,
  onRemove,
  onLearnThreadHeaders,
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: step.id,
  });

  const [showPickerThumbnails, setShowPickerThumbnails] = useState(false);
  const selectedTemplate = templates.find((t) => t.id === step.templateId);
  const validation =
    step.type === 'EMAIL' ? getTemplateValidationIssues(selectedTemplate, selectedList) : null;

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const formattedDate = projectedDate.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`rounded-xl border p-3.5 transition ${
        isDragging
          ? 'z-30 border-teal-400 bg-white shadow-xl'
          : step.type === 'EMAIL'
          ? 'border-slate-200 bg-white'
          : 'border-indigo-100 bg-indigo-50/40'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={`Drag to reorder step ${index + 1}`}
            {...attributes}
            {...listeners}
            className="cursor-grab rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 active:cursor-grabbing"
          >
            <GripVertical className="h-4 w-4" />
          </button>

          <span
            className={`inline-flex h-6 w-6 items-center justify-center rounded-lg text-xs font-bold ${
              step.type === 'EMAIL'
                ? 'bg-teal-100 text-teal-800'
                : 'bg-indigo-100 text-indigo-800'
            }`}
          >
            {step.type === 'EMAIL' ? <Mail className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
          </span>

          <div>
            <span className="text-xs font-semibold text-slate-900">
              Step {index + 1}: {step.type === 'EMAIL' ? 'Send Email' : 'Wait Delay'}
            </span>
            {step.label && (
              <span className="ml-2 text-[11px] text-slate-500">· {step.label}</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            title={`Projected send/trigger date: ${projectedDate.toLocaleString()}`}
            className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600"
          >
            <Calendar className="h-3 w-3 text-teal-600" />
            {dayOffset === 0 ? `Day 0 · ${formattedDate}` : `+${dayOffset}d · ${formattedDate}`}
          </span>

          {canRemove && (
            <button
              type="button"
              onClick={onRemove}
              aria-label={`Remove step ${index + 1}`}
              className="rounded-lg p-1 text-rose-500 hover:bg-rose-50 hover:text-rose-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {step.type === 'EMAIL' ? (
        <div className="mt-3 space-y-2.5 pl-8">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={step.templateId}
              onChange={(e) => onUpdate({ templateId: e.target.value })}
              className="min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="">Choose an email template...</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — {t.subject}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowPickerThumbnails((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              <Eye className="h-3.5 w-3.5" />
              {showPickerThumbnails ? 'Hide Thumbnails' : 'Visual Picker'}
            </button>
          </div>

          {showPickerThumbnails && (
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-2">
              {templates.length === 0 ? (
                <p className="text-xs text-slate-500">No templates created yet.</p>
              ) : (
                templates.map((tpl) => {
                  const active = tpl.id === step.templateId;
                  const snippet = (tpl.textBody || '').replace(/\s+/g, ' ').slice(0, 90);
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        onUpdate({ templateId: tpl.id });
                        setShowPickerThumbnails(false);
                      }}
                      className={`rounded-lg border p-2.5 text-left transition ${
                        active
                          ? 'border-teal-500 bg-teal-50/70 ring-1 ring-teal-500/30'
                          : 'border-slate-200 bg-white hover:border-teal-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-900">
                          {tpl.name}
                        </span>
                        {active && (
                          <span className="rounded bg-teal-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            Selected
                          </span>
                        )}
                      </div>
                      <p className="mt-1 truncate text-[11px] font-medium text-slate-700">
                        Subject: {tpl.subject}
                      </p>
                      <p className="mt-1 line-clamp-2 text-[10px] text-slate-500">
                        {snippet || 'HTML email template'}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {selectedTemplate && (
            <div className="rounded-lg border border-slate-200/70 bg-slate-50/60 px-3 py-2 text-[11px] text-slate-600">
              <div className="font-medium text-slate-800">
                Preview Subject: {selectedTemplate.subject}
              </div>
              <div className="mt-0.5 line-clamp-1 text-slate-500">
                {(selectedTemplate.textBody || '').replace(/\s+/g, ' ').slice(0, 120)}
              </div>
            </div>
          )}

          {validation?.message && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] ${
                validation.blockingPlaceholders.length > 0 || !selectedTemplate
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{validation.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={step.replyInThread}
                onChange={(e) => onUpdate({ replyInThread: e.target.checked })}
                className="rounded border-slate-300 text-teal-600"
              />
              <span>Reply in same email thread</span>
              <InfoTooltip text="Adds In-Reply-To and References headers plus 'Re:' subject so follow-ups stay grouped in the recipient's inbox." />
            </label>
            <button
              type="button"
              onClick={onLearnThreadHeaders}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
            >
              Learn about thread headers
              <ExternalLink className="h-2.5 w-2.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-3 pl-8 text-xs text-slate-700">
          <div className="flex items-center gap-2">
            <span>Wait</span>
            <input
              type="number"
              min={1}
              max={720}
              value={step.waitHours}
              onChange={(e) => onUpdate({ waitHours: Math.max(1, Number(e.target.value) || 24) })}
              className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900"
            />
            <span>
              hours ({Math.max(1, Math.round((step.waitHours || 24) / 24))} day
              {Math.round((step.waitHours || 24) / 24) === 1 ? '' : 's'})
            </span>
          </div>

          <label className="inline-flex items-center gap-1.5 text-slate-600">
            <input
              type="checkbox"
              checked={step.businessDaysOnly}
              onChange={(e) => onUpdate({ businessDaysOnly: e.target.checked })}
              className="rounded border-slate-300 text-teal-600"
            />
            <span>Business days only</span>
            <InfoTooltip text="Business days only: skips Saturday & Sunday so follow-ups always land Monday–Friday." />
          </label>
        </div>
      )}
    </div>
  );
};

interface SequenceBuilderProps {
  name: string;
  onNameChange: (name: string) => void;
  listId: string;
  onListIdChange: (listId: string) => void;
  steps: DraftStep[];
  onStepsChange: React.Dispatch<React.SetStateAction<DraftStep[]>>;
  presets: SequenceTemplatePresetDto[];
  templates: Template[];
  lists: RecipientList[];
  enableDraftRestore?: boolean;
}

export const SequenceBuilder: React.FC<SequenceBuilderProps> = ({
  name,
  onNameChange,
  listId,
  onListIdChange,
  steps,
  onStepsChange,
  presets,
  templates,
  lists,
  enableDraftRestore = true,
}) => {
  const [savedDraftPrompt, setSavedDraftPrompt] = useState<SequenceDraftState | null>(null);
  const [showThreadDoc, setShowThreadDoc] = useState(false);

  const effectivePresets = presets.length > 0 ? presets : SEQUENCE_PRESETS_FALLBACK;
  const selectedList = lists.find((l) => l.id === listId);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // Check for previously auto-saved draft on mount
  useEffect(() => {
    if (!enableDraftRestore) return;
    try {
      const raw = window.localStorage.getItem(SEQUENCE_DRAFT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as SequenceDraftState;
      if (parsed && Array.isArray(parsed.steps) && parsed.steps.length > 0 && parsed.name) {
        setSavedDraftPrompt(parsed);
      }
    } catch {
      // Ignore malformed storage
    }
  }, [enableDraftRestore]);

  // Auto-save draft changes to localStorage
  useEffect(() => {
    if (!name.trim() && steps.every((s) => !s.templateId)) return;
    const payload: SequenceDraftState = {
      name,
      listId,
      steps,
      savedAt: new Date().toISOString(),
    };
    try {
      window.localStorage.setItem(SEQUENCE_DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [name, listId, steps]);

  const timeline = useMemo(() => computeStepTimeline(steps), [steps]);

  const applyPreset = (preset: SequenceTemplatePresetDto) => {
    const emailTemplates = templates;
    let emailIdx = 0;
    const nextSteps: DraftStep[] = preset.steps.map((ps) => {
      const tpl =
        ps.type === 'EMAIL' && emailTemplates.length > 0
          ? emailTemplates[emailIdx++ % emailTemplates.length]
          : undefined;
      return {
        id: createDraftStepId(),
        type: ps.type,
        templateId: tpl?.id ?? '',
        waitHours: ps.waitHours || 48,
        businessDaysOnly: ps.businessDaysOnly ?? true,
        replyInThread: ps.replyInThread ?? true,
        label: ps.label,
      };
    });
    if (!name.trim()) {
      onNameChange(preset.name);
    }
    onStepsChange(nextSteps);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    onStepsChange((prev) => {
      const oldIndex = prev.findIndex((s) => s.id === active.id);
      const newIndex = prev.findIndex((s) => s.id === over.id);
      if (oldIndex < 0 || newIndex < 0) return prev;
      return arrayMove(prev, oldIndex, newIndex);
    });
  };

  const discardSavedDraft = () => {
    setSavedDraftPrompt(null);
    try {
      window.localStorage.removeItem(SEQUENCE_DRAFT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="space-y-4">
      {savedDraftPrompt && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/80 px-3.5 py-2.5 text-xs text-indigo-900">
          <div className="flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-indigo-600" />
            <span>
              Resume your auto-saved draft <strong>&ldquo;{savedDraftPrompt.name}&rdquo;</strong> (
              {savedDraftPrompt.steps.length} steps)?
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onNameChange(savedDraftPrompt.name);
                onListIdChange(savedDraftPrompt.listId || '');
                onStepsChange(savedDraftPrompt.steps);
                setSavedDraftPrompt(null);
              }}
              className="rounded-lg bg-indigo-600 px-2.5 py-1 font-semibold text-white hover:bg-indigo-700"
            >
              Resume Draft
            </button>
            <button
              type="button"
              onClick={discardSavedDraft}
              className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 font-medium text-indigo-700 hover:bg-indigo-100"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* One-Click Presets */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Sparkles className="h-3.5 w-3.5 text-teal-600" />
            One-Click Cadence Presets
          </span>
          <span className="text-[11px] text-slate-500">Auto-saves draft locally</span>
        </div>
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {effectivePresets.map((preset) => (
            <button
              key={preset.slug}
              type="button"
              onClick={() => applyPreset(preset)}
              className="rounded-xl border border-slate-200 bg-white p-2.5 text-left transition hover:border-teal-400 hover:bg-teal-50/40"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">{preset.name}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                  {preset.steps.filter((s) => s.type === 'EMAIL').length} emails
                </span>
              </div>
              {preset.description && (
                <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">{preset.description}</p>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Name + Audience Inline Selection */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Sequence Name
            <InfoTooltip text="A friendly label for your automated follow-up cadence." />
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="e.g., Q4 SaaS Outbound (3-touch)"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Target Audience List (Auto-Enroll on Launch)
            <InfoTooltip text="Contacts on this list will be enrolled immediately when you launch—no separate enroll step needed." />
          </label>
          <select
            value={listId}
            onChange={(e) => onListIdChange(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          >
            <option value="">Save as Draft (pick audience later)</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l._count?.contacts ?? 0} leads)
              </option>
            ))}
          </select>
        </div>
      </div>

      {selectedList && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/60 px-3.5 py-2 text-xs text-teal-900">
          <span>
            Recipient Preview: <strong>{selectedList.name}</strong> has{' '}
            <strong>{selectedList._count?.contacts ?? 0}</strong> contacts ready (suppressed
            addresses are automatically skipped on launch).
          </span>
        </div>
      )}

      {/* Visual Drag-and-Drop Timeline Flow */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-800">
              Visual Flow &amp; Projected Calendar ({steps.length} steps)
            </span>
            <InfoTooltip text="Drag steps using the handle to reorder. Wait steps automatically compute projected calendar dates." />
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onStepsChange((prev) => [
                  ...prev,
                  {
                    id: createDraftStepId(),
                    type: 'WAIT',
                    templateId: '',
                    waitHours: 72,
                    businessDaysOnly: true,
                    replyInThread: true,
                  },
                ])
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3 w-3" />
              Add Wait
            </button>
            <button
              type="button"
              onClick={() =>
                onStepsChange((prev) => [
                  ...prev,
                  {
                    id: createDraftStepId(),
                    type: 'EMAIL',
                    templateId: templates[0]?.id ?? '',
                    waitHours: 24,
                    businessDaysOnly: true,
                    replyInThread: prev.some((s) => s.type === 'EMAIL'),
                  },
                ])
              }
              className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
            >
              <Plus className="h-3 w-3" />
              Add Email
            </button>
          </div>
        </div>

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={steps.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            <div className="space-y-2">
              {steps.map((step, idx) => {
                const entry = timeline[idx];
                return (
                  <SortableStepCard
                    key={step.id}
                    step={step}
                    index={idx}
                    projectedDate={entry?.date ?? new Date()}
                    dayOffset={entry?.dayOffset ?? 0}
                    templates={templates}
                    selectedList={selectedList}
                    canRemove={steps.length > 1}
                    onUpdate={(patch) =>
                      onStepsChange((prev) =>
                        prev.map((item) => (item.id === step.id ? { ...item, ...patch } : item))
                      )
                    }
                    onRemove={() =>
                      onStepsChange((prev) => prev.filter((item) => item.id !== step.id))
                    }
                    onLearnThreadHeaders={() => setShowThreadDoc(true)}
                  />
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      </div>

      {showThreadDoc && (
        <ContextualDocModal
          title="How Email Thread Headers Work"
          content="When 'Reply in same email thread' is enabled, PulseMail sends follow-up steps with RFC 2822 Message-ID, In-Reply-To, and References headers and prefixes 'Re:' on the subject line."
          bullets={[
            'Recipients see your follow-ups grouped inside the original email conversation.',
            'Inbound replies carry the matching In-Reply-To header so PulseMail automatically stops remaining steps for that lead.',
            'Disable it on a specific step if you want to start a fresh thread with a new topic.',
          ]}
          onClose={() => setShowThreadDoc(false)}
        />
      )}
    </div>
  );
};
