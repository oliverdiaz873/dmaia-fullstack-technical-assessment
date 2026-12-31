import { describe, expect, it } from "vitest";

import {
  confirmInvoiceHttpSchema,
  listInvoicesQuerySchema,
  patchInvoiceHttpSchema,
  submitInvoiceHttpSchema,
} from "./http.schemas.js";

const VALID_LINE = {
  description: "sillas",
  quantity: 2,
  unitPriceCents: 150000,
  discountBps: 0,
  sortOrder: 0,
};

/**
 * Tests unitarios de los schemas HTTP de facturas (B6.1): `.strict()` debe
 * rechazar `taxRateBps` (parámetro interno del servidor), estados, `number`,
 * claves de idempotencia en el body y cualquier campo no declarado.
 */
describe("patchInvoiceHttpSchema", () => {
  it("acepta un PATCH válido con expectedVersion y campos parciales", () => {
    const parsed = patchInvoiceHttpSchema.parse({
      expectedVersion: 3,
      customerName: "Ferretería Luna",
      taxMode: "EXCLUDED",
      lines: [VALID_LINE],
    });
    expect(parsed.expectedVersion).toBe(3);
  });

  it("exige expectedVersion", () => {
    expect(() => patchInvoiceHttpSchema.parse({ customerName: "X" })).toThrow();
  });

  it.each([
    "taxRateBps",
    "status",
    "number",
    "signatureHash",
    "confirmationIdempotencyKey",
    "idempotencyKey",
    "clientRequestKey",
    "customerId",
    "parseSource",
  ])("rechaza el campo interno/no declarado: %s", (field) => {
    expect(() => patchInvoiceHttpSchema.parse({ expectedVersion: 1, [field]: "valor" })).toThrow();
  });
});

describe("confirmInvoiceHttpSchema / submitInvoiceHttpSchema", () => {
  it("confirm: expectedVersion obligatoria, acknowledgeDuplicate opcional", () => {
    expect(confirmInvoiceHttpSchema.parse({ expectedVersion: 2 })).toEqual({
      expectedVersion: 2,
    });
    expect(
      confirmInvoiceHttpSchema.parse({ expectedVersion: 2, acknowledgeDuplicate: true }),
    ).toEqual({ expectedVersion: 2, acknowledgeDuplicate: true });
    expect(() => confirmInvoiceHttpSchema.parse({})).toThrow();
  });

  it("confirm rechaza idempotencyKey en el body (va por header)", () => {
    expect(() =>
      confirmInvoiceHttpSchema.parse({ expectedVersion: 1, idempotencyKey: "k" }),
    ).toThrow();
  });

  it("submit: expectedVersion opcional; clientRequestKey va por header", () => {
    expect(submitInvoiceHttpSchema.parse({})).toEqual({});
    expect(submitInvoiceHttpSchema.parse({ expectedVersion: 4 })).toEqual({
      expectedVersion: 4,
    });
    expect(() => submitInvoiceHttpSchema.parse({ clientRequestKey: "k" })).toThrow();
    expect(() => submitInvoiceHttpSchema.parse({ status: "ACCEPTED" })).toThrow();
  });
});

describe("listInvoicesQuerySchema", () => {
  it("defaults de paginación y filtro por estado de factura", () => {
    expect(listInvoicesQuerySchema.parse({ status: "CONFIRMED" })).toEqual({
      limit: 50,
      offset: 0,
      status: "CONFIRMED",
    });
  });

  it("status inválido o parámetros extra → error", () => {
    expect(() => listInvoicesQuerySchema.parse({ status: "DRAFT_CREATED" })).toThrow();
    expect(() => listInvoicesQuerySchema.parse({ limit: "101" })).toThrow();
    expect(() => listInvoicesQuerySchema.parse({ foo: "1" })).toThrow();
  });
});
