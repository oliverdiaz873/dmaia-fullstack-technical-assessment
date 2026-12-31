import type { ExternalAttempt, InvoiceLine } from "@prisma/client";
import { describe, expect, it } from "vitest";

import type { InvoiceWithRelations } from "./invoices.repository.js";
import {
  serializeAttempt,
  serializeInvoiceDetail,
  serializeInvoiceSummary,
  serializePossibleDuplicate,
} from "./http.dto.js";

/**
 * Tests unitarios de los serializadores DTO de facturas/intentos (B6.1):
 * campos internos (`customerId`, `taxRateBps`, `signatureHash`,
 * `confirmationRequestHash`, `confirmationIdempotencyKey`, `clientRequestKey`,
 * `requestHash`, `responsePayload`) nunca aparecen en la salida.
 */
const HIDDEN_INVOICE_FIELDS = [
  "customerId",
  "taxRateBps",
  "signatureHash",
  "confirmationRequestHash",
  "confirmationIdempotencyKey",
];
const HIDDEN_ATTEMPT_FIELDS = ["clientRequestKey", "requestHash", "responsePayload"];

function fakeLine(): InvoiceLine {
  return {
    id: "line-1",
    invoiceId: "inv-1",
    description: "sillas",
    quantity: 2,
    unitPriceCents: 150000,
    discountBps: 0,
    lineTotalCents: 300000,
    sortOrder: 0,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function fakeInvoiceWithRelations(): InvoiceWithRelations {
  return {
    id: "inv-1",
    orderId: "ord-1",
    customerId: "cus-secreto",
    customerNameSnapshot: "Cliente",
    number: 3,
    status: "CONFIRMED",
    taxMode: "EXCLUDED",
    taxRateBps: 1800,
    currency: "DOP",
    subtotalCents: 300000,
    itbisCents: 54000,
    totalCents: 354000,
    version: 2,
    confirmationIdempotencyKey: "ck-conf",
    confirmationRequestHash: "hash-conf",
    confirmationCode: null,
    lastRejectionReason: null,
    signatureHash: "firma-secreta",
    duplicateAcknowledged: false,
    confirmedAt: new Date("2026-01-02T00:00:00Z"),
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
    customer: {
      id: "cus-secreto",
      name: "Cliente",
      normalizedName: "cliente",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
    },
    order: {
      id: "ord-1",
      rawText: "texto",
      textHash: "hash",
      idempotencyKey: null,
      status: "DRAFT_CREATED",
      parseSource: "SIMULATED",
      parsedPayload: null,
      warnings: null,
      clarificationNote: null,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
    },
    lines: [fakeLine()],
  } as InvoiceWithRelations;
}

function fakeAttempt(overrides: Partial<ExternalAttempt> = {}): ExternalAttempt {
  return {
    id: "att-1",
    invoiceId: "inv-1",
    externalIdempotencyKey: "ext_0003_op1",
    attemptNumber: 1,
    clientRequestKey: "clave-cliente",
    requestHash: "hash-request",
    status: "ACCEPTED",
    payloadHash: "hash-payload",
    confirmationCode: "SIM-0003-op1",
    rejectionReason: null,
    responseDetail: null,
    responsePayload: { outcome: "ACCEPTED", replayedBySimulator: true },
    sentAt: new Date("2026-01-02T00:00:00Z"),
    respondedAt: new Date("2026-01-02T00:00:01Z"),
    createdAt: new Date("2026-01-02T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:01Z"),
    ...overrides,
  };
}

describe("serializeInvoiceSummary / serializeInvoiceDetail", () => {
  it("el resumen no incluye líneas ni campos internos", () => {
    const dto = serializeInvoiceSummary(fakeInvoiceWithRelations());

    expect(dto).not.toHaveProperty("lines");
    for (const field of HIDDEN_INVOICE_FIELDS) {
      expect(dto).not.toHaveProperty(field);
    }
    expect(dto).toMatchObject({ id: "inv-1", number: 3, status: "CONFIRMED" });
  });

  it("el detalle incluye líneas y veredictos, nunca campos internos", () => {
    const dto = serializeInvoiceDetail(fakeInvoiceWithRelations());

    expect(dto.lines).toHaveLength(1);
    expect(dto.lines[0]).toMatchObject({ description: "sillas", lineTotalCents: 300000 });
    expect(dto.confirmationCode).toBeNull();
    for (const field of HIDDEN_INVOICE_FIELDS) {
      expect(dto).not.toHaveProperty(field);
    }
    // La relación `customer`/`order` completa tampoco se filtra.
    expect(dto).not.toHaveProperty("customer");
    expect(dto).not.toHaveProperty("order");
  });
});

describe("serializePossibleDuplicate", () => {
  it("expone solo {id, number, confirmedAt}", () => {
    const dto = serializePossibleDuplicate({
      id: "inv-9",
      number: 9,
      customerNameSnapshot: "Cliente",
      totalCents: 5000,
      confirmedAt: new Date("2026-01-01T00:00:00Z"),
    });

    expect(dto).toEqual({ id: "inv-9", number: 9, confirmedAt: new Date("2026-01-01T00:00:00Z") });
    expect(dto).not.toHaveProperty("customerNameSnapshot");
    expect(dto).not.toHaveProperty("totalCents");
  });
});

describe("serializeAttempt", () => {
  it("expone el contrato de submissions sin claves ni payload interno", () => {
    const dto = serializeAttempt(fakeAttempt());

    expect(dto).toMatchObject({
      id: "att-1",
      externalIdempotencyKey: "ext_0003_op1",
      attemptNumber: 1,
      status: "ACCEPTED",
      payloadHash: "hash-payload",
      confirmationCode: "SIM-0003-op1",
      replayedByExternalService: true,
    });
    for (const field of HIDDEN_ATTEMPT_FIELDS) {
      expect(dto).not.toHaveProperty(field);
    }
    expect(dto).not.toHaveProperty("invoiceId");
  });

  it("replayedByExternalService es false sin replay del simulador", () => {
    const dto = serializeAttempt(
      fakeAttempt({ responsePayload: { outcome: "ACCEPTED", replayedBySimulator: false } }),
    );
    expect(dto.replayedByExternalService).toBe(false);
  });

  it("responsePayload nulo o no-objeto → replayedByExternalService false", () => {
    expect(serializeAttempt(fakeAttempt({ responsePayload: null })).replayedByExternalService).toBe(
      false,
    );
    expect(
      serializeAttempt(fakeAttempt({ responsePayload: "texto" })).replayedByExternalService,
    ).toBe(false);
  });
});
