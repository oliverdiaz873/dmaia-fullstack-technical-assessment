import { describe, expect, it } from "vitest";

import { createOrderHttpSchema, listOrdersQuerySchema } from "./http.schemas.js";

/**
 * Tests unitarios de los schemas HTTP de pedidos (B6.1): `.strict()` debe
 * rechazar campos internos (`parseSource`, `status`, `idempotencyKey`,
 * `taxRateBps`, etc.) que el contrato no expone.
 */
describe("createOrderHttpSchema", () => {
  it("acepta un body válido con solo rawText", () => {
    const parsed = createOrderHttpSchema.parse({
      rawText: "Factúrale a Cliente 2 sillas a RD$1,500",
    });
    expect(parsed.rawText).toContain("sillas");
  });

  it("rechaza rawText vacío, excesivo o no string", () => {
    expect(() => createOrderHttpSchema.parse({ rawText: "" })).toThrow();
    expect(() => createOrderHttpSchema.parse({ rawText: "x".repeat(2001) })).toThrow();
    expect(() => createOrderHttpSchema.parse({ rawText: 42 })).toThrow();
    expect(() => createOrderHttpSchema.parse({})).toThrow();
  });

  it.each([
    "parseSource",
    "status",
    "idempotencyKey",
    "taxRateBps",
    "parsedPayload",
    "textHash",
    "invoice",
  ])("rechaza el campo interno/no declarado: %s", (field) => {
    expect(() =>
      createOrderHttpSchema.parse({ rawText: "texto válido", [field]: "valor" }),
    ).toThrow();
  });
});

describe("listOrdersQuerySchema", () => {
  it("aplica defaults de paginación y acepta status válido", () => {
    expect(listOrdersQuerySchema.parse({ status: "DRAFT_CREATED" })).toEqual({
      limit: 50,
      offset: 0,
      status: "DRAFT_CREATED",
    });
  });

  it("coerce de limit/offset y status opcional", () => {
    expect(listOrdersQuerySchema.parse({ limit: "10", offset: "5" })).toEqual({
      limit: 10,
      offset: 5,
    });
  });

  it("rechaza status fuera del enum y parámetros extra", () => {
    expect(() => listOrdersQuerySchema.parse({ status: "NEEDS_CLARIFICATION" })).not.toThrow();
    expect(() => listOrdersQuerySchema.parse({ status: "ACCEPTED" })).toThrow();
    expect(() => listOrdersQuerySchema.parse({ status: "NOPE" })).toThrow();
    expect(() => listOrdersQuerySchema.parse({ foo: "bar" })).toThrow();
  });
});
