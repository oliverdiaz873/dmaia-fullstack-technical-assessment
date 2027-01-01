import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../lib/api/errors";
import { getInvoiceDetail, patchInvoice } from "./api";
import type { PatchInvoiceBody } from "./invoice-form";

const fetchMock = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const BODY: PatchInvoiceBody = {
  expectedVersion: 3,
  customerName: "Muebles Sol",
  taxMode: "EXCLUDED",
  lines: [
    { description: "sillas", quantity: 3, unitPriceCents: 150000, discountBps: 0, sortOrder: 0 },
  ],
};

describe("getInvoiceDetail (GET /api/v1/invoices/:id)", () => {
  it("pide el detalle y devuelve invoice + duplicados + intentos", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            invoice: { id: "inv-1", status: "DRAFT", version: 3, lines: [] },
            possibleDuplicateOf: [],
            attempts: [],
          }),
      }),
    );
    const res = await getInvoiceDetail("inv-1");
    expect(res.invoice.id).toBe("inv-1");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/invoices/inv-1");
  });
});

describe("patchInvoice (PATCH /api/v1/invoices/:id)", () => {
  it("envía el cuerpo tal cual (con expectedVersion, sin clave de idempotencia)", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ invoice: { id: "inv-1", version: 4 } }),
      }),
    );
    const res = await patchInvoice("inv-1", BODY);
    expect(res.invoice.version).toBe(4);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/invoices/inv-1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual(BODY);
    expect(new Headers(init.headers).has("Idempotency-Key")).toBe(false);
  });

  it("propaga el 409 VERSION_CONFLICT como ApiError para que la UI ofrezca recargar", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: false,
        status: 409,
        text: async () =>
          JSON.stringify({
            error: {
              code: "VERSION_CONFLICT",
              message: "La versión esperada no coincide con la versión actual.",
            },
          }),
      }),
    );
    await expect(patchInvoice("inv-1", BODY)).rejects.toBeInstanceOf(ApiError);
    await expect(patchInvoice("inv-1", BODY)).rejects.toMatchObject({
      code: "VERSION_CONFLICT",
      status: 409,
    });
  });
});
