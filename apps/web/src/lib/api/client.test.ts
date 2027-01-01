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
});
