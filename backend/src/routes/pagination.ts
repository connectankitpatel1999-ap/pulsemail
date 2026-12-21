import { z } from 'zod';

export const DEFAULT_PAGINATION_LIMIT = 50;

export function pagination(query: unknown, fallback = DEFAULT_PAGINATION_LIMIT) {
  const { cursor, limit } = z.object({
    cursor: z.string().min(1).max(254).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
  }).parse(query);
  const defaultSize = Math.min(500, Math.max(1, Math.floor(fallback)));
  const size = limit ?? defaultSize;
  return {
    size,
    args: {
      take: size + 1,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    },
    finish<T extends { id: string }>(rows: T[]) {
      if (rows.length <= size) return null;
      rows.pop();
      return rows[size - 1].id;
    },
  };
}
