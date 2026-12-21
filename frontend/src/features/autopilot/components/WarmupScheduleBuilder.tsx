import React, { useMemo, useState } from 'react';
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
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  CalendarClock,
  ExternalLink,
  Flame,
  GripVertical,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { RecipientList, Template } from '../../../types';
import { WARMUP_PRESETS_FALLBACK, estimateWarmupCompletionDays } from '../presets';
import { WarmupTemplatePresetDto } from '../types';
import { ContextualDocModal, InfoTooltip } from './HelpTooltip';

interface DayInputProps {
  day: number;
  value: number;
  canRemove: boolean;
  onChange: (val: number) => void;
  onRemove: () => void;
}

export const DayInput: React.FC<DayInputProps> = ({
  day,
  value,
  canRemove,
  onChange,
  onRemove,
}) => (
  <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs">
    <span className="font-semibold text-slate-700">Day {day}</span>
    <div className="flex items-center gap-2">
      <input
        type="number"
        min={1}
        max={50000}
        value={value}
        onChange={(e) => onChange(Math.max(1, Number(e.target.value) || 1))}
        aria-label={`Day ${day} daily email cap`}
        className="w-24 rounded-lg border border-slate-200 px-2 py-1 text-right font-semibold text-slate-900"
      />
      <span className="text-[11px] text-slate-500">emails/day</span>
      {canRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove day ${day}`}
          className="rounded-lg p-1 text-rose-500 hover:bg-rose-50 hover:text-rose-700"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  </div>
);

export const AddDayButton: React.FC<{
  dayCount: number;
  maxDays?: number;
  onAdd: () => void;
}> = ({ dayCount, maxDays = 60, onAdd }) => (
  <button
    type="button"
    disabled={dayCount >= maxDays}
    onClick={onAdd}
    className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-teal-300 bg-teal-50/50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100/60 disabled:opacity-50"
  >
    <Plus className="h-3.5 w-3.5" />
    Add Day {dayCount + 1} (max {maxDays})
  </button>
);

export const SchedulePreviewChart: React.FC<{ schedule: number[] }> = ({ schedule }) => {
  const safe = schedule.length > 0 ? schedule : [50];
  const maxVal = Math.max(1, ...safe);
  const width = 460;
  const height = 128;
  const padX = 16;
  const padY = 14;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const coords = safe.map((val, idx) => {
    const x =
      safe.length === 1 ? padX + plotW / 2 : padX + (idx / (safe.length - 1)) * plotW;
    const y = padY + plotH - (val / maxVal) * plotH;
    return { x, y, val, day: idx + 1 };
  });

  const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPoints = `${coords[0].x.toFixed(1)},${(padY + plotH).toFixed(1)} ${linePoints} ${coords[
    coords.length - 1
  ].x.toFixed(1)},${(padY + plotH).toFixed(1)}`;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-800">Warm-Up Ramp Curve</span>
        <span className="text-[11px] text-slate-500">
          Peak: <strong>{maxVal.toLocaleString()}</strong> / day
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mt-2 h-32 w-full overflow-visible"
        role="img"
        aria-label="Warm-up daily send volume ramp chart"
      >
        <defs>
          <linearGradient id="warmupRampGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0d9488" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#0d9488" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={padY + plotH}
          x2={padX + plotW}
          y2={padY + plotH}
          stroke="#e2e8f0"
          strokeWidth="1"
        />
        <polygon points={areaPoints} fill="url(#warmupRampGrad)" />
        {coords.length > 1 && (
          <polyline
            fill="none"
            stroke="#0d9488"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={linePoints}
          />
        )}
        {coords.map((c) => (
          <g key={c.day}>
            <circle cx={c.x} cy={c.y} r="3.5" fill="#ffffff" stroke="#0f766e" strokeWidth="2">
              <title>
                Day {c.day}: {c.val.toLocaleString()} emails/day
              </title>
            </circle>
          </g>
        ))}
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-slate-400">
        <span>Day 1 ({safe[0].toLocaleString()}/d)</span>
        <span>
          Day {safe.length} ({safe[safe.length - 1].toLocaleString()}/d)
        </span>
      </div>
    </div>
  );
};

const SortableSegmentChip: React.FC<{
  id: string;
  index: number;
  onRemove: () => void;
}> = ({ id, index, onRemove }) => {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-900"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Reorder segment ${id}`}
        className="cursor-grab text-teal-600 hover:text-teal-800 active:cursor-grabbing"
      >
        <GripVertical className="h-3 w-3" />
      </button>
      <span>
        #{index + 1} {id}
      </span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove segment ${id}`}
        className="rounded-full p-0.5 text-teal-700 hover:bg-teal-100"
      >
        <Trash2 className="h-3 w-3" />
      </button>
    </div>
  );
};

interface WarmupScheduleBuilderProps {
  name: string;
  onNameChange: (v: string) => void;
  listId: string;
  onListIdChange: (v: string) => void;
  templateId: string;
  onTemplateIdChange: (v: string) => void;
  schedule: number[];
  onScheduleChange: React.Dispatch<React.SetStateAction<number[]>>;
  segmentOrder: string[];
  onSegmentOrderChange: React.Dispatch<React.SetStateAction<string[]>>;
  presets: WarmupTemplatePresetDto[];
  lists: RecipientList[];
  templates: Template[];
}

export const WarmupScheduleBuilder: React.FC<WarmupScheduleBuilderProps> = ({
  name,
  onNameChange,
  listId,
  onListIdChange,
  templateId,
  onTemplateIdChange,
  schedule,
  onScheduleChange,
  segmentOrder,
  onSegmentOrderChange,
  presets,
  lists,
  templates,
}) => {
  const [newSegment, setNewSegment] = useState('');
  const [showWarmupDocs, setShowWarmupDocs] = useState(false);

  const effectivePresets = presets.length > 0 ? presets : WARMUP_PRESETS_FALLBACK;
  const selectedList = lists.find((l) => l.id === listId);
  const totalLeads = selectedList?._count?.contacts ?? 0;

  const summary = useMemo(
    () => estimateWarmupCompletionDays(schedule, totalLeads),
    [schedule, totalLeads]
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleSegmentDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    onSegmentOrderChange((prev) => {
      const oldIdx = prev.indexOf(String(active.id));
      const newIdx = prev.indexOf(String(over.id));
      if (oldIdx < 0 || newIdx < 0) return prev;
      return arrayMove(prev, oldIdx, newIdx);
    });
  };

  const addDay = () => {
    onScheduleChange((prev) => {
      if (prev.length >= 60) return prev;
      const last = prev[prev.length - 1] ?? 50;
      const next = Math.min(50000, Math.round(last * 1.5));
      return [...prev, next];
    });
  };

  const addSegment = () => {
    const clean = newSegment.trim().toLowerCase();
    if (!clean || segmentOrder.includes(clean)) return;
    onSegmentOrderChange((prev) => [...prev, clean]);
    setNewSegment('');
  };

  const weeksText =
    summary.estimatedDays >= 7
      ? `est. ${Math.max(1, Math.round((summary.estimatedDays / 7) * 10) / 10)}-week completion`
      : `est. ${summary.estimatedDays}-day completion`;

  return (
    <div className="space-y-4">
      {/* One-click Presets */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Sparkles className="h-3.5 w-3.5 text-teal-600" />
            Warm-Up Ramp Presets
          </span>
          <button
            type="button"
            onClick={() => setShowWarmupDocs(true)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
          >
            Warm-up best practices
            <ExternalLink className="h-2.5 w-2.5" />
          </button>
        </div>
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {effectivePresets.map((preset) => (
            <button
              key={preset.slug}
              type="button"
              onClick={() => {
                onScheduleChange([...preset.schedule]);
                if (!name.trim()) onNameChange(preset.name);
              }}
              className="rounded-xl border border-slate-200 bg-white p-2.5 text-left transition hover:border-teal-400 hover:bg-teal-50/40"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-slate-900">{preset.name}</span>
                <Flame className="h-3.5 w-3.5 text-amber-500" />
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                {preset.schedule[0]} → {preset.schedule[preset.schedule.length - 1]}/day ({preset.schedule.length}d)
              </p>
            </button>
          ))}
        </div>
      </div>

      {/* Plan Details */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Plan Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="e.g., New Domain Q4 Ramp"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Audience List</label>
          <select
            value={listId}
            onChange={(e) => onListIdChange(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          >
            <option value="">Choose target list...</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l._count?.contacts ?? 0} leads)
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Email Template</label>
          <select
            value={templateId}
            onChange={(e) => onTemplateIdChange(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          >
            <option value="">Choose template...</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Live Summary Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs text-teal-950">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-teal-700" />
          <span>
            Day {summary.scheduleDays} → <strong>{summary.finalDayCap.toLocaleString()} emails/day</strong> →{' '}
            <strong>{weeksText}</strong>
            {totalLeads > 0 ? ` (${totalLeads.toLocaleString()} contacts in list)` : ''}
          </span>
        </div>
        <span className="text-[11px] text-teal-800">
          {summary.scheduleDays}-day capacity: {summary.totalScheduleCapacity.toLocaleString()} sends
        </span>
      </div>

      {/* Ramp Curve + Structured Day Inputs */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-2 lg:col-span-6">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800">
              Daily Send Caps ({schedule.length} days)
              <InfoTooltip text="Each day's cap limits how many emails Autopilot slices from your list for that day." />
            </span>
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {schedule.map((val, idx) => (
              <DayInput
                key={idx}
                day={idx + 1}
                value={val}
                canRemove={schedule.length > 1}
                onChange={(nextVal) =>
                  onScheduleChange((prev) => prev.map((v, i) => (i === idx ? nextVal : v)))
                }
                onRemove={() =>
                  onScheduleChange((prev) => prev.filter((_, i) => i !== idx))
                }
              />
            ))}
          </div>
          <AddDayButton dayCount={schedule.length} maxDays={60} onAdd={addDay} />
        </div>

        <div className="space-y-3 lg:col-span-6">
          <SchedulePreviewChart schedule={schedule} />

          {/* Segment Priority Drag-and-Drop */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                Segment Send Priority (Drag to Reorder)
                <InfoTooltip text="Send to your highest-engagement segments first (e.g. vip, engaged) so early warm-up days get high open & reply signals." />
              </span>
            </div>

            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleSegmentDragEnd}
            >
              <SortableContext items={segmentOrder} strategy={horizontalListSortingStrategy}>
                <div className="flex flex-wrap gap-1.5">
                  {segmentOrder.length === 0 ? (
                    <span className="text-[11px] text-slate-400">
                      No priority tags set (contacts sent in default order).
                    </span>
                  ) : (
                    segmentOrder.map((seg, idx) => (
                      <SortableSegmentChip
                        key={seg}
                        id={seg}
                        index={idx}
                        onRemove={() =>
                          onSegmentOrderChange((prev) => prev.filter((item) => item !== seg))
                        }
                      />
                    ))
                  )}
                </div>
              </SortableContext>
            </DndContext>

            <div className="flex gap-2">
              <input
                type="text"
                value={newSegment}
                onChange={(e) => setNewSegment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addSegment();
                  }
                }}
                placeholder="Add segment tag (e.g. vip, engaged, cold)"
                className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={addSegment}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Add
              </button>
            </div>
          </div>
        </div>
      </div>

      {showWarmupDocs && (
        <ContextualDocModal
          title="Domain Warm-Up Best Practices"
          content="Mailbox providers build trust based on gradual, consistent daily volume and positive recipient engagement."
          bullets={[
            'Start small (10–50/day) and double gradually over 7–14 days.',
            'Prioritize your most engaged segments ("vip", "engaged") in Days 1–4.',
            'Always verify leads first so early warm-up sends avoid hard bounces.',
            'If bounce or complaint limits trip, PulseMail pauses your warm-up automatically.',
          ]}
          onClose={() => setShowWarmupDocs(false)}
        />
      )}
    </div>
  );
};
