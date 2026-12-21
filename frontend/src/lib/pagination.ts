export type PageSizeOption = 10 | 25 | 50;

export function buildPaginationButtons(
  currentPage: number,
  totalPages: number,
): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  if (currentPage > 3) pages.push('ellipsis');
  const start = Math.max(2, currentPage - 1);
  const end = Math.min(totalPages - 1, currentPage + 1);
  for (let p = start; p <= end; p++) pages.push(p);
  if (currentPage < totalPages - 2) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

export function paginateArray<T>(
  items: T[],
  page: number,
  pageSize: number,
): {
  items: T[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
} {
  const totalItems = items.length;
  const safeSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const offset = (currentPage - 1) * safeSize;
  return {
    items: items.slice(offset, offset + safeSize),
    totalItems,
    totalPages,
    currentPage,
  };
}
