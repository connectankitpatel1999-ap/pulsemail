import React from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  PageSizeOption,
  buildPaginationButtons,
  paginateArray,
} from '../lib/pagination';

export { buildPaginationButtons, paginateArray };
export type { PageSizeOption };

interface PaginationFooterProps {
  currentPage: number;
  pageSize: PageSizeOption;
  totalItems: number;
  itemCountOnPage: number;
  itemLabel?: string;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: PageSizeOption) => void;
}

export const PaginationFooter: React.FC<PaginationFooterProps> = ({
  currentPage,
  pageSize,
  totalItems,
  itemCountOnPage,
  itemLabel = 'items',
  onPageChange,
  onPageSizeChange,
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = totalItems === 0 ? 0 : Math.min(totalItems, startIndex + Math.max(0, itemCountOnPage) - 1);
  const pageButtons = buildPaginationButtons(safePage, totalPages);

  return (
    <div className="flex flex-col gap-3 border-t border-slate-100 pt-3.5 text-xs text-slate-600 sm:flex-row sm:items-center sm:justify-between">
      <div className="tabular-nums">
        {totalItems === 0 ? (
          `Showing 0 of 0 ${itemLabel}`
        ) : (
          <>
            Showing{' '}
            <strong className="font-semibold text-slate-900">
              {startIndex}–{endIndex}
            </strong>{' '}
            of <strong className="font-semibold text-slate-900">{totalItems}</strong> {itemLabel}
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs text-slate-500">
          Rows
          <div className="relative inline-flex items-center">
            <select
              aria-label={`Rows per page for ${itemLabel}`}
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value) as PageSizeOption)}
              className="h-8 appearance-none rounded-lg border border-slate-200 bg-white pl-2.5 pr-7 text-xs font-medium text-slate-700 focus:border-teal-600 focus:outline-none"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-slate-400" />
          </div>
        </label>

        <nav aria-label={`${itemLabel} pagination`} className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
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
                onClick={() => onPageChange(item)}
                aria-current={item === safePage ? 'page' : undefined}
                className={`h-8 min-w-[32px] rounded-lg px-2 text-xs font-semibold tabular-nums transition ${
                  item === safePage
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
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </nav>
      </div>
    </div>
  );
};
