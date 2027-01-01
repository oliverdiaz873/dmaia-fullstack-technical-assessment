import { describe, expect, it } from "vitest";

import { formatCents, formatInvoiceNumber, parsePriceToCents, previewTotals } from "./money";

describe("formatCents (centavos enteros → RD$)", () => {
  it.each([
    [826000, "RD$8,260.00"],
    [32550, "RD$325.50"],
    [0, "RD$0.00"],
    [5, "RD$0.05"],
    [100000000, "RD$1,000,000.00"],
    [-12345, "-RD$123.45"],
  ])("%i → %s", (cents, expected) => {
    expect(formatCents(cents)).toBe(expected);
  });
});

describe("formatInvoiceNumber", () => {
  it("rellena a 4 dígitos y crece natural", () => {
    expect(formatInvoiceNumber(1)).toBe("0001");
    expect(formatInvoiceNumber(42)).toBe("0042");
    expect(formatInvoiceNumber(10000)).toBe("10000");
  });

  it("sin número (borrador) muestra guion", () => {
    expect(formatInvoiceNumber(null)).toBe("—");
    expect(formatInvoiceNumber(undefined)).toBe("—");
  });
});

describe("parsePriceToCents (reutiliza el normalizador de @dmaia/shared)", () => {
  it.each([
    ["1500", 150000, []],
    ["1,500", 150000, []],
    ["1.500", 150000, ["AMBIGUOUS_AMOUNT"]],
    ["325,50", 32550, []],
    ["325.50", 32550, []],
    ["2.500,75", 250075, []],
    ["RD$4,000", 400000, []],
  ])("«%s» → %i centavos, warnings %j", (input, cents, warnings) => {
    const r = parsePriceToCents(input);
    expect(r.status).toBe("ok");
    if (r.status === "ok") {
      expect(r.cents).toBe(cents);
      expect(r.warnings).toEqual(warnings);
    }
  });

  it.each(["", "abc", "0500,00", "-5,00", "10.1234", "1234,500"])("«%s» es inválido", (input) => {
    expect(parsePriceToCents(input).status).toBe("invalid");
  });
});

describe("previewTotals (calculateInvoiceTotals de shared, con guarda)", () => {
  it("EXCLUDED suma el 18 %", () => {
    const t = previewTotals(
      [
        { quantity: 2, unitPriceCents: 150000, discountBps: 0 },
        { quantity: 1, unitPriceCents: 400000, discountBps: 0 },
      ],
      "EXCLUDED",
    );
    expect(t).toMatchObject({ subtotalCents: 700000, itbisCents: 126000, totalCents: 826000 });
  });

  it("INCLUDED desglosa la base desde el total con ITBIS", () => {
    const t = previewTotals([{ quantity: 1, unitPriceCents: 590000, discountBps: 0 }], "INCLUDED");
    expect(t).toMatchObject({ subtotalCents: 500000, itbisCents: 90000, totalCents: 590000 });
  });

  it("aplica descuento por línea en bps", () => {
    const t = previewTotals(
      [{ quantity: 1, unitPriceCents: 500000, discountBps: 1000 }],
      "EXCLUDED",
    );
    expect(t).toMatchObject({ subtotalCents: 450000, totalCents: 531000 });
  });

  it("devuelve null con líneas inválidas (sin lanzar)", () => {
    expect(
      previewTotals([{ quantity: 0, unitPriceCents: 100, discountBps: 0 }], "EXCLUDED"),
    ).toBeNull();
    expect(previewTotals([], "EXCLUDED")).toBeNull();
  });
});
