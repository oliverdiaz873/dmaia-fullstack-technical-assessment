import { createHash } from "node:crypto";

import type { TaxMode } from "@prisma/client";

import type { InvoiceWithRelations } from "./invoices.repository.js";

/**
 * Payload canónico enviado al servicio externo: **solo contenido** de la
 * factura (número, cliente, líneas y totales calculados por el servidor).
 * No incluye estado local (`version`, `status`, timestamps): un PATCH que no
 * cambie el contenido produce el mismo `payloadHash`, de modo que un
 * reenvío sin corrección real se detecta como `NO_CORRECTION_MADE`.
 */
export interface SubmissionPayload {
  number: number;
  customerNameSnapshot: string;
  taxMode: TaxMode;
  taxRateBps: number;
  currency: string;
  lines: ReadonlyArray<{
    description: string;
    quantity: number;
    unitPriceCents: number;
    discountBps: number;
    lineTotalCents: number;
  }>;
  subtotalCents: number;
  itbisCents: number;
  totalCents: number;
}

/** Construye el payload canónico desde la factura persistida (líneas por sortOrder). */
export function buildSubmissionPayload(invoice: InvoiceWithRelations): SubmissionPayload {
  if (invoice.number === null) {
    throw new Error("Factura sin número: no se puede construir el payload de envío.");
  }
  const lines = [...invoice.lines]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      discountBps: line.discountBps,
      lineTotalCents: line.lineTotalCents,
    }));
  return {
    number: invoice.number,
    customerNameSnapshot: invoice.customerNameSnapshot,
    taxMode: invoice.taxMode,
    taxRateBps: invoice.taxRateBps,
    currency: invoice.currency,
    lines,
    subtotalCents: invoice.subtotalCents,
    itbisCents: invoice.itbisCents,
    totalCents: invoice.totalCents,
  };
}

/** SHA-256 del payload canónico (serialización JSON determinista). */
export function computeSubmissionPayloadHash(invoice: InvoiceWithRelations): string {
  return createHash("sha256")
    .update(JSON.stringify(buildSubmissionPayload(invoice)))
    .digest("hex");
}
