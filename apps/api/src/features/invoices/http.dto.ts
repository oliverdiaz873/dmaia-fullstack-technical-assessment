import type { ExternalAttempt, InvoiceLine } from "@prisma/client";
import type { Prisma } from "@prisma/client";

import type { InvoiceWithRelations } from "./invoices.repository.js";
import type { DuplicateCandidate } from "../errors.js";

/**
 * Serializadores DTO de facturas e intentos de envío (B6.1). Nunca exponen
 * campos internos: `customerId`, `taxRateBps`, `signatureHash`,
 * `confirmationRequestHash`, `confirmationIdempotencyKey`,
 * `clientRequestKey`, `requestHash` ni `responsePayload` crudo.
 */

type JsonValue = Prisma.JsonValue;

function asRecord(value: JsonValue | null | undefined): Record<string, JsonValue> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : null;
}

export function serializeInvoiceLine(line: InvoiceLine) {
  return {
    id: line.id,
    description: line.description,
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    discountBps: line.discountBps,
    lineTotalCents: line.lineTotalCents,
    sortOrder: line.sortOrder,
  };
}

/** Resumen para `GET /api/v1/invoices` (sin líneas ni datos internos). */
export function serializeInvoiceSummary(invoice: {
  id: string;
  orderId: string;
  number: number | null;
  status: string;
  customerNameSnapshot: string;
  taxMode: string;
  currency: string;
  subtotalCents: number;
  itbisCents: number;
  totalCents: number;
  version: number;
  confirmedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: invoice.id,
    orderId: invoice.orderId,
    number: invoice.number,
    status: invoice.status,
    customerNameSnapshot: invoice.customerNameSnapshot,
    taxMode: invoice.taxMode,
    currency: invoice.currency,
    subtotalCents: invoice.subtotalCents,
    itbisCents: invoice.itbisCents,
    totalCents: invoice.totalCents,
    version: invoice.version,
    confirmedAt: invoice.confirmedAt,
    createdAt: invoice.createdAt,
  };
}

/** Detalle para `GET /api/v1/invoices/:id` y respuestas de mutación. */
export function serializeInvoiceDetail(invoice: InvoiceWithRelations) {
  return {
    ...serializeInvoiceSummary(invoice),
    confirmationCode: invoice.confirmationCode,
    lastRejectionReason: invoice.lastRejectionReason,
    duplicateAcknowledged: invoice.duplicateAcknowledged,
    updatedAt: invoice.updatedAt,
    lines: invoice.lines.map(serializeInvoiceLine),
  };
}

/** Candidata de duplicado informativa: `{id, number, confirmedAt}` (api-design). */
export function serializePossibleDuplicate(candidate: DuplicateCandidate) {
  return {
    id: candidate.id,
    number: candidate.number,
    confirmedAt: candidate.confirmedAt,
  };
}

/**
 * Intento de envío para `GET …/submissions` y la respuesta de submit.
 * `replayedByExternalService` se deriva de `responsePayload` (interno) sin
 * exponer el payload completo.
 */
export function serializeAttempt(attempt: ExternalAttempt) {
  const payload = asRecord(attempt.responsePayload);
  return {
    id: attempt.id,
    externalIdempotencyKey: attempt.externalIdempotencyKey,
    attemptNumber: attempt.attemptNumber,
    status: attempt.status,
    payloadHash: attempt.payloadHash,
    confirmationCode: attempt.confirmationCode,
    rejectionReason: attempt.rejectionReason,
    responseDetail: attempt.responseDetail,
    replayedByExternalService: payload?.["replayedBySimulator"] === true,
    sentAt: attempt.sentAt,
    respondedAt: attempt.respondedAt,
    createdAt: attempt.createdAt,
  };
}
