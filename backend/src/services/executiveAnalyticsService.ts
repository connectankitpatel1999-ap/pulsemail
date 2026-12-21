import { env } from '../config/env';
import { prisma } from '../db/prisma';
import {
  AnalyticsRange,
  AnalyzeDashboardPayload,
  getAnalyzeDashboard,
  KpiMetric,
  PerformanceRow,
  SenderDomainMetric,
} from './analyticsService';
import {
  AnalyticsExecutiveConfig,
  DEFAULT_EXECUTIVE_THRESHOLDS,
  getAnalyticsExecutiveConfig,
} from './systemSettings';
import {
  collectBreakerWindowStats,
  computeBreakerHealthScore,
  evaluateBreakerThresholds,
  getOrCreateBreakerState,
} from './warmupAndBreaker';

export type ExecutiveHealthStatus =
  | 'excellent'
  | 'good'
  | 'watch'
  | 'critical'
  | 'insufficient_data';

export interface HealthScoreComponent {
  key: 'delivery' | 'complaint' | 'bounce' | 'engagement';
  label: string;
  weightPct: number;
  rawValue: number;
  rawDisplay: string;
  subScore: number;
  weightedContribution: number;
}

export interface DeliverabilityHealthScore {
  score: number | null;
  status: ExecutiveHealthStatus;
  label: string;
  sampleSize: number;
  minSampleRequired: number;
  deliveryWebhookAvailable: boolean;
  explanation: string;
  components: HealthScoreComponent[];
}

export interface ExecutiveAlert {
  id: string;
  kind: 'risk' | 'opportunity';
  severity: 'critical' | 'warning' | 'positive';
  title: string;
  detail: string;
  metricLabel: string;
  actionTab?: 'campaigns' | 'domains' | 'logs' | 'autopilot';
  campaignId?: string;
}

export interface FlaggedDomainSummary extends SenderDomainMetric {
  flagReasons: string[];
}

export interface RankedCampaignSummary extends PerformanceRow {
  deliveryRate: number;
  openRate: number;
  clickRate: number;
  bounceRate: number;
  complaintRate: number;
  score: number;
}

export interface ExecutiveBreakerHealth {
  score: number;
  label: 'Excellent' | 'Good' | 'Watch' | 'Paused';
  tripped: boolean;
  reason: string | null;
  bounceRate: number;
  complaintRate: number;
  bounceThreshold: number;
  complaintThreshold: number;
  providerBalance: number | null;
  minBalanceThreshold: number;
  currency: string;
  totalSentInWindow: number;
  minSample: number;
  plainExplanation: string;
}

export interface ListGrowthWeekPoint {
  weekStart: string;
  label: string;
  newContacts: number;
  newSuppressions: number;
  netGrowth: number;
}

export interface ListGrowthSummary {
  available: boolean;
  auditNote: string;
  weeklySeries: ListGrowthWeekPoint[];
  totals: {
    newContacts: number;
    newSuppressions: number;
    netGrowth: number;
  };
}

export interface MonthlyBudgetPace {
  monthlyBudget: number;
  currentMonthSpend: number;
  projectedMonthSpend: number;
  pacePct: number;
  daysElapsed: number;
  daysInMonth: number;
  currency: string;
  status: 'on_track' | 'elevated' | 'over_budget';
}

