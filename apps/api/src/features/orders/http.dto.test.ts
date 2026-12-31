import type { Invoice, Order } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { serializeInvoiceBrief, serializeOrder, serializeOrderSummary } from "./http.dto.js";

/**
 * Tests unitarios de los serializadores DTO de pedidos (B6.1): los campos
 * internos (`textHash`, `idempotencyKey`, `parseSource`, `parsedPayload`)
 * nunca aparecen en la salida.
 */
const INTERNAL_FIELDS = ["textHash", "idempotencyKey", "parseSource", "parsedPayload"];

function fakeOrder(): Order {
  return {
    id: "ord-1",
    rawText: "texto del pedido",
    textHash: "hash-secreto",
    idempotencyKey: "clave-cliente",
    status: "DRAFT_CREATED",
    parseSource: "SIMULATED",
    parsedPayload: { status: "complete" },
    warnings: ["AMBIGUOUS_AMOUNT"],
    clarificationNote: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function fakeInvoice(): Invoice {
  return {
    id: "inv-1",
    orderId: "ord-1",
    customerId: "cus-1",
    customerNameSnapshot: "Cliente",
    number: null,
    status: "DRAFT",
    taxMode: "EXCLUDED",
    taxRateBps: 1800,
    currency: "DOP",
    subtotalCents: 1000,
    itbisCents: 180,
    totalCents: 1180,
    version: 1,
    confirmationIdempotencyKey: null,
    confirmationRequestHash: null,
    confirmationCode: null,
    lastRejectionReason: null,
    signatureHash: null,
    duplicateAcknowledged: false,
    confirmedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  };
}

describe("serializeOrderSummary / serializeOrder", () => {
  it("resumen no incluye rawText ni campos internos", () => {
    const dto = serializeOrderSummary(fakeOrder());

    expect(dto).not.toHaveProperty("rawText");
    for (const field of INTERNAL_FIELDS) {
      expect(dto).not.toHaveProperty(field);
    }
    expect(dto).toMatchObject({ id: "ord-1", status: "DRAFT_CREATED" });
  });

  it("detalle incluye rawText e invoiceId, sigue ocultando internos", () => {
    const dto = serializeOrder(fakeOrder(), "inv-1");

    expect(dto.rawText).toBe("texto del pedido");
    expect(dto.invoiceId).toBe("inv-1");
    for (const field of INTERNAL_FIELDS) {
      expect(dto).not.toHaveProperty(field);
    }
  });
});

describe("serializeInvoiceBrief", () => {
  it("expone solo campos del contrato y nunca customerId/taxRateBps", () => {
    const dto = serializeInvoiceBrief(fakeInvoice());

    expect(dto).toEqual({
      id: "inv-1",
      status: "DRAFT",
      number: null,
      customerNameSnapshot: "Cliente",
      taxMode: "EXCLUDED",
      subtotalCents: 1000,
      itbisCents: 180,
      totalCents: 1180,
      version: 1,
    });
    expect(dto).not.toHaveProperty("customerId");
    expect(dto).not.toHaveProperty("taxRateBps");
    expect(dto).not.toHaveProperty("signatureHash");
  });
});
