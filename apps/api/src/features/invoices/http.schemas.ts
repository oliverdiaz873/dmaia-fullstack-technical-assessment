import { InvoiceStatus } from "@prisma/client";
import { z } from "zod";

import { paginationQuerySchema } from "../../lib/http/pagination.js";
import { draftLinesArraySchema } from "./schemas.js";
import { taxModeSchema } from "@dmaia/shared";

/**
 * Schemas HTTP de facturas (B6.1). Más estrictos que los de servicio:
 * `.strict()` rechaza `taxRateBps` (parámetro interno del servidor, siempre
 * 1800 bps), `parseSource`, estados, `number`, claves de idempotencia en el
 * body (van por header) y cualquier campo no declarado.
 */

/** Body de `PATCH /api/v1/invoices/:id`: sin `taxRateBps` ni claves HTTP. */
export const patchInvoiceHttpSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    customerName: z.string().trim().min(1).max(200).optional(),
    taxMode: taxModeSchema.optional(),
    lines: draftLinesArraySchema.optional(),
  })
  .strict();

export type PatchInvoiceHttpInput = z.infer<typeof patchInvoiceHttpSchema>;

/** Body de `POST /api/v1/invoices/:id/confirm`: la clave va por header. */
export const confirmInvoiceHttpSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    acknowledgeDuplicate: z.boolean().optional(),
  })
  .strict();

export type ConfirmInvoiceHttpInput = z.infer<typeof confirmInvoiceHttpSchema>;

/** Body de `POST /api/v1/invoices/:id/submit`: la clave va por header. */
export const submitInvoiceHttpSchema = z
  .object({
    expectedVersion: z.number().int().min(1).optional(),
  })
  .strict();

export type SubmitInvoiceHttpInput = z.infer<typeof submitInvoiceHttpSchema>;

/** Query de `GET /api/v1/invoices`: filtro por estado + paginación MVP. */
export const listInvoicesQuerySchema = paginationQuerySchema
  .extend({
    status: z.nativeEnum(InvoiceStatus).optional(),
  })
  .strict();

export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;
