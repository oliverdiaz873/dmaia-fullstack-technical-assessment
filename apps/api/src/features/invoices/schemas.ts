import { invoiceLineInputSchema, taxModeSchema } from "@dmaia/shared";
import { z } from "zod";

/** Línea de borrador: la del motor monetario (B1) más descripción y orden. */
export const draftLineSchema = invoiceLineInputSchema.extend({
  description: z.string().trim().min(1).max(200),
  sortOrder: z.number().int().min(0).optional(),
});

export type DraftLineInput = z.infer<typeof draftLineSchema>;

/**
 * Entrada para crear un borrador completo (orden + cliente + factura + líneas)
 * en una sola transacción. Nunca incluye totales: los calcula el servidor (B1).
 */
export const createDraftInputSchema = z.object({
  rawText: z.string().trim().min(1).max(2000),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  customerName: z.string().trim().min(1).max(200),
  taxMode: taxModeSchema,
  taxRateBps: z.number().int().min(0).max(10_000).optional(),
  lines: z.array(draftLineSchema).min(1).max(100),
});

export type CreateDraftInput = z.infer<typeof createDraftInputSchema>;

/**
 * Entrada de PATCH: `expectedVersion` obligatoria (lock optimista); el resto
 * es parcial — lo omitido conserva el valor actual de la factura.
 */
export const patchInvoiceInputSchema = z.object({
  expectedVersion: z.number().int().min(1),
  customerName: z.string().trim().min(1).max(200).optional(),
  taxMode: taxModeSchema.optional(),
  taxRateBps: z.number().int().min(0).max(10_000).optional(),
  lines: z.array(draftLineSchema).min(1).max(100).optional(),
});

export type PatchInvoiceInput = z.infer<typeof patchInvoiceInputSchema>;
