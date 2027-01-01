import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../lib/api/errors";
import { createOrder } from "./api";
import { ORDER_EXAMPLES } from "./examples";

const fetchMock = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("createOrder (POST /api/v1/orders)", () => {
  it("envía {rawText} con Idempotency-Key y devuelve el JSON del servidor", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: true,
        status: 201,
        text: async () =>
          JSON.stringify({
            order: {
              id: "o1",
              status: "DRAFT_CREATED",
              warnings: [],
              clarificationNote: null,
              createdAt: "2027-01-01T00:00:00Z",
            },
            invoice: null,
          }),
      }),
    );
    const res = await createOrder("Factúrale a X 1 caja a RD$100", "order-key-1");
    expect(res.order.id).toBe("o1");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/orders");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ rawText: "Factúrale a X 1 caja a RD$100" });
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe("order-key-1");
  });

  it("propaga el sobre de error como ApiError (sin simular respuestas)", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: false,
        status: 422,
        text: async () =>
          JSON.stringify({
            error: {
              code: "VALIDATION_ERROR",
              message: "La solicitud no superó la validación.",
              details: { issues: [{ path: "rawText", code: "too_small", message: "Requerido" }] },
            },
          }),
      }),
    );
    await expect(createOrder("", "k")).rejects.toBeInstanceOf(ApiError);
    await expect(createOrder("", "k")).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 422,
    });
  });
});

describe("ORDER_EXAMPLES (8 textos literales del set de pruebas)", () => {
  it("hay ocho ejemplos y el Caso 8 repite el texto del Caso 1", () => {
    expect(ORDER_EXAMPLES).toHaveLength(8);
    const byKey = new Map(ORDER_EXAMPLES.map((e) => [e.key, e.text]));
    expect(byKey.get("caso8")).toBe(byKey.get("caso1"));
    expect(byKey.get("caso2")).toContain("RD$5,900");
    expect(byKey.get("caso5")).toContain("RD$325.50");
    expect(byKey.get("caso7")).toContain("10 % de descuento");
  });
});
