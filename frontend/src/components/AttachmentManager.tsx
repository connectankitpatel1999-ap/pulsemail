import React from 'react';
import { FileText, Loader2, Paperclip, Upload, X } from 'lucide-react';

export interface AttachmentMeta {
  filename: string;
  url: string;
  contentType?: string;
}

export const DEFAULT_ATTACHMENT_ACCEPT =
  '.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.gif,.webp';

interface AttachmentManagerProps {
  title: string;
  attachments: AttachmentMeta[];
  busy?: boolean;
  tone?: 'soft' | 'solid';
  accept?: string;
  onUpload: (files: File[]) => void;
  onRemove: (index: number) => void;
}

/**
 * Reusable email attachment uploader and chip list used in both the Automation setup form
 * and the admin approval editor.
 */
export const AttachmentManager: React.FC<AttachmentManagerProps> = ({
  title,
  attachments,
  busy = false,
  tone = 'soft',
  accept = DEFAULT_ATTACHMENT_ACCEPT,
  onUpload,
  onRemove,
}) => {
  return (
    <div
      className={`space-y-2 rounded-lg border border-slate-200 p-3 ${
        tone === 'soft' ? 'bg-slate-50/70' : 'bg-slate-50'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
          <Paperclip className="h-3.5 w-3.5 text-teal-700" />
          {title}
        </span>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" aria-label="Working" />}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-600/30">
          <Upload className="h-3 w-3 text-teal-700" />
          Upload File
          <input
            type="file"
            multiple
            accept={accept}
            disabled={busy}
            className="sr-only"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              onUpload(files);
            }}
          />
        </label>
        <span className="text-[11px] text-slate-400">
          PDF, Office docs, CSV, TXT, or images up to 10 MB
        </span>
      </div>

      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {attachments.map((att, idx) => (
            <span
              key={`${att.url}-${idx}`}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700"
            >
              <FileText className="h-3 w-3 text-teal-700" />
              <span className="max-w-[180px] truncate">{att.filename}</span>
              <button
                type="button"
                aria-label={`Remove ${att.filename}`}
                onClick={() => onRemove(idx)}
                className="rounded-full p-0.5 text-slate-400 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
