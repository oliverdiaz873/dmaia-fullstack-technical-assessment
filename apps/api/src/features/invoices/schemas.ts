import { invoiceLineInputSchema, taxModeSchema } from "@dmaia/shared";
import { z } from "zod";

/** Línea de borrador: la del motor monetario (B1) más descripción y orden. */
export const draftLineSchema = invoiceLineInputSchema.extend({
  description: z.string().trim().min(1).max(200),
  sortOrder: z.number().int().min(0).optional(),
});

export type DraftLineInput = z.infer<typeof draftLineSchema>;

/**
 * Arreglo de líneas con `sortOrder` únicos **tras** aplicar el default por
 * índice (el servicio asigna `sortOrder = índice` cuando se omite): un
 * duplicado explícito o una colisión con el default es error de validación
 * controlado (Zod), nunca un `P2002` crudo de la BD.
 */
export const draftLinesArraySchema = z
  .array(draftLineSchema)
  .min(1)
  .max(100)
  .superRefine((lines, ctx) => {
    const resolved = lines.map((line, index) => line.sortOrder ?? index);
    if (new Set(resolved).size !== resolved.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Los sortOrder deben ser únicos por factura",
        path: ["sortOrder"],
      });
    }
  });

/**
 * Entrada para crear un borrador completo (orden + cliente + factura + líneas)
 * en una sola transacción. Nunca incluye totales: los calcula el servidor (B1).
 */
export const createDraftInputSchema = z.object({
  rawText: z.string().trim().min(1).max(2000),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  customerName: z.string().trim().min(1).max(200),
  taxMode: taxModeSchema,
  // Interno del servidor: ningún contrato HTTP debe exponerlo (B6 fijará 1800 bps).
  taxRateBps: z.number().int().min(0).max(10_000).optional(),
  lines: draftLinesArraySchema,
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
  // Interno del servidor: ningún contrato HTTP debe exponerlo (B6 fijará 1800 bps).
  taxRateBps: z.number().int().min(0).max(10_000).optional(),
  lines: draftLinesArraySchema.optional(),
});

export type PatchInvoiceInput = z.infer<typeof patchInvoiceInputSchema>;

/**
 * Entrada de confirmación: `expectedVersion` (lock optimista) y
 * `acknowledgeDuplicate` para aceptar el aviso `POSSIBLE_DUPLICATE`.
 * `idempotencyKey` llega del header HTTP `Idempotency-Key` (opcional en el
 * contrato; el cliente web siempre la envía).
 */
export const confirmInvoiceInputSchema = z.object({
  expectedVersion: z.number().int().min(1),
  acknowledgeDuplicate: z.boolean().optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});

export type ConfirmInvoiceInput = z.infer<typeof confirmInvoiceInputSchema>;

/**
 * Entrada de submit (envío/reintento/recuperación al servicio externo):
 * `expectedVersion` opcional (lock optimista si viene) y `clientRequestKey`
 * (header HTTP `Idempotency-Key`, alcance por factura — ver api-design §submit).
 */
export const submitInvoiceInputSchema = z.object({
  expectedVersion: z.number().int().min(1).optional(),
  clientRequestKey: z.string().trim().min(1).max(128).optional(),
});

export type SubmitInvoiceInput = z.infer<typeof submitInvoiceInputSchema>;
