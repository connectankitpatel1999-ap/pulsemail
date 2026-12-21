import React, { useRef } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileUp,
  HelpCircle,
  Loader2,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { RecipientList } from '../../../types';
import { AudienceTab, canAdvanceFromAudience } from '../automationWizardHelpers';
import { AudienceValidationPreview } from '../useAutomationWizard';

const FIELD_CLS =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20';
const AREA_CLS =
  'w-full rounded-lg border border-slate-300 p-2.5 text-xs focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20';

const AUDIENCE_TABS: Array<{ id: AudienceTab; label: string }> = [
  { id: 'csv', label: 'Upload CSV' },
  { id: 'manual', label: 'Manual Input' },
  { id: 'list', label: 'Saved List' },
];

interface AudienceStepProps {
  audienceTab: AudienceTab;
  onTabChange: (tab: AudienceTab) => void;
  csvFile: File | null;
  onCsvFileChange: (file: File | null) => void;
  csvHeaders: string[];
  manualEmails: string;
  onManualEmailsChange: (val: string) => void;
  existingListId: string;
  onExistingListIdChange: (id: string) => void;
  lists: RecipientList[];
  skipRiskyEmails: boolean;
  onSkipRiskyChange: (checked: boolean) => void;
  validating: boolean;
  validationPreview: AudienceValidationPreview | null;
  onClearValidation: () => void;
  onValidate: () => void;
  onNext: () => void;
}

export const AudienceStep: React.FC<AudienceStepProps> = ({
  audienceTab,
  onTabChange,
  csvFile,
  onCsvFileChange,
  csvHeaders,
  manualEmails,
  onManualEmailsChange,
  existingListId,
  onExistingListIdChange,
  lists,
  skipRiskyEmails,
  onSkipRiskyChange,
  validating,
  validationPreview,
  onClearValidation,
  onValidate,
  onNext,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const canProceed = canAdvanceFromAudience(audienceTab, {
    csvFile,
    manualEmails,
    existingListId,
  });

  const handleTabSwitch = (nextTab: AudienceTab) => {
    onTabChange(nextTab);
    onClearValidation();
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (idx + delta + AUDIENCE_TABS.length) % AUDIENCE_TABS.length;
    handleTabSwitch(AUDIENCE_TABS[nextIdx].id);
    const parent = e.currentTarget.parentElement;
    const nextBtn = parent?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx];
    nextBtn?.focus();
  };

  return (
    <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Users className="h-4 w-4 text-teal-700" />
            Step 1: Choose Your Audience
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Pick one recipient source below. Only the active tab is used when launching your run.
          </p>
        </div>

        {/* Tab Switcher */}
        <div
          role="tablist"
          aria-label="Audience source"
          className="inline-flex max-w-full flex-wrap rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs"
        >
          {AUDIENCE_TABS.map((tab, idx) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              tabIndex={audienceTab === tab.id ? 0 : -1}
              aria-selected={audienceTab === tab.id}
              onClick={() => handleTabSwitch(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`rounded-lg px-3 py-1.5 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                audienceTab === tab.id
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab 1: CSV Upload */}
      {audienceTab === 'csv' && (
        <div className="space-y-3">
          <span className="block text-xs font-medium text-slate-700">Upload a .csv file</span>
          <div className="flex min-w-0 items-center gap-2">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-xs text-slate-600 hover:bg-slate-100">
              <FileUp className="h-4 w-4 shrink-0 text-teal-700" />
              <span className="min-w-0 flex-1 truncate" title={csvFile?.name}>
                {csvFile ? csvFile.name : 'Choose a .csv contact file (email, first_name, company, custom columns)...'}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(e) => {
                  onCsvFileChange(e.target.files?.[0] || null);
                  onClearValidation();
                }}
              />
            </label>
            {csvFile && (
              <button
                type="button"
                aria-label="Deselect CSV file"
                onClick={() => {
                  if (fileInputRef.current) fileInputRef.current.value = '';
                  onCsvFileChange(null);
                  onClearValidation();
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                <X className="h-3.5 w-3.5" />
                Remove
              </button>
            )}
          </div>
          {csvHeaders.length > 0 && (
            <p className="text-[11px] text-slate-500">
              Detected CSV variables:{' '}
              <span className="font-mono text-teal-800">
                {csvHeaders.map((h) => `{{${h}}}`).join(', ')}
              </span>
            </p>
          )}
        </div>
      )}

      {/* Tab 2: Manual Input */}
      {audienceTab === 'manual' && (
        <div className="space-y-2">
          <label htmlFor="manual-emails" className="block text-xs font-medium text-slate-700">
            Type or Paste Recipient Emails
          </label>
          <textarea
            id="manual-emails"
            rows={4}
            value={manualEmails}
            onChange={(e) => {
              onManualEmailsChange(e.target.value);
              onClearValidation();
            }}
            placeholder={
              'alice@company.com, "Doe, Jane" <jane@example.com>\ncharlie@company.com'
            }
            className={AREA_CLS}
          />
          <p className="text-[11px] text-slate-500">
            Supports comma-, semicolon-, or newline-separated addresses, including display names like{' '}
            <code className="font-mono">Name &lt;email@domain.com&gt;</code>.
          </p>
        </div>
      )}

      {/* Tab 3: Saved List */}
      {audienceTab === 'list' && (
        <div className="space-y-2">
          <label htmlFor="existing-list" className="block text-xs font-medium text-slate-700">
            Select a Saved Audience List
          </label>
          {lists.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
              No saved audience lists found yet. Use <strong>Upload CSV</strong> or{' '}
              <strong>Manual Input</strong> to create one automatically during this run.
            </div>
          ) : (
            <select
              id="existing-list"
              value={existingListId}
              onChange={(e) => {
                onExistingListIdChange(e.target.value);
                onClearValidation();
              }}
              className={FIELD_CLS}
            >
              <option value="">Choose an existing audience list...</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l._count.contacts} contacts)
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Risky Toggle + Validate Action */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
        <div className="flex items-center gap-2 text-xs text-slate-700">
          <label className="inline-flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={skipRiskyEmails}
              onChange={(e) => onSkipRiskyChange(e.target.checked)}
              className="rounded border-slate-300 text-teal-600"
            />
            <span>Skip risky emails</span>
          </label>
          <span
            title='Risky addresses include disposable/temporary domains, role-based shared inboxes (e.g. info@, support@, sales@), and likely domain typos like "gmial.com".'
            aria-label="What does risky mean?"
            className="inline-flex cursor-help items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-500 border border-slate-200"
          >
            <HelpCircle className="h-3 w-3 text-teal-700" />
            Disposable, role-based &amp; typos
          </span>
        </div>

        <button
          type="button"
          disabled={!canProceed || validating}
          onClick={onValidate}
          className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
        >
          {validating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5" />
          )}
          {validating ? 'Validating...' : 'Validate'}
        </button>
      </div>

      {validationPreview && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-950">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <span>
              <strong>{validationPreview.sourceLabel}:</strong> {validationPreview.deliverable} deliverable
              {validationPreview.risky > 0 ? ` · ${validationPreview.risky} risky` : ''}
              {validationPreview.undeliverable > 0
                ? ` · ${validationPreview.undeliverable} invalid`
                : ''}
              {validationPreview.duplicateCount > 0
                ? ` · ${validationPreview.duplicateCount} duplicate(s)`
                : ''}
              {validationPreview.suppressedCount > 0
                ? ` · ${validationPreview.suppressedCount} suppressed`
                : ''}
            </span>
          </div>
          <span className="text-[11px] text-emerald-800">
            Total checked: {validationPreview.total}
          </span>
        </div>
      )}

      <div className="flex justify-end border-t border-slate-100 pt-4">
        <button
          type="button"
          disabled={!canProceed}
          onClick={onNext}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 sm:w-auto"
        >
          Next: Content &amp; Attachments
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
};