export interface ExecutiveSummaryPayload {
  range: AnalyticsRange;
  campaignId: string | null;
  freshness: AnalyzeDashboardPayload['freshness'];
  dataQuality: AnalyzeDashboardPayload['dataQuality'];
  window: AnalyzeDashboardPayload['window'];
  thresholds: AnalyticsExecutiveConfig['thresholds'];
  healthScore: DeliverabilityHealthScore;
  headlineKpis: {
    deliveryRate: KpiMetric;
    engagement: {
      openRate: KpiMetric;
      clickRate: KpiMetric;
    };
    volumeAndCost: {
      totalSent: KpiMetric;
      totalCost: number;
      costPerEmail: number;
      currency: string;
    };
  };
  topRisk: ExecutiveAlert | null;
  alerts: ExecutiveAlert[];
  domainHighlights: {
    topDomains: SenderDomainMetric[];
    flaggedDomains: FlaggedDomainSummary[];
    totalDomains: number;
  };
  campaignHighlights: {
    topCampaigns: RankedCampaignSummary[];
    bottomCampaigns: RankedCampaignSummary[];
    totalCampaigns: number;
  };
  breakerHealth: ExecutiveBreakerHealth | null;
  listGrowth: ListGrowthSummary;
  budgetPace: MonthlyBudgetPace | null;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function computeDeliverabilityHealthScore(input: {
  totalSent: number;
  bounced: number;
  deliveryRate: number;
  complaintRate: number;
  openRate: number;
  clickRate: number;
  deliveryWebhookAvailable: boolean;
  thresholds?: Partial<AnalyticsExecutiveConfig['thresholds']>;
}): DeliverabilityHealthScore {
  const t = { ...DEFAULT_EXECUTIVE_THRESHOLDS, ...(input.thresholds ?? {}) };
  const bounceRate =
    input.totalSent > 0 ? round2((input.bounced / input.totalSent) * 100) : 0;

  if (input.totalSent < t.minVolumeForScore) {
    return {
      score: null,
      status: 'insufficient_data',
      label: 'Insufficient data',
      sampleSize: input.totalSent,
      minSampleRequired: t.minVolumeForScore,
      deliveryWebhookAvailable: input.deliveryWebhookAvailable,
      explanation:
        input.totalSent === 0
          ? 'No outbound emails recorded in this window yet.'
          : `Only ${input.totalSent} email${input.totalSent === 1 ? '' : 's'} sent; at least ${t.minVolumeForScore} sends are required for a reliable Health Score.`,
      components: [
        {
          key: 'delivery',
          label: 'Delivery Rate',
          weightPct: 40,
          rawValue: input.deliveryRate,
          rawDisplay: `${input.deliveryRate.toFixed(1)}%`,
          subScore: 0,
          weightedContribution: 0,
        },
        {
          key: 'complaint',
          label: 'Complaint Rate',
          weightPct: 30,
          rawValue: input.complaintRate,
          rawDisplay: `${input.complaintRate.toFixed(2)}%`,
          subScore: 0,
          weightedContribution: 0,
        },
        {
          key: 'bounce',
          label: 'Bounce Rate',
          weightPct: 20,
          rawValue: bounceRate,
          rawDisplay: `${bounceRate.toFixed(2)}%`,
          subScore: 0,
          weightedContribution: 0,
        },
        {
          key: 'engagement',
          label: 'Engagement',
          weightPct: 10,
          rawValue: input.openRate,
          rawDisplay: `${input.openRate.toFixed(1)}% open / ${input.clickRate.toFixed(1)}% click`,
          subScore: 0,
          weightedContribution: 0,
        },
      ],
    };
  }

  // Delivery (40%): 0-100 direct mapping
  const deliverySub = clamp(input.deliveryRate, 0, 100);

  // Complaint (30%): 0% => 100, at maxComplaintRatePct => 50, >= 2x threshold => 0
  const complaintRatio =
    t.maxComplaintRatePct > 0 ? input.complaintRate / t.maxComplaintRatePct : 0;
  const complaintSub = clamp(100 - complaintRatio * 50, 0, 100);

  // Bounce (20%): 0% => 100, at maxBounceRatePct => 50, >= 2x threshold => 0
  const bounceRatio = t.maxBounceRatePct > 0 ? bounceRate / t.maxBounceRatePct : 0;
  const bounceSub = clamp(100 - bounceRatio * 50, 0, 100);

  // Engagement (10%): 70% opens (35%+ target = 100) + 30% clicks (5%+ target = 100)
  const openSub = clamp((input.openRate / 35) * 100, 0, 100);
  const clickSub = clamp((input.clickRate / 5) * 100, 0, 100);
  const engagementSub = round2(openSub * 0.7 + clickSub * 0.3);

  const deliveryWeighted = round2(deliverySub * 0.4);
  const complaintWeighted = round2(complaintSub * 0.3);
  const bounceWeighted = round2(bounceSub * 0.2);
  const engagementWeighted = round2(engagementSub * 0.1);

  const score = Math.round(
    clamp(
      deliveryWeighted + complaintWeighted + bounceWeighted + engagementWeighted,
      0,
      100
    )
  );

  let status: ExecutiveHealthStatus = 'good';
  let label = 'Good';
  if (score >= 85) {
    status = 'excellent';
    label = 'Excellent';
  } else if (score >= 70) {
    status = 'good';
    label = 'Good';
  } else if (score >= 50) {
    status = 'watch';
    label = 'Watch';
  } else {
    status = 'critical';
    label = 'Critical';
  }

  const explanation = !input.deliveryWebhookAvailable
    ? 'Delivery webhook confirmations are missing in this window (Delivered = 0), depressing the 40% Delivery component.'
    : status === 'excellent'
      ? 'Delivery, bounce, and complaint signals are well within healthy benchmarks.'
      : status === 'good'
        ? 'Overall deliverability is healthy with minor opportunities to optimize engagement or bounces.'
        : status === 'watch'
          ? 'Deliverability shows elevated friction; review bounce or delivery warnings before scaling volume.'
          : 'Deliverability is degraded against target thresholds and needs immediate remediation.';

  return {
    score,
    status,
    label,
    sampleSize: input.totalSent,
    minSampleRequired: t.minVolumeForScore,
    deliveryWebhookAvailable: input.deliveryWebhookAvailable,
    explanation,
    components: [
      {
        key: 'delivery',
        label: 'Delivery Rate',
        weightPct: 40,
        rawValue: input.deliveryRate,
        rawDisplay: `${input.deliveryRate.toFixed(1)}%`,
        subScore: round2(deliverySub),
        weightedContribution: deliveryWeighted,
      },
      {
        key: 'complaint',
        label: 'Complaint Rate',
        weightPct: 30,
        rawValue: input.complaintRate,
        rawDisplay: `${input.complaintRate.toFixed(2)}%`,
        subScore: round2(complaintSub),
        weightedContribution: complaintWeighted,
      },
      {
        key: 'bounce',
        label: 'Bounce Rate',
        weightPct: 20,
        rawValue: bounceRate,
        rawDisplay: `${bounceRate.toFixed(2)}%`,
        subScore: round2(bounceSub),
        weightedContribution: bounceWeighted,
      },
      {
        key: 'engagement',
        label: 'Engagement',
        weightPct: 10,
        rawValue: input.openRate,
        rawDisplay: `${input.openRate.toFixed(1)}% open · ${input.clickRate.toFixed(1)}% click`,
        subScore: round2(engagementSub),
        weightedContribution: engagementWeighted,
      },
    ],
  };
}

export function buildRankedCampaigns(
  rows: PerformanceRow[]
): {
  topCampaigns: RankedCampaignSummary[];
  bottomCampaigns: RankedCampaignSummary[];
  totalCampaigns: number;
} {
  const active = rows
    .filter((r) => r.totalSent > 0)
    .map((row): RankedCampaignSummary => {
      const deliveryRate = round2((row.delivered / row.totalSent) * 100);
      const engagementDenom =
        row.delivered > 0
          ? row.delivered
          : row.totalAccepted > 0
            ? row.totalAccepted
            : row.totalSent;
      const openRate =
        engagementDenom > 0 ? round2((row.uniqueOpens / engagementDenom) * 100) : 0;
      const clickRate =
        engagementDenom > 0 ? round2((row.uniqueClicks / engagementDenom) * 100) : 0;
      const bounceRate = round2((row.bounced / row.totalSent) * 100);
      const complaintRate =
        engagementDenom > 0 ? round2((row.spamComplaints / engagementDenom) * 100) : 0;

      const score = round2(
        deliveryRate * 0.4 + openRate * 0.4 + clickRate * 1.5 - bounceRate * 2 - complaintRate * 15
      );

      return {
        ...row,
        deliveryRate,
        openRate,
        clickRate,
        bounceRate,
        complaintRate,
        score,
      };
    });

  const sortedDesc = [...active].sort((a, b) => b.score - a.score || b.totalSent - a.totalSent);
  const sortedAsc = [...active].sort((a, b) => a.score - b.score || b.bounced - a.bounced);

  return {
    topCampaigns: sortedDesc.slice(0, 5),
    bottomCampaigns: sortedAsc.slice(0, 5),
    totalCampaigns: active.length,
  };
}

export function buildDomainHighlights(
  domains: SenderDomainMetric[],
  thresholds: AnalyticsExecutiveConfig['thresholds'] = DEFAULT_EXECUTIVE_THRESHOLDS
): {
  topDomains: SenderDomainMetric[];
  flaggedDomains: FlaggedDomainSummary[];
  totalDomains: number;
} {
  const flaggedDomains: FlaggedDomainSummary[] = [];

  for (const dom of domains) {
    const reasons: string[] = [];
    const bounceRate = dom.totalSent > 0 ? (dom.bounced / dom.totalSent) * 100 : 0;
    const engagementDenom =
      dom.delivered > 0 ? dom.delivered : dom.totalAccepted > 0 ? dom.totalAccepted : dom.totalSent;
    const complaintRate = engagementDenom > 0 ? (dom.spamComplaints / engagementDenom) * 100 : 0;

    if (complaintRate > thresholds.maxComplaintRatePct) {
      reasons.push(
        `Complaint rate ${complaintRate.toFixed(2)}% > ${thresholds.maxComplaintRatePct}%`
      );
    }
    if (bounceRate > thresholds.maxBounceRatePct) {
      reasons.push(`Bounce rate ${bounceRate.toFixed(1)}% > ${thresholds.maxBounceRatePct}%`);
    }
    if (
      dom.totalSent >= thresholds.minVolumeForScore &&
      dom.delivered > 0 &&
      dom.deliveryRate < thresholds.minDeliveryRatePct
    ) {
      reasons.push(
        `Delivery rate ${dom.deliveryRate.toFixed(1)}% < ${thresholds.minDeliveryRatePct}%`
      );
    }

    if (reasons.length > 0) {
      flaggedDomains.push({ ...dom, flagReasons: reasons });
    }
  }

  return {
    topDomains: domains.slice(0, 3),
    flaggedDomains: flaggedDomains.slice(0, 5),
    totalDomains: domains.length,
  };
}

export function evaluateRisksAndOpportunities(input: {
  dashboard: AnalyzeDashboardPayload;
  rankedCampaigns: RankedCampaignSummary[];
  flaggedDomains: FlaggedDomainSummary[];
  breakerHealth: ExecutiveBreakerHealth | null;
  thresholds?: Partial<AnalyticsExecutiveConfig['thresholds']>;
}): ExecutiveAlert[] {
  const t = { ...DEFAULT_EXECUTIVE_THRESHOLDS, ...(input.thresholds ?? {}) };
  const alerts: ExecutiveAlert[] = [];
  const { dashboard } = input;
  const totalSent = dashboard.kpis.totalSent.value;
  const bouncedTotal = dashboard.performanceTable.totals.bounced;
  const softBounced = dashboard.performanceTable.totals.softBounced;
  const hardBounced = dashboard.performanceTable.totals.hardBounced;
  const bounceRate = totalSent > 0 ? round2((bouncedTotal / totalSent) * 100) : 0;
  const complaintRate = dashboard.kpis.complaintRate.value;
  const deliveryRate = dashboard.kpis.deliveryRate.value;

  if (input.breakerHealth?.tripped) {
    alerts.push({
      id: 'risk-breaker-tripped',
      kind: 'risk',
      severity: 'critical',
      title: 'Autopilot Circuit Breaker Paused Sending',
      detail:
        input.breakerHealth.reason ||
        'Automatic protection paused dispatches after crossing a safety threshold.',
      metricLabel: `Score ${input.breakerHealth.score}/100`,
      actionTab: 'autopilot',
    });
  }

  if (complaintRate > t.maxComplaintRatePct && totalSent > 0) {
    alerts.push({
      id: 'risk-complaint-rate',
      kind: 'risk',
      severity: 'critical',
      title: 'Spam Complaint Rate Above Threshold',
      detail: `Complaint rate is ${complaintRate.toFixed(2)}% vs the ${t.maxComplaintRatePct}% safe limit. Audit recent targeting and unsubscribe visibility.`,
      metricLabel: `${complaintRate.toFixed(2)}% > ${t.maxComplaintRatePct}%`,
      actionTab: 'logs',
    });
  }

  if (bounceRate > t.maxBounceRatePct && totalSent > 0) {
    alerts.push({
      id: 'risk-bounce-rate',
      kind: 'risk',
      severity: bounceRate > t.maxBounceRatePct * 2 ? 'critical' : 'warning',
      title: 'Elevated Bounce Rate Detected',
      detail: `${bounceRate.toFixed(1)}% of sent mail bounced (${hardBounced} hard, ${softBounced} soft), above the ${t.maxBounceRatePct}% threshold. Verify new leads before dispatch.`,
      metricLabel: `${bounceRate.toFixed(1)}% > ${t.maxBounceRatePct}%`,
      actionTab: 'logs',
    });
  }

  if (
    totalSent >= t.minVolumeForScore &&
    dashboard.dataQuality.deliveryWebhookAvailable &&
    deliveryRate < t.minDeliveryRatePct
  ) {
    alerts.push({
      id: 'risk-delivery-rate',
      kind: 'risk',
      severity: deliveryRate < 90 ? 'critical' : 'warning',
      title: 'Delivery Rate Below Target',
      detail: `Delivery rate is ${deliveryRate.toFixed(1)}% vs the ${t.minDeliveryRatePct}% target across ${totalSent.toLocaleString()} sent emails.`,
      metricLabel: `${deliveryRate.toFixed(1)}% < ${t.minDeliveryRatePct}%`,
      actionTab: 'domains',
    });
  } else if (totalSent >= t.minVolumeForScore && !dashboard.dataQuality.deliveryWebhookAvailable) {
    alerts.push({
      id: 'risk-missing-delivery-webhooks',
      kind: 'risk',
      severity: 'warning',
      title: 'Delivery Webhook Confirmations Missing',
      detail:
        dashboard.dataQuality.fallbackReason ||
        'No delivered webhook events recorded yet in this window; engagement rates use Accepted fallback.',
      metricLabel: 'Webhook gap',
      actionTab: 'logs',
    });
  }

  for (const dom of input.flaggedDomains.slice(0, 2)) {
    alerts.push({
      id: `risk-domain-${dom.domain}`,
      kind: 'risk',
      severity: 'warning',
      title: `Domain Attention Needed: ${dom.domain}`,
      detail: dom.flagReasons.join(' · '),
      metricLabel: `${dom.totalSent.toLocaleString()} sent`,
      actionTab: 'domains',
    });
  }

  if (dashboard.summary.unmatchedProviderMessages > 0) {
    alerts.push({
      id: 'risk-unmatched-sends',
      kind: 'risk',
      severity: 'warning',
      title: 'Unmatched External Provider Sends Recorded',
      detail: `${dashboard.summary.unmatchedProviderMessages.toLocaleString()} provider-reported sends could not be matched to a local campaign log.`,
      metricLabel: `${dashboard.summary.currency} ${dashboard.summary.unmatchedProviderCost.toFixed(2)}`,
    });
  }

  // Opportunities: campaigns beating portfolio average open or click rate
  const avgOpen = dashboard.kpis.openRate.value;
  const avgClick = dashboard.kpis.clickRate.value;
  const qualifying = input.rankedCampaigns.filter(
    (c) =>
      c.totalSent >= t.minVolumeForScore &&
      ((avgOpen > 0 && c.openRate > avgOpen * 1.15) ||
        (avgClick > 0 && c.clickRate > avgClick * 1.15) ||
        (avgOpen === 0 && c.openRate >= 25))
  );

  for (const camp of qualifying.slice(0, 2)) {
    alerts.push({
      id: `opp-campaign-${camp.id}`,
      kind: 'opportunity',
      severity: 'positive',
      title: `Top Performer: ${camp.name}`,
      detail: `Achieving ${camp.openRate.toFixed(1)}% opens and ${camp.clickRate.toFixed(1)}% clicks vs portfolio avg (${avgOpen.toFixed(1)}% open / ${avgClick.toFixed(1)}% click). Reuse this template or cadence.`,
      metricLabel: `${camp.openRate.toFixed(1)}% open`,
      actionTab: 'campaigns',
      campaignId: camp.id,
    });
  }

  if (
    totalSent >= t.minVolumeForScore &&
    complaintRate <= t.maxComplaintRatePct &&
    bounceRate <= t.maxBounceRatePct &&
    deliveryRate >= t.minDeliveryRatePct &&
    (!input.breakerHealth || !input.breakerHealth.tripped)
  ) {
    alerts.push({
      id: 'opp-scaling-headroom',
      kind: 'opportunity',
      severity: 'positive',
      title: 'Healthy Deliverability Headroom',
      detail: `Delivery (${deliveryRate.toFixed(1)}%), bounces (${bounceRate.toFixed(1)}%), and complaints (${complaintRate.toFixed(2)}%) all beat safety targets—safe to scale volume.`,
      metricLabel: 'Safe to scale',
      actionTab: 'autopilot',
    });
  }

  // Order critical risks -> warning risks -> positive opportunities
  const rankSeverity = { critical: 0, warning: 1, positive: 2 };
  return alerts.sort((a, b) => rankSeverity[a.severity] - rankSeverity[b.severity]);
}

function formatUtcWeekStart(date: Date): { key: string; label: string } {
  const utcDay = date.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = (utcDay + 6) % 7;
  const mon = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - diffToMon)
  );
  const key = mon.toISOString().slice(0, 10);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return { key, label: `${months[mon.getUTCMonth()]} ${mon.getUTCDate()}` };
}

