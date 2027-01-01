import { describe, expect, it } from "vitest";

import type { CreateOrderResponse, InvoiceDetail, OrderSummary } from "../../lib/api/types";
import { RAW_TEXT_MAX_LENGTH, toOrderResultView, validateRawText } from "./order-result";

const order = (patch: Partial<OrderSummary> = {}): OrderSummary => ({
  id: "ord-1",
  status: "DRAFT_CREATED",
  warnings: [],
  clarificationNote: null,
  createdAt: "2027-01-01T10:00:00Z",
  ...patch,
});

const invoice = (patch: Partial<InvoiceDetail> = {}): InvoiceDetail => ({
  id: "inv-1",
  orderId: "ord-1",
  number: null,
  status: "DRAFT",
  customerNameSnapshot: "Muebles Sol",
  taxMode: "EXCLUDED",
  currency: "DOP",
  subtotalCents: 700000,
  itbisCents: 126000,
  totalCents: 826000,
  version: 1,
  confirmedAt: null,
  createdAt: "2027-01-01T10:00:00Z",
  confirmationCode: null,
  lastRejectionReason: null,
  duplicateAcknowledged: false,
  updatedAt: "2027-01-01T10:00:00Z",
  lines: [
    {
      id: "ln-1",
      description: "sillas",
      quantity: 2,
      unitPriceCents: 150000,
      discountBps: 0,
      lineTotalCents: 300000,
      sortOrder: 0,
    },
  ],
  ...patch,
});

describe("validateRawText (espejo del contrato: trim, 1–2000)", () => {
  it("acepta un pedido y devuelve el texto recortado", () => {
    expect(validateRawText("  Factúrale a Muebles Sol 1 silla a RD$1,500  ")).toEqual({
      ok: true,
      text: "Factúrale a Muebles Sol 1 silla a RD$1,500",
    });
  });

  it.each(["", "   ", "\n\t"])("rechaza vacío o solo espacios (%j)", (input) => {
    const r = validateRawText(input);
    expect(r.ok).toBe(false);
  });

  it("rechaza más de 2000 caracteres tras recortar", () => {
    const long = "x".repeat(RAW_TEXT_MAX_LENGTH + 1);
    expect(validateRawText(long).ok).toBe(false);
    expect(validateRawText("x".repeat(RAW_TEXT_MAX_LENGTH)).ok).toBe(true);
  });
});

describe("toOrderResultView (transformación de la respuesta real)", () => {
  it("con factura → borrador creado con su detalle del servidor", () => {
    const res: CreateOrderResponse = { order: order(), invoice: invoice() };
    const view = toOrderResultView(res);
    expect(view.kind).toBe("draft");
    if (view.kind === "draft") {
      expect(view.invoice.id).toBe("inv-1");
      expect(view.invoice.subtotalCents).toBe(700000);
    }
  });

  it("NEEDS_CLARIFICATION sin factura → aclaración", () => {
    const res: CreateOrderResponse = {
      order: order({
        status: "NEEDS_CLARIFICATION",
        clarificationNote: "¿Qué productos o servicios son y en qué cantidad?",
      }),
      invoice: null,
    };
    expect(toOrderResultView(res).kind).toBe("clarification");
  });

  it("BLOCKED_UNSAFE sin factura → bloqueado", () => {
    const res: CreateOrderResponse = {
      order: order({ status: "BLOCKED_UNSAFE", warnings: ["UNSAFE_INSTRUCTION_IGNORED"] }),
      invoice: null,
    };
    expect(toOrderResultView(res).kind).toBe("blocked");
  });

  it("PARSE_FAILED sin factura → fallo de interpretación", () => {
    const res: CreateOrderResponse = {
      order: order({
        status: "PARSE_FAILED",
        clarificationNote: "No se pudo interpretar el pedido.",
      }),
      invoice: null,
    };
    expect(toOrderResultView(res).kind).toBe("parse-failed");
  });

  it("DRAFT_CREATED sin factura (inesperado) cae en genérico sin inventar borrador", () => {
    const res: CreateOrderResponse = { order: order(), invoice: null };
    expect(toOrderResultView(res).kind).toBe("no-invoice");
  });
});
