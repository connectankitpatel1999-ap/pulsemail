import React, { useState } from 'react';
import { Joyride, STATUS, type EventData, type Step } from 'react-joyride';
import { BookOpen, HelpCircle, X } from 'lucide-react';

export const AUTOPILOT_TOUR_STORAGE_KEY = 'pulsemail_autopilot_tour_done_v1';

interface InfoTooltipProps {
  text: string;
  docTitle?: string;
  docContent?: string;
  docLinkLabel?: string;
}

export const InfoTooltip: React.FC<InfoTooltipProps> = ({
  text,
  docTitle,
  docContent,
  docLinkLabel = 'What does this mean?',
}) => {
  const [open, setOpen] = useState(false);

  return (
    <span className="relative inline-flex items-center align-middle">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        aria-label={text}
        title={text}
        className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-teal-700"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="tooltip"
          className="absolute bottom-full left-1/2 z-50 mb-2 w-64 -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-3 text-left text-xs text-slate-600 shadow-xl"
        >
          <p className="leading-relaxed text-slate-700">{text}</p>
          {docTitle && docContent && (
            <div className="mt-2 border-t border-slate-100 pt-2">
              <p className="font-semibold text-teal-800">{docTitle}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{docContent}</p>
            </div>
          )}
        </div>
      )}

      {docTitle && docContent && docLinkLabel !== 'hidden' && (
        <span className="sr-only">{docLinkLabel}</span>
      )}
    </span>
  );
};

interface ContextualDocModalProps {
  title: string;
  content: string;
  bullets?: string[];
  onClose: () => void;
}

export const ContextualDocModal: React.FC<ContextualDocModalProps> = ({
  title,
  content,
  bullets,
  onClose,
}) => (
  <div
    role="dialog"
    aria-modal="true"
    className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
    onMouseDown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div className="w-full max-w-md rounded-2xl border border-white/80 bg-white p-5 shadow-2xl">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
            <BookOpen className="h-4 w-4" />
          </span>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close guide"
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-slate-600">{content}</p>
      {bullets && bullets.length > 0 && (
        <ul className="mt-3 space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
          {bullets.map((b, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-600" />
              <span>{b}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white"
        >
          Got it
        </button>
      </div>
    </div>
  </div>
);

const TOUR_STEPS: Step[] = [
  {
    target: '[data-tour="health-score-card"]',
    content:
      'Your Deliverability Health Score monitors bounces, complaints, and account balance in real time. If thresholds are crossed, Autopilot pauses sending automatically.',
    skipBeacon: true,
  },
  {
    target: '[data-tour="quick-actions"]',
    content:
      'Start any workflow in 3 guided steps: launch a multi-touch follow-up sequence, ramp up a domain with Daily Warm-up, or verify a CSV/Excel lead list.',
  },
  {
    target: '[data-tour="sequences-card"]',
    content:
      'Track active sequences, see enrolled contacts, and pause or resume cadences with a single click.',
  },
  {
    target: '[data-tour="warmup-card"]',
    content:
      'Monitor your daily warm-up ramp progress, daily cap, and trigger today’s slice safely under circuit-breaker protection.',
  },
  {
    target: '[data-tour="replies-preview"]',
    content:
      'Replies are automatically classified (Positive, Out-of-Office, Unsubscribe) and triaged in your main Inbox.',
  },
];

export const AutopilotTour: React.FC<{
  run: boolean;
  onFinish: () => void;
}> = ({ run, onFinish }) => {
  const handleEvent = (data: EventData) => {
    if (data.status === STATUS.FINISHED || data.status === STATUS.SKIPPED) {
      try {
        window.localStorage.setItem(AUTOPILOT_TOUR_STORAGE_KEY, 'true');
      } catch {
        // Ignore storage errors
      }
      onFinish();
    }
  };

  return (
    <Joyride
      steps={TOUR_STEPS}
      run={run}
      continuous
      onEvent={handleEvent}
      options={{
        primaryColor: '#0f766e',
        zIndex: 120,
        textColor: '#1e293b',
        backgroundColor: '#ffffff',
        showProgress: true,
        buttons: ['back', 'close', 'primary', 'skip'],
      }}
      styles={{
        buttonPrimary: {
          borderRadius: '0.5rem',
          fontSize: '12px',
          fontWeight: 600,
        },
        buttonBack: {
          fontSize: '12px',
          color: '#64748b',
        },
        buttonSkip: {
          fontSize: '12px',
          color: '#64748b',
        },
      }}
    />
  );
};