export function buildListGrowthTrend(input: {
  windowStart: Date;
  windowEnd: Date;
  contacts: Array<{ email: string; createdAt: Date }>;
  suppressions: Array<{ createdAt: Date }>;
}): ListGrowthSummary {
  const start = input.windowStart;
  const end = input.windowEnd;
  const weekMap = new Map<string, { weekStart: string; label: string; contacts: Set<string>; newSuppressions: number }>();

  const firstWeek = formatUtcWeekStart(start);
  let cursor = new Date(`${firstWeek.key}T00:00:00.000Z`);
  let guard = 0;
  while (cursor.getTime() <= end.getTime() && guard < 26) {
    const meta = formatUtcWeekStart(cursor);
    if (!weekMap.has(meta.key)) {
      weekMap.set(meta.key, {
        weekStart: meta.key,
        label: meta.label,
        contacts: new Set<string>(),
        newSuppressions: 0,
      });
    }
    cursor = new Date(cursor.getTime() + 7 * 86400_000);
    guard += 1;
  }

  const seenEmailsOverall = new Set<string>();
  const sortedContacts = [...input.contacts].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
  );

  for (const c of sortedContacts) {
    if (c.createdAt.getTime() < start.getTime() || c.createdAt.getTime() > end.getTime()) continue;
    const normalized = c.email.trim().toLowerCase();
    if (!normalized || seenEmailsOverall.has(normalized)) continue;
    seenEmailsOverall.add(normalized);
    const meta = formatUtcWeekStart(c.createdAt);
    const entry = weekMap.get(meta.key);
    if (entry) {
      entry.contacts.add(normalized);
    }
  }

  let totalSuppressions = 0;
  for (const sup of input.suppressions) {
    if (sup.createdAt.getTime() < start.getTime() || sup.createdAt.getTime() > end.getTime()) {
      continue;
    }
    totalSuppressions += 1;
    const meta = formatUtcWeekStart(sup.createdAt);
    const entry = weekMap.get(meta.key);
    if (entry) {
      entry.newSuppressions += 1;
    }
  }

  const weeklySeries: ListGrowthWeekPoint[] = Array.from(weekMap.values())
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart))
    .slice(-12)
    .map((entry) => {
      const newContacts = entry.contacts.size;
      return {
        weekStart: entry.weekStart,
        label: entry.label,
        newContacts,
        newSuppressions: entry.newSuppressions,
        netGrowth: newContacts - entry.newSuppressions,
      };
    });

  const newContactsTotal = weeklySeries.reduce((sum, w) => sum + w.newContacts, 0);
  const newSuppressionsTotal = weeklySeries.reduce((sum, w) => sum + w.newSuppressions, 0);

  return {
    available: true,
    auditNote:
      'Verified against Contact.createdAt (CSV imports use skipDuplicates=true and preserve original creation timestamps; deduplicated by email) and indexed Suppression.createdAt.',
    weeklySeries,
    totals: {
      newContacts: newContactsTotal,
      newSuppressions: newSuppressionsTotal,
      netGrowth: newContactsTotal - newSuppressionsTotal,
    },
  };
}

export function computeMonthlyBudgetPace(input: {
  monthlyBudget: number | null;
  currentMonthSpend: number;
  currency: string;
  now?: Date;
}): MonthlyBudgetPace | null {
  if (!input.monthlyBudget || input.monthlyBudget <= 0) return null;
  const now = input.now ?? new Date();
  const daysInMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const daysElapsed = Math.max(1, now.getUTCDate());
  const projectedMonthSpend = round2((input.currentMonthSpend / daysElapsed) * daysInMonth);
  const pacePct = round2((input.currentMonthSpend / input.monthlyBudget) * 100);

  let status: MonthlyBudgetPace['status'] = 'on_track';
  if (input.currentMonthSpend > input.monthlyBudget) {
    status = 'over_budget';
  } else if (projectedMonthSpend > input.monthlyBudget * 1.05) {
    status = 'elevated';
  }

  return {
    monthlyBudget: input.monthlyBudget,
    currentMonthSpend: round2(input.currentMonthSpend),
    projectedMonthSpend,
    pacePct,
    daysElapsed,
    daysInMonth,
    currency: input.currency,
    status,
  };
}

function buildBreakerPlainExplanation(params: {
  tripped: boolean;
  reason: string | null;
  bounceRate: number;
  bounceThreshold: number;
  complaintRate: number;
  complaintThreshold: number;
  providerBalance: number | null;
  minBalanceThreshold: number;
  totalSent: number;
  minSample: number;
}): string {
  if (params.tripped) {
    return (
      params.reason ||
      'Automatic sending protection paused dispatches because a deliverability or credit safety threshold was crossed.'
    );
  }
  if (params.totalSent < params.minSample) {
    return `Monitoring active: ${params.totalSent} of ${params.minSample} minimum sample sends recorded in the breaker window. Auto-pause arms automatically once volume reaches ${params.minSample}.`;
  }
  if (
    params.providerBalance !== null &&
    params.minBalanceThreshold > 0 &&
    params.providerBalance < params.minBalanceThreshold * 1.5
  ) {
    return `Provider credit balance is approaching the minimum guard (${params.providerBalance.toFixed(2)} vs ${params.minBalanceThreshold.toFixed(2)} limit).`;
  }
  return `All safety guards are green (${params.bounceRate.toFixed(2)}% bounces vs ${params.bounceThreshold}% limit, ${params.complaintRate.toFixed(3)}% complaints vs ${params.complaintThreshold}% limit).`;
}

export async function getExecutiveSummary(params: {
  range?: AnalyticsRange;
  from?: Date;
  to?: Date;
  campaignId?: string;
} = {}): Promise<ExecutiveSummaryPayload> {
  const [dashboard, execConfig] = await Promise.all([
    getAnalyzeDashboard(params),
    getAnalyticsExecutiveConfig(),
  ]);

  const windowStart = new Date(dashboard.window.start);
  const windowEnd = new Date(dashboard.window.end);

  // Query verified List Growth & Suppression rows + Breaker state in parallel
  const [contacts, suppressions, breakerResult, monthlySpend] = await Promise.all([
    prisma.contact
      .findMany({
        where: { createdAt: { gte: windowStart, lte: windowEnd } },
        select: { email: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      })
      .catch(() => [] as Array<{ email: string; createdAt: Date }>),
    prisma.suppression
      .findMany({
        where: { createdAt: { gte: windowStart, lte: windowEnd } },
        select: { createdAt: true },
      })
      .catch(() => [] as Array<{ createdAt: Date }>),
    (async (): Promise<ExecutiveBreakerHealth | null> => {
      try {
        const breaker = await getOrCreateBreakerState();
        const stats = await collectBreakerWindowStats(breaker.windowHours);
        const live = evaluateBreakerThresholds({
          totalSent: stats.totalSent,
          bouncedCount: stats.bouncedCount,
          complaintCount: stats.complaintCount,
          providerBalance: stats.providerBalance,
          bounceThreshold: breaker.bounceThreshold,
          complaintThreshold: breaker.complaintThreshold,
          minBalanceThreshold: breaker.minBalanceThreshold,
          minSample: env.BREAKER_MIN_SAMPLE,
        });
        const balance = stats.providerBalance ?? breaker.providerBalance;
        const health = computeBreakerHealthScore({
          tripped: breaker.tripped,
          bounceRate: live.bounceRate,
          complaintRate: live.complaintRate,
          providerBalance: balance,
          bounceThreshold: breaker.bounceThreshold,
          complaintThreshold: breaker.complaintThreshold,
          minBalanceThreshold: breaker.minBalanceThreshold,
        });
        return {
          score: health.score,
          label: health.label,
          tripped: breaker.tripped,
          reason: breaker.reason,
          bounceRate: live.bounceRate,
          complaintRate: live.complaintRate,
          bounceThreshold: breaker.bounceThreshold,
          complaintThreshold: breaker.complaintThreshold,
          providerBalance: balance,
          minBalanceThreshold: breaker.minBalanceThreshold,
          currency: stats.currency || dashboard.summary.currency,
          totalSentInWindow: stats.totalSent,
          minSample: env.BREAKER_MIN_SAMPLE,
          plainExplanation: buildBreakerPlainExplanation({
            tripped: breaker.tripped,
            reason: breaker.reason,
            bounceRate: live.bounceRate,
            bounceThreshold: breaker.bounceThreshold,
            complaintRate: live.complaintRate,
            complaintThreshold: breaker.complaintThreshold,
            providerBalance: balance,
            minBalanceThreshold: breaker.minBalanceThreshold,
            totalSent: stats.totalSent,
            minSample: env.BREAKER_MIN_SAMPLE,
          }),
        };
      } catch {
        return null;
      }
    })(),
    execConfig.monthlyBudget && execConfig.monthlyBudget > 0
      ? (async () => {
          const now = new Date();
          const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
          const agg = await prisma.sendLog.aggregate({
            where: {
              OR: [
                { sentAt: { gte: monthStart, lte: now } },
                { sentAt: null, createdAt: { gte: monthStart, lte: now } },
              ],
            },
            _sum: { cost: true },
          });
          return agg._sum.cost ?? 0;
        })()
      : Promise.resolve(0),
  ]);

  const totalSent = dashboard.kpis.totalSent.value;
  const bounced = dashboard.performanceTable.totals.bounced;

  const healthScore = computeDeliverabilityHealthScore({
    totalSent,
    bounced,
    deliveryRate: dashboard.kpis.deliveryRate.value,
    complaintRate: dashboard.kpis.complaintRate.value,
    openRate: dashboard.kpis.openRate.value,
    clickRate: dashboard.kpis.clickRate.value,
    deliveryWebhookAvailable: dashboard.dataQuality.deliveryWebhookAvailable,
    thresholds: execConfig.thresholds,
  });

  const domainHighlights = buildDomainHighlights(dashboard.senderDomains, execConfig.thresholds);
  const campaignHighlights = buildRankedCampaigns(dashboard.performanceTable.rows);
  const alerts = evaluateRisksAndOpportunities({
    dashboard,
    rankedCampaigns: campaignHighlights.topCampaigns,
    flaggedDomains: domainHighlights.flaggedDomains,
    breakerHealth: breakerResult,
    thresholds: execConfig.thresholds,
  });
  const topRisk = alerts.find((a) => a.kind === 'risk') ?? null;

  const listGrowth = buildListGrowthTrend({
    windowStart,
    windowEnd,
    contacts,
    suppressions,
  });

  const budgetPace = computeMonthlyBudgetPace({
    monthlyBudget: execConfig.monthlyBudget,
    currentMonthSpend: monthlySpend,
    currency: dashboard.summary.currency,
  });

  return {
    range: dashboard.range,
    campaignId: dashboard.campaignId,
    freshness: dashboard.freshness,
    dataQuality: dashboard.dataQuality,
    window: dashboard.window,
    thresholds: execConfig.thresholds,
    healthScore,
    headlineKpis: {
      deliveryRate: dashboard.kpis.deliveryRate,
      engagement: {
        openRate: dashboard.kpis.openRate,
        clickRate: dashboard.kpis.clickRate,
      },
      volumeAndCost: {
        totalSent: dashboard.kpis.totalSent,
        totalCost: dashboard.summary.totalCost,
        costPerEmail: dashboard.summary.costPerEmail,
        currency: dashboard.summary.currency,
      },
    },
    topRisk,
    alerts,
    domainHighlights,
    campaignHighlights,
    breakerHealth: breakerResult,
    listGrowth,
    budgetPace,
  };
}
