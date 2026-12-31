import { OrderStatus } from "@prisma/client";
import { z } from "zod";

import { paginationQuerySchema } from "../../lib/http/pagination.js";

/**
 * Schemas HTTP de pedidos (B6.1). Son más estrictos que los de servicio:
 * `.strict()` rechaza cualquier campo no declarado — `parseSource`,
 * `status`, `idempotencyKey` en el body, `taxRateBps`, etc. El cliente no
 * controla el origen del parseo ni el estado interno de la orden.
 */

/** Body de `POST /api/v1/orders`: solo el texto libre del pedido. */
export const createOrderHttpSchema = z
  .object({
    rawText: z.string().trim().min(1).max(2000),
  })
  .strict();

export type CreateOrderHttpInput = z.infer<typeof createOrderHttpSchema>;

/** Query de `GET /api/v1/orders`: filtro por estado + paginación MVP. */
export const listOrdersQuerySchema = paginationQuerySchema
  .extend({
    status: z.nativeEnum(OrderStatus).optional(),
  })
  .strict();

export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
