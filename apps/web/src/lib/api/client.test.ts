import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "./errors";
import { apiRequest } from "./client";

const fetchMock = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function stubFetchOk(body: unknown, status = 200) {
  vi.stubGlobal(
    "fetch",
    fetchMock.mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(body),
    }),
  );
}

describe("apiRequest: éxito", () => {
  it("GET devuelve el JSON tipado sin body ni clave", async () => {
    stubFetchOk({ items: [], limit: 50, offset: 0 });
    const r = await apiRequest<{ items: unknown[] }>("/api/v1/invoices?status=DRAFT");
    expect(r.items).toEqual([]);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBeUndefined();
    expect(new Headers(init.headers).has("Idempotency-Key")).toBe(false);
  });

  it("POST serializa el body como JSON y envía Idempotency-Key por header", async () => {
    stubFetchOk({ ok: true }, 201);
    await apiRequest("/api/v1/orders", {
      method: "POST",
      body: { rawText: "hola" },
      idempotencyKey: "k-123",
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/orders");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ rawText: "hola" });
    const headers = new Headers(init.headers);
    expect(headers.get("Idempotency-Key")).toBe("k-123");
    expect(headers.get("Content-Type")).toContain("application/json");
  });
});

describe("apiRequest: errores del contrato", () => {
  it("traduce el sobre {error:{code,message,details}} a ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: false,
        status: 409,
        text: async () =>
          JSON.stringify({
            error: {
              code: "POSSIBLE_DUPLICATE",
              message:
                "Ya existe una factura confirmada con la misma firma en los últimos 30 días.",
              details: { candidates: [{ id: "i1", number: 1 }] },
            },
          }),
      }),
    );
    const err = await apiRequest("/api/v1/invoices/x/confirm", { method: "POST", body: {} }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: "POSSIBLE_DUPLICATE" });
    expect((err as ApiError).details).toEqual({ candidates: [{ id: "i1", number: 1 }] });
  });

  it("respuesta de error no-JSON cae en INTERNAL_ERROR genérico", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: false,
        status: 502,
        text: async () => "<html>bad gateway",
      }),
    );
    await expect(apiRequest("/api/v1/invoices")).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
      status: 502,
    });
  });

  it("fallo de red se distingue como NETWORK_ERROR (status 0)", async () => {
    vi.stubGlobal("fetch", fetchMock.mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(apiRequest("/api/v1/invoices")).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      status: 0,
    });
  });

  it.each([
    [200, true],
    [502, false],
  ])(
    "si leer el cuerpo falla (status %i), es NETWORK_ERROR y no un error HTTP válido",
    async (status, ok) => {
      vi.stubGlobal(
        "fetch",
        fetchMock.mockResolvedValue({
          ok,
          status,
          text: async () => {
            throw new TypeError("network error reading body");
          },
        }),
      );
      const err = await apiRequest("/api/v1/invoices").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({ code: "NETWORK_ERROR", status: 0 });
    },
  );

  it("protocolo de reintento: tras NETWORK_ERROR al leer el cuerpo, el segundo intento conserva clave y texto", async () => {
    // NewOrderPage retiene la clave exactamente cuando el error es
    // `ApiError` con code NETWORK_ERROR; este test ejerce ese contrato con
    // el cliente real: 1) text() rechaza en un 201 ya procesado por el
    // servidor; 2) el llamante reintenta con la misma clave y cuerpo.
    const body = { rawText: "Factúrale a X 1 caja a RD$100" };
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        text: async () => {
          throw new TypeError("network error reading body");
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ order: { id: "o1" }, invoice: null }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const first = await apiRequest("/api/v1/orders", {
      method: "POST",
      body,
      idempotencyKey: "order-key-1",
    }).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(ApiError);
    expect((first as ApiError).code).toBe("NETWORK_ERROR");

    const second = await apiRequest<{ order: { id: string } }>("/api/v1/orders", {
      method: "POST",
      body,
      idempotencyKey: "order-key-1",
    });
    expect(second.order.id).toBe("o1");

    const headersOf = (call: number) =>
      new Headers((fetchMock.mock.calls[call] as [string, RequestInit])[1].headers);
    expect(headersOf(0).get("Idempotency-Key")).toBe("order-key-1");
    expect(headersOf(1).get("Idempotency-Key")).toBe("order-key-1");
    expect(JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body))).toEqual(
      body,
    );
  });

  it("una respuesta de error HTTP válida (cuerpo legible) no se confunde con fallo de transporte", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: false,
        status: 502,
        text: async () => "<html>bad gateway",
      }),
    );
    await expect(apiRequest("/api/v1/invoices")).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
      status: 502,
    });
  });
});
