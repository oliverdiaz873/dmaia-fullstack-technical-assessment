import type { Invoice, Order } from "@prisma/client";

/**
 * Serializadores DTO de pedidos (B6.1). Nunca exponen campos internos:
 * `textHash`, `idempotencyKey`, `parseSource` ni `parsedPayload`.
 */

/** Orden en listados/acciones: sin `rawText` (solo el detalle lo devuelve). */
export function serializeOrderSummary(order: Order) {
  return {
    id: order.id,
    status: order.status,
    warnings: order.warnings,
    clarificationNote: order.clarificationNote,
    createdAt: order.createdAt,
  };
}

/** Orden completa (`GET /api/v1/orders/:id`): incluye `rawText` e `invoiceId`. */
export function serializeOrder(order: Order, invoiceId: string | null = null) {
  return {
    ...serializeOrderSummary(order),
    rawText: order.rawText,
    invoiceId,
  };
}

/** Factura breve anidada en respuestas de pedido (POST/GET order). */
export function serializeInvoiceBrief(invoice: Invoice) {
  return {
    id: invoice.id,
    status: invoice.status,
    number: invoice.number,
    customerNameSnapshot: invoice.customerNameSnapshot,
    taxMode: invoice.taxMode,
    subtotalCents: invoice.subtotalCents,
    itbisCents: invoice.itbisCents,
    totalCents: invoice.totalCents,
    version: invoice.version,
  };
}
