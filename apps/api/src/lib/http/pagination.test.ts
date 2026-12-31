import { describe, expect, it } from "vitest";

import { paginatedResponse, paginationQuerySchema } from "./pagination.js";

/** Tests unitarios de la paginación MVP `{items, limit, offset}` (B6.1). */
describe("paginationQuerySchema", () => {
  it("sin parámetros → defaults limit=50, offset=0", () => {
    expect(paginationQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
  });

  it("coerce de strings de query", () => {
    expect(paginationQuerySchema.parse({ limit: "10", offset: "20" })).toEqual({
      limit: 10,
      offset: 20,
    });
  });

  it("limit > 100 → error de validación", () => {
    expect(() => paginationQuerySchema.parse({ limit: "101" })).toThrow();
  });

  it("limit < 1 u offset < 0 → error de validación", () => {
    expect(() => paginationQuerySchema.parse({ limit: "0" })).toThrow();
    expect(() => paginationQuerySchema.parse({ offset: "-1" })).toThrow();
  });

  it("limit no numérico → error de validación", () => {
    expect(() => paginationQuerySchema.parse({ limit: "abc" })).toThrow();
  });
});

describe("paginatedResponse", () => {
  it("sobre {items, limit, offset} sin total", () => {
    expect(paginatedResponse([1, 2], { limit: 50, offset: 0 })).toEqual({
      items: [1, 2],
      limit: 50,
      offset: 0,
    });
  });
});
