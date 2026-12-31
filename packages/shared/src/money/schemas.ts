import { z } from "zod";

/** Máximo entero de PostgreSQL (`INTEGER`): ningún monto en centavos lo supera. */
export const MAX_CENTS = 2_147_483_647;

/**Cantidad máxima de líneas por factura (misma guarda que el diseño de API). */
export const MAX_INVOICE_LINES = 100;

/**Cantidad máxima por línea (las cantidades son enteras positivas en este MVP). */
export const MAX_QUANTITY = 1_000_000;

export const taxModeSchema = z.enum(["EXCLUDED", "INCLUDED"]);

/** Modo de ITBIS: `EXCLUDED` = «más ITBIS»; `INCLUDED` = «ITBIS incluido». */
export type TaxMode = z.infer<typeof taxModeSchema>;

export const invoiceLineInputSchema = z.object({
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
  unitPriceCents: z.number().int().min(0).max(MAX_CENTS),
  discountBps: z.number().int().min(0).max(10_000).optional(),
});

export type InvoiceLineInput = z.infer<typeof invoiceLineInputSchema>;

export const invoiceTotalsInputSchema = z.object({
  taxMode: taxModeSchema,
  taxRateBps: z.number().int().min(0).max(10_000).optional(),
  lines: z.array(invoiceLineInputSchema).min(1).max(MAX_INVOICE_LINES),
});

export type InvoiceTotalsInput = z.infer<typeof invoiceTotalsInputSchema>;

export const calculatedInvoiceLineSchema = z.object({
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
  unitPriceCents: z.number().int().min(0).max(MAX_CENTS),
  discountBps: z.number().int().min(0).max(10_000),
  lineTotalCents: z.number().int().min(0).max(MAX_CENTS),
});

export type CalculatedInvoiceLine = z.infer<typeof calculatedInvoiceLineSchema>;

export const invoiceTotalsResultSchema = z.object({
  lines: z.array(calculatedInvoiceLineSchema).min(1).max(MAX_INVOICE_LINES),
  subtotalCents: z.number().int().min(0).max(MAX_CENTS),
  itbisCents: z.number().int().min(0).max(MAX_CENTS),
  totalCents: z.number().int().min(0).max(MAX_CENTS),
});

/** Resultado del cálculo: montos siempre en centavos enteros. */
export type InvoiceTotalsResult = z.infer<typeof invoiceTotalsResultSchema>;
