import { z } from "zod";

/**
 * Paginación MVP de los listados B6: `{items, limit, offset}`.
 * `limit` por defecto 50, máximo 100; `offset` ≥ 0. Los valores llegan como
 * strings de query, de ahí `z.coerce`.
 */
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/** Sobre de respuesta paginada: `{items, limit, offset}` (sin `total` en el MVP). */
export function paginatedResponse<TItem>(items: TItem[], page: PaginationQuery) {
  return { items, limit: page.limit, offset: page.offset };
}
