import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../lib/api/errors";
import { confirmInvoice, getInvoiceDetail, listInvoices, patchInvoice, submitInvoice } from "./api";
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

describe("listInvoices (GET /api/v1/invoices)", () => {
  it("construye la query solo con los parámetros presentes", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ items: [], limit: 20, offset: 40 }),
      }),
    );
    await listInvoices({ status: "ACCEPTED", limit: 20, offset: 40 });
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain("/api/v1/invoices?");
    expect(url).toContain("status=ACCEPTED");
    expect(url).toContain("limit=20");
    expect(url).toContain("offset=40");
  });

  it("sin parámetros no agrega query", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ items: [], limit: 20, offset: 0 }),
      }),
    );
    await listInvoices();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/v1/invoices");
  });
});

describe("confirmInvoice (POST …/confirm)", () => {
  it("envía expectedVersion y la clave por header", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ invoice: { id: "inv-1", number: 7, status: "CONFIRMED" } }),
      }),
    );
    const res = await confirmInvoice("inv-1", { expectedVersion: 3 }, "confirm-key");
    expect(res.invoice.number).toBe(7);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/invoices/inv-1/confirm");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ expectedVersion: 3 });
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe("confirm-key");
  });

  it("el intento reconocido incluye acknowledgeDuplicate:true", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ invoice: { id: "inv-1", number: 8, status: "CONFIRMED" } }),
      }),
    );
    await confirmInvoice(
      "inv-1",
      { expectedVersion: 3, acknowledgeDuplicate: true },
      "confirm-key-2",
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      expectedVersion: 3,
      acknowledgeDuplicate: true,
    });
  });
});

describe("submitInvoice (POST …/submit)", () => {
  it("envía expectedVersion y la clave por header y devuelve attempt+invoiceStatus", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockResolvedValue({
        ok: true,
        status: 201,
        text: async () =>
          JSON.stringify({
            attempt: { id: "a1", status: "ACCEPTED", confirmationCode: "SIM-0007-op1" },
            invoiceStatus: "ACCEPTED",
          }),
      }),
    );
    const res = await submitInvoice("inv-1", { expectedVersion: 4 }, "submit-key");
    expect(res.invoiceStatus).toBe("ACCEPTED");
    expect(res.attempt.confirmationCode).toBe("SIM-0007-op1");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/invoices/inv-1/submit");
    expect(JSON.parse(String(init.body))).toEqual({ expectedVersion: 4 });
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe("submit-key");
  });
});
