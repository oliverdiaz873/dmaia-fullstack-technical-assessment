import { describe, expect, it } from "vitest";

import type { InvoiceSummary } from "../../lib/api/types";
import { appendInvoicePage, filterLoadedInvoices, isLastPage } from "./list-state";

const inv = (n: number, patch: Partial<InvoiceSummary> = {}): InvoiceSummary => ({
  id: `inv-${n}`,
  orderId: `ord-${n}`,
  number: n,
  status: "DRAFT",
  customerNameSnapshot: `Cliente ${n}`,
  taxMode: "EXCLUDED",
  currency: "DOP",
  subtotalCents: 100000,
  itbisCents: 18000,
  totalCents: 118000,
  version: 1,
  confirmedAt: null,
  createdAt: "2027-01-01T10:00:00Z",
  ...patch,
});

describe("appendInvoicePage", () => {
  it("concatena páginas sin duplicar ids ya cargados", () => {
    const merged = appendInvoicePage([inv(2), inv(1)], [inv(1), inv(3)]);
    expect(merged.map((i) => i.id)).toEqual(["inv-2", "inv-1", "inv-3"]);
  });

  it("con lista vacía devuelve la primera página tal cual", () => {
    expect(appendInvoicePage([], [inv(1)])).toEqual([inv(1)]);
  });
});

describe("isLastPage (sin total en el contrato: página incompleta = fin)", () => {
  it("recibir menos que el límite marca el fin; página llena, no", () => {
    expect(isLastPage(5, 20)).toBe(true);
    expect(isLastPage(0, 20)).toBe(true);
    expect(isLastPage(20, 20)).toBe(false);
  });
});

describe("filterLoadedInvoices (búsqueda local sobre lo cargado)", () => {
  const items = [
    inv(1, { customerNameSnapshot: "Muebles Sol" }),
    inv(2, { customerNameSnapshot: "Ferretería Luna", number: 12 }),
    inv(3, { customerNameSnapshot: "Muebles Andina", number: null }),
  ];

  it("sin búsqueda devuelve todo", () => {
    expect(filterLoadedInvoices(items, "")).toHaveLength(3);
    expect(filterLoadedInvoices(items, "  ")).toHaveLength(3);
  });

  it("filtra por cliente sin distinguir mayúsculas ni espacios extremos", () => {
    expect(filterLoadedInvoices(items, "  muebles ").map((i) => i.id)).toEqual(["inv-1", "inv-3"]);
  });

  it("filtra por número formateado (0001) y conserva los borradores sin número fuera del filtro numérico", () => {
    expect(filterLoadedInvoices(items, "0001").map((i) => i.id)).toEqual(["inv-1"]);
    expect(filterLoadedInvoices(items, "12").map((i) => i.id)).toContain("inv-2");
  });
});
