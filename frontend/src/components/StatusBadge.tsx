import React from 'react';

const STATUS_STYLES: Record<string, { badge: string; dot: string; pulse?: boolean }> = {
  DRAFT: { badge: 'bg-slate-500/10 text-slate-700 border-slate-300/60', dot: 'bg-slate-400' },
  SCHEDULED: { badge: 'bg-indigo-500/15 text-indigo-800 border-indigo-300/60', dot: 'bg-indigo-500' },
  SENDING: { badge: 'bg-amber-500/15 text-amber-800 border-amber-300/60', dot: 'bg-amber-500', pulse: true },
  RUNNING: { badge: 'bg-sky-500/15 text-sky-800 border-sky-300/60', dot: 'bg-sky-500', pulse: true },
  AWAITING_APPROVAL: { badge: 'bg-amber-500/15 text-amber-800 border-amber-300/60', dot: 'bg-amber-500', pulse: true },
  DISPATCHING: { badge: 'bg-indigo-500/15 text-indigo-800 border-indigo-300/60', dot: 'bg-indigo-500', pulse: true },
  COMPLETED: { badge: 'bg-emerald-500/15 text-emerald-800 border-emerald-300/60', dot: 'bg-emerald-500' },
  QUEUED: { badge: 'bg-sky-500/15 text-sky-800 border-sky-300/60', dot: 'bg-sky-500', pulse: true },
  SENT: { badge: 'bg-teal-500/15 text-teal-800 border-teal-300/60', dot: 'bg-teal-500' },
  DELIVERED: { badge: 'bg-cyan-500/15 text-cyan-800 border-cyan-300/60', dot: 'bg-cyan-500' },
  OPENED: { badge: 'bg-indigo-500/15 text-indigo-800 border-indigo-300/60', dot: 'bg-indigo-500' },
  CLICKED: { badge: 'bg-fuchsia-500/15 text-fuchsia-800 border-fuchsia-300/60', dot: 'bg-fuchsia-500' },
  FAILED: { badge: 'bg-rose-500/15 text-rose-800 border-rose-300/60', dot: 'bg-rose-500' },
  BOUNCED: { badge: 'bg-orange-500/15 text-orange-800 border-orange-300/60', dot: 'bg-orange-500' },
  SOFT_BOUNCE: { badge: 'bg-amber-500/15 text-amber-800 border-amber-300/60', dot: 'bg-amber-500' },
  HARD_BOUNCE: { badge: 'bg-orange-500/15 text-orange-800 border-orange-300/60', dot: 'bg-orange-500' },
  COMPLAINED: { badge: 'bg-red-500/15 text-red-800 border-red-300/60', dot: 'bg-red-500' },
  SPAM_COMPLAINT: { badge: 'bg-red-500/15 text-red-800 border-red-300/60', dot: 'bg-red-500' },
  SKIPPED: { badge: 'bg-slate-500/10 text-slate-600 border-slate-300/60', dot: 'bg-slate-400' },
  CANCELLED: { badge: 'bg-slate-500/10 text-slate-600 border-slate-300/60', dot: 'bg-slate-400' },
  UNSUBSCRIBE: { badge: 'bg-amber-500/15 text-amber-800 border-amber-300/60', dot: 'bg-amber-500' },
  ADMIN: { badge: 'bg-purple-500/15 text-purple-800 border-purple-300/60', dot: 'bg-purple-500' },
  MEMBER: { badge: 'bg-teal-500/15 text-teal-800 border-teal-300/60', dot: 'bg-teal-500' },
  PENDING: { badge: 'bg-amber-500/15 text-amber-800 border-amber-300/60', dot: 'bg-amber-500', pulse: true },
  ACTIVE: { badge: 'bg-emerald-500/15 text-emerald-800 border-emerald-300/60', dot: 'bg-emerald-500' },
  MANUAL: { badge: 'bg-slate-500/10 text-slate-700 border-slate-300/60', dot: 'bg-slate-500' },
};

export const StatusBadge: React.FC<{ value: string }> = ({ value }) => {
  const normalized = value.trim().toUpperCase();
  const config = STATUS_STYLES[normalized] ?? {
    badge: 'bg-slate-500/10 text-slate-700 border-slate-300/60',
    dot: 'bg-slate-400',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold shadow-sm backdrop-blur-sm transition-transform duration-150 hover:scale-105 ${config.badge}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${config.dot} ${config.pulse ? 'animate-pulse' : ''}`}
      />
      {normalized.replace(/_/g, ' ')}
    </span>
  );
};