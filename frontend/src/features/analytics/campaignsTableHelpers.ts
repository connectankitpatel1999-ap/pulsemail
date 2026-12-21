export type CampaignTableFilter = 'all' | 'COMPLETED' | 'SENDING' | 'DRAFT' | 'needs_attention';
export type CampaignSortKey = 'date' | 'totalSent' | 'deliveryPct' | 'bouncedPct' | 'openPct';
export type CampaignSortDir = 'desc' | 'asc';

export interface PerformanceRowInput {
  id: string;
  name: string;
  status: string;
  isDirectApi: boolean;
  totalSent: number;
  totalAccepted: number;
  delivered: number;
  bounced: number;
  softBounced: number;
  hardBounced: number;
  uniqueOpens: number;
  uniqueClicks: number;
  totalClicks: number;
  unsubscribes: number;
  spamComplaints: number;
  cost: number;
  currency: string;
}

export interface CampaignMetaInput {
  id: string;
  name: string;
  status: string;
  scheduledAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt?: string | null;
}

export interface EnrichedCampaignRow extends PerformanceRowInput {
  sentDate: string | null;
  sentTimestamp: number;
  deliveryPct: number;
  bouncedPct: number;
  openPct: number;
  clickPct: number;
  needsAttention: boolean;
}

export function resolveCampaignSentDate(meta?: CampaignMetaInput): string | null {
  if (!meta) return null;
  return meta.completedAt || meta.startedAt || meta.scheduledAt || meta.createdAt || null;
}

export function enrichCampaignRows(
  rows: PerformanceRowInput[],
  campaigns: CampaignMetaInput[] = [],
  defaultCurrency = 'INR',
): EnrichedCampaignRow[] {
  const metaById = new Map(campaigns.map((c) => [c.id, c]));
  const seenIds = new Set<string>();

  const toEnriched = (row: PerformanceRowInput, meta?: CampaignMetaInput): EnrichedCampaignRow => {
    const sentDate = resolveCampaignSentDate(meta);
    const parsedTs = sentDate ? Date.parse(sentDate) : NaN;
    const sentTimestamp = Number.isFinite(parsedTs) ? parsedTs : 0;

    const deliveryPct =
      row.totalSent > 0 ? Math.min(100, Math.max(0, (row.delivered / row.totalSent) * 100)) : 0;
    const bouncedPct =
      row.totalSent > 0 ? Math.min(100, Math.max(0, (row.bounced / row.totalSent) * 100)) : 0;

    const engDenom =
      row.delivered > 0
        ? row.delivered
        : row.totalAccepted > 0
          ? row.totalAccepted
          : row.totalSent;

    const openPct =
      engDenom > 0 ? Math.min(100, Math.max(0, (row.uniqueOpens / engDenom) * 100)) : 0;
    const clickPct =
      engDenom > 0 ? Math.min(100, Math.max(0, (row.uniqueClicks / engDenom) * 100)) : 0;

    const needsAttention =
      row.bounced > 0 || row.unsubscribes > 0 || row.spamComplaints > 0;

    return {
      ...row,
      sentDate,
      sentTimestamp,
      deliveryPct,
      bouncedPct,
      openPct,
      clickPct,
      needsAttention,
    };
  };

  const result: EnrichedCampaignRow[] = rows.map((row) => {
    seenIds.add(row.id);
    return toEnriched(row, metaById.get(row.id));
  });

  // Include active Draft / Sending / Scheduled campaigns not yet present in send_logs for the window
  for (const camp of campaigns) {
    if (seenIds.has(camp.id)) continue;
    const st = camp.status.toUpperCase();
    if (st === 'DRAFT' || st === 'SENDING' || st === 'SCHEDULED') {
      seenIds.add(camp.id);
      result.push(
        toEnriched(
          {
            id: camp.id,
            name: camp.name,
            status: camp.status,
            isDirectApi: false,
            totalSent: 0,
            totalAccepted: 0,
            delivered: 0,
            bounced: 0,
            softBounced: 0,
            hardBounced: 0,
            uniqueOpens: 0,
            uniqueClicks: 0,
            totalClicks: 0,
            unsubscribes: 0,
            spamComplaints: 0,
            cost: 0,
            currency: rows[0]?.currency || defaultCurrency,
          },
          camp,
        ),
      );
    }
  }

  return result;
}

export function filterAndSortCampaignRows(
  rows: EnrichedCampaignRow[],
  options: {
    search: string;
    filter: CampaignTableFilter;
    sortKey: CampaignSortKey;
    sortDir: CampaignSortDir;
  },
): EnrichedCampaignRow[] {
  const q = options.search.trim().toLowerCase();

  const filtered = rows.filter((row) => {
    if (q && !row.name.toLowerCase().includes(q)) return false;
    if (options.filter === 'needs_attention') return row.needsAttention;
    if (options.filter !== 'all') {
      return row.status.toUpperCase() === options.filter;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    let cmp = 0;
    switch (options.sortKey) {
      case 'date':
        cmp = a.sentTimestamp - b.sentTimestamp;
        break;
      case 'totalSent':
        cmp = a.totalSent - b.totalSent;
        break;
      case 'deliveryPct':
        cmp = a.deliveryPct - b.deliveryPct;
        break;
      case 'bouncedPct':
        cmp = a.bouncedPct - b.bouncedPct;
        break;
      case 'openPct':
        cmp = a.openPct - b.openPct;
        break;
    }
    if (cmp === 0) {
      // Deterministic tie-breaker: most recent first, then name
      cmp = a.sentTimestamp - b.sentTimestamp;
    }
    return options.sortDir === 'desc' ? -cmp : cmp;
  });
}

export function paginateCampaignRows(
  rows: EnrichedCampaignRow[],
  page: number,
  pageSize: number,
): {
  items: EnrichedCampaignRow[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
} {
  const totalItems = rows.length;
  const safeSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const offset = (currentPage - 1) * safeSize;
  const items = rows.slice(offset, offset + safeSize);

  return {
    items,
    totalItems,
    totalPages,
    currentPage,
    startIndex: totalItems === 0 ? 0 : offset + 1,
    endIndex: Math.min(totalItems, offset + items.length),
  };
}
