import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Search,
} from 'lucide-react';
import type { PerformanceRow } from '../../components/AnalyzeBentoWidgets';
import { StatusBadge } from '../../components/StatusBadge';
import type { Campaign } from '../../types';
import {
  CampaignSortDir,
  CampaignSortKey,
  CampaignTableFilter,
  EnrichedCampaignRow,
  enrichCampaignRows,
  filterAndSortCampaignRows,
  paginateCampaignRows,
} from './campaignsTableHelpers';

function formatCompactPct(val: number): string {
  const rounded = Number(val.toFixed(1));
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function formatSentDate(iso: string | null): string {
  if (!iso) return 'Not sent yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function buildPageButtons(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  if (current > 3) pages.push('ellipsis');
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  for (let p = start; p <= end; p++) pages.push(p);
  if (current < total - 2) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

export const CampaignsPerformanceTab: React.FC<{
  rows: PerformanceRow[];
  campaigns: Campaign[];
  currency: string;
  usesAcceptedFallback: boolean;
  selectedCampaignId: string | null;
  onInspectCampaign?: (row: EnrichedCampaignRow) => void;
}> = ({
  rows,
  campaigns,
  currency,
  usesAcceptedFallback,
  selectedCampaignId,
  onInspectCampaign,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<CampaignTableFilter>('all');
  const [sortKey, setSortKey] = useState<CampaignSortKey>('date');
  const [sortDir, setSortDir] = useState<CampaignSortDir>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<10 | 25 | 50>(10);

  const enrichedRows = useMemo(
    () => enrichCampaignRows(rows, campaigns, currency),
    [rows, campaigns, currency],
  );

  const filteredAndSorted = useMemo(
    () =>
      filterAndSortCampaignRows(enrichedRows, {
        search,
        filter,
        sortKey,
        sortDir,
      }),
    [enrichedRows, search, filter, sortKey, sortDir],
  );

  const pagination = useMemo(
    () => paginateCampaignRows(filteredAndSorted, page, pageSize),
    [filteredAndSorted, page, pageSize],
  );

  const handleSort = (key: CampaignSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
    setPage(1);
  };

  const renderSortIcon = (key: CampaignSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="h-3 w-3 text-slate-400" />;
    }
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-teal-700" />
    ) : (
      <ArrowUp className="h-3 w-3 text-teal-700" />
    );
  };

  const pageButtons = buildPageButtons(pagination.currentPage, pagination.totalPages);

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-900/5">
      {/* Top Toolbar */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Campaign Performance</h2>
          <p className="text-xs text-slate-500">
            Delivery = Delivered ÷ Sent · Opens/Clicks ÷{' '}
            {usesAcceptedFallback ? 'Accepted (Fallback)' : 'Delivered'} · Click any row for full
            breakdown
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search Input */}
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              aria-label="Search campaigns"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search campaigns…"
              className="h-9 w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          {/* Filter Dropdown */}
          <select
            aria-label="Filter campaigns by status or attention"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value as CampaignTableFilter);
              setPage(1);
            }}
            className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
          >
            <option value="all">All Campaigns</option>
            <option value="COMPLETED">Completed</option>
            <option value="SENDING">Sending</option>
            <option value="DRAFT">Draft</option>
            <option value="needs_attention">Needs Attention</option>
          </select>
        </div>
      </div>

      {/* High-Density Comparison Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200/90">
        <table className="min-w-[820px] w-full border-collapse text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => handleSort('date')}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                  title="Sort by sent date (default: Most Recent)"
                >
                  Campaign · Date {renderSortIcon('date')}
                </button>
              </th>
              <th className="px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => handleSort('totalSent')}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  Sent &amp; Cost {renderSortIcon('totalSent')}
                </button>
              </th>
              <th className="w-40 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => handleSort('deliveryPct')}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  Delivered {renderSortIcon('deliveryPct')}
                </button>
              </th>
              <th className="px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => handleSort('bouncedPct')}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  Bounced {renderSortIcon('bouncedPct')}
                </button>
              </th>
              <th className="w-40 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => handleSort('openPct')}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  Opens / Clicks {renderSortIcon('openPct')}
                </button>
              </th>
              <th className="px-4 py-2.5 text-right">Risk (Unsub / Spam)</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 bg-white">
            {pagination.items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">
                  No campaigns match your current search or filter criteria.
                </td>
              </tr>
            ) : (
              pagination.items.map((row) => {
                const isSelected = selectedCampaignId === row.id;
                const hasOpensOrClicks = row.uniqueOpens > 0 || row.uniqueClicks > 0;
                const riskParts: string[] = [];
                if (row.unsubscribes > 0) riskParts.push(`${row.unsubscribes} Unsub`);
                if (row.spamComplaints > 0) riskParts.push(`${row.spamComplaints} Spam`);

                return (
                  <tr
                    key={row.id}
                    tabIndex={0}
                    role="button"
                    onClick={() => onInspectCampaign?.(row)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onInspectCampaign?.(row);
                      }
                    }}
                    className={`h-[52px] cursor-pointer transition hover:bg-teal-50/40 focus:bg-teal-50/50 focus:outline-none ${
                      isSelected ? 'bg-teal-50/60' : ''
                    }`}
                  >
                    {/* 1. Campaign */}
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <span className="max-w-[230px] truncate font-semibold text-slate-900">
                          {row.name}
                        </span>
                        {row.isDirectApi && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            API
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                        <StatusBadge value={row.status} />
                        <span>{formatSentDate(row.sentDate)}</span>
                      </div>
                    </td>

                    {/* 2. Sent & Cost */}
                    <td className="px-3 py-2 tabular-nums">
                      <div className="font-semibold text-slate-900">
                        {row.totalSent.toLocaleString()} sent
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {row.currency} {row.cost.toFixed(2)}
                      </div>
                    </td>

                    {/* 3. Delivered */}
                    <td className="px-3 py-2 tabular-nums">
                      {row.totalSent === 0 ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <div>
                          <div className="text-slate-700">
                            <strong className="font-semibold text-slate-900">
                              {formatCompactPct(row.deliveryPct)}
                            </strong>{' '}
                            <span className="text-slate-500">
                              ({row.delivered.toLocaleString()})
                            </span>
                          </div>
                          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-teal-600 transition-all"
                              style={{ width: `${row.deliveryPct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </td>

                    {/* 4. Bounced */}
                    <td className="px-3 py-2 tabular-nums">
                      {row.bounced > 0 ? (
                        <span className="font-semibold text-amber-700">
                          {formatCompactPct(row.bouncedPct)} ({row.bounced.toLocaleString()})
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    {/* 5. Opens / Clicks */}
                    <td className="px-3 py-2 tabular-nums">
                      {!hasOpensOrClicks ? (
                        <span className="text-slate-400">— / —</span>
                      ) : (
                        <div>
                          <div className="font-semibold text-slate-900">
                            {row.uniqueOpens > 0 ? formatCompactPct(row.openPct) : '—'}{' '}
                            <span className="font-normal text-slate-400">/</span>{' '}
                            {row.uniqueClicks > 0 ? formatCompactPct(row.clickPct) : '—'}
                          </div>
                          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-teal-600 transition-all"
                              style={{ width: `${row.openPct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </td>

                    {/* 6. Risk (Unsub / Spam) */}
                    <td className="px-4 py-2 text-right tabular-nums">
                      {riskParts.length === 0 ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50/80 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          Healthy
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            row.spamComplaints > 0
                              ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                              : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                          }`}
                        >
                          {riskParts.join(' · ')}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-3.5 text-xs text-slate-600 sm:flex-row sm:items-center sm:justify-between">
        <div className="tabular-nums">
          {pagination.totalItems === 0 ? (
            'Showing 0 of 0 campaigns'
          ) : (
            <>
              Showing{' '}
              <strong className="font-semibold text-slate-900">
                {pagination.startIndex}–{pagination.endIndex}
              </strong>{' '}
              of{' '}
              <strong className="font-semibold text-slate-900">{pagination.totalItems}</strong>{' '}
              campaigns
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            Rows
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value) as 10 | 25 | 50);
                setPage(1);
              }}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 focus:border-teal-600 focus:outline-none"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </label>

          <nav aria-label="Campaign pages" className="flex items-center gap-1">
            <button
              type="button"
              disabled={pagination.currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </button>

            {pageButtons.map((item, idx) =>
              item === 'ellipsis' ? (
                <span key={`ell-${idx}`} className="px-1.5 text-slate-400">
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  onClick={() => setPage(item)}
                  aria-current={item === pagination.currentPage ? 'page' : undefined}
                  className={`h-8 min-w-[32px] rounded-lg px-2 text-xs font-semibold tabular-nums transition ${
                    item === pagination.currentPage
                      ? 'bg-teal-600 text-white shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {item}
                </button>
              ),
            )}

            <button
              type="button"
              disabled={pagination.currentPage >= pagination.totalPages}
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </nav>
        </div>
      </div>
    </section>
  );
};
