import React, { useRef, useState } from 'react';
import { Braces, Check, Edit2, Plus, X } from 'lucide-react';
import { buildVariableToken } from '../../../lib/templateVariables';
import { useFocusTrap } from '../../../lib/useFocusTrap';
import { VariableChip } from '../automationWizardHelpers';

interface VariableToolbarProps {
  title?: string;
  chips: VariableChip[];
  allowInsert?: boolean;
  insertTarget?: 'subject' | 'body';
  onInsertTargetChange?: (target: 'subject' | 'body') => void;
  onInsert?: (token: string) => void;
  onUpdateFallback: (key: string, nextFallback: string) => void;
  onOpenFullModal: () => void;
}

/**
 * Inline variable toolbar rendered directly above the editor/content area.
 * Supports 1-click insertion and an inline popover per chip for fallback editing & preview.
 */
export const VariableToolbar: React.FC<VariableToolbarProps> = ({
  title = 'Email Variables & Quick Insert',
  chips,
  allowInsert = false,
  insertTarget = 'body',
  onInsertTargetChange,
  onInsert,
  onUpdateFallback,
  onOpenFullModal,
}) => {
  const [editingChip, setEditingChip] = useState<VariableChip | null>(null);
  const [draftFallback, setDraftFallback] = useState('');
  const popoverRef = useRef<HTMLFormElement>(null);
  const popoverInputRef = useRef<HTMLInputElement>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  useFocusTrap(popoverRef, {
    active: Boolean(editingChip),
    initialFocusRef: popoverInputRef,
    returnFocusToRef: lastTriggerRef,
    trapTab: true,
    onEscape: () => setEditingChip(null),
  });

  const openPopover = (chip: VariableChip, trigger?: HTMLButtonElement | null) => {
    if (trigger) lastTriggerRef.current = trigger;
    setEditingChip(chip);
    setDraftFallback(chip.fallback);
  };

  const savePopover = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingChip) return;
    onUpdateFallback(editingChip.key, draftFallback.trim());
    setEditingChip(null);
  };

  return (
    <div className="relative space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
          <Braces className="h-3.5 w-3.5 text-teal-700" />
          {title}
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {allowInsert && onInsertTargetChange && (
            <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white p-0.5 text-[10px] font-medium">
              <span className="px-1.5 text-slate-400">Insert into:</span>
              <button
                type="button"
                onClick={() => onInsertTargetChange('subject')}
                className={`rounded px-1.5 py-0.5 ${
                  insertTarget === 'subject'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Subject
              </button>
              <button
                type="button"
                onClick={() => onInsertTargetChange('body')}
                className={`rounded px-1.5 py-0.5 ${
                  insertTarget === 'body'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                HTML Editor
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onOpenFullModal}
            className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-50"
          >
            <Braces className="h-3.5 w-3.5" />
            Manage Variables &amp; Values
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {chips.map((chip) => {
          const token = buildVariableToken(chip.key, chip.fallback);
          const isEditing = editingChip?.key === chip.key;
          return (
            <div
              key={chip.key}
              className={`inline-flex items-center rounded-full border bg-white text-[11px] transition ${
                isEditing ? 'border-teal-500 ring-1 ring-teal-500/30' : 'border-teal-200'
              }`}
            >
              {allowInsert && onInsert ? (
                <button
                  type="button"
                  title={`Insert ${token} into ${insertTarget === 'subject' ? 'Subject' : 'HTML editor'}`}
                  onClick={() => onInsert(token)}
                  className="inline-flex items-center gap-1 rounded-l-full px-2.5 py-0.5 font-medium text-teal-900 hover:bg-teal-50"
                >
                  <Plus className="h-3 w-3 text-teal-700" />
                  <code className="font-mono text-[10px]">{`{{${chip.key}}}`}</code>
                  {chip.fallback ? (
                    <span className="max-w-[90px] truncate text-[10px] text-slate-500">
                      · {chip.fallback}
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-400">· blank</span>
                  )}
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 font-medium text-teal-900">
                  <code className="font-mono text-[10px]">{`{{${chip.key}}}`}</code>
                  {chip.fallback ? (
                    <span className="max-w-[90px] truncate text-[10px] text-slate-500">
                      → {chip.fallback}
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-400">· blank</span>
                  )}
                </span>
              )}

              <button
                type="button"
                aria-label={`Edit fallback for ${chip.key}`}
                aria-expanded={isEditing}
                title={`Edit fallback for {{${chip.key}}}`}
                onClick={(e) =>
                  isEditing ? setEditingChip(null) : openPopover(chip, e.currentTarget)
                }
                className="rounded-r-full border-l border-slate-200 px-1.5 py-1 text-slate-400 hover:bg-slate-100 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              >
                <Edit2 className="h-2.5 w-2.5" />
              </button>
            </div>
          );
        })}
      </div>

      {editingChip && (
        <form
          ref={popoverRef}
          role="dialog"
          aria-modal="true"
          aria-label={`Edit fallback value for ${editingChip.key}`}
          tabIndex={-1}
          onSubmit={savePopover}
          className="mt-2 space-y-2.5 rounded-xl border border-teal-200 bg-white p-3 shadow-lg outline-none"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900">
              Fallback for <code className="font-mono text-teal-800">{`{{${editingChip.key}}}`}</code>
            </span>
            <button
              type="button"
              onClick={() => setEditingChip(null)}
              aria-label="Close fallback popover"
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={popoverInputRef}
              type="text"
              value={draftFallback}
              onChange={(e) => setDraftFallback(e.target.value)}
              placeholder="Fallback when contact field is missing"
              aria-label={`Fallback value for ${editingChip.key}`}
              className="min-w-[180px] flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Check className="h-3 w-3" />
              Save
            </button>
          </div>

          <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
            <span>
              With contact: <strong className="text-slate-900">{editingChip.sampleValue}</strong>
            </span>
            <span className="mx-2 text-slate-300">|</span>
            <span>
              Missing contact:{' '}
              <strong className="text-teal-800">{draftFallback.trim() || '(blank)'}</strong>
            </span>
          </div>
        </form>
      )}
    </div>
  );
};
