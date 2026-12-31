import { describe, expect, it } from "vitest";

import { calculateInvoiceTotals } from "./calculate-invoice-totals.js";
import type { InvoiceTotalsInput } from "./schemas.js";

function asInput(value: unknown): InvoiceTotalsInput {
  return value as InvoiceTotalsInput;
}

describe("calculateInvoiceTotals: casos del set de pruebas", () => {
  it("caso 1: más ITBIS (7000 / 1260 / 8260)", () => {
    const result = calculateInvoiceTotals({
      taxMode: "EXCLUDED",
      lines: [
        { quantity: 2, unitPriceCents: 150000 },
        { quantity: 1, unitPriceCents: 400000 },
      ],
    });
    expect(result.lines.map((l) => l.lineTotalCents)).toEqual([300000, 400000]);
    expect(result.subtotalCents).toBe(700000);
    expect(result.itbisCents).toBe(126000);
    expect(result.totalCents).toBe(826000);
  });

  it("caso 2: ITBIS incluido (base 5000 / ITBIS 900 / total 5900)", () => {
    const result = calculateInvoiceTotals({
      taxMode: "INCLUDED",
      lines: [{ quantity: 1, unitPriceCents: 590000 }],
    });
    expect(result.subtotalCents).toBe(500000);
    expect(result.itbisCents).toBe(90000);
    expect(result.totalCents).toBe(590000);
  });

  it("caso 5: centavos con decimales (3255 / 585.90 / 3840.90)", () => {
    const result = calculateInvoiceTotals({
      taxMode: "EXCLUDED",
      lines: [{ quantity: 10, unitPriceCents: 32550 }],
    });
    expect(result.subtotalCents).toBe(325500);
    expect(result.itbisCents).toBe(58590);
    expect(result.totalCents).toBe(384090);
  });

  it("caso 6: servicio por horas (3600 / 648 / 4248)", () => {
    const result = calculateInvoiceTotals({
      taxMode: "EXCLUDED",
      lines: [{ quantity: 3, unitPriceCents: 120000 }],
    });
    expect(result.subtotalCents).toBe(360000);
    expect(result.itbisCents).toBe(64800);
    expect(result.totalCents).toBe(424800);
  });

  it("caso 7: descuento 10 % por línea (4500 / 810 / 5310)", () => {
    const result = calculateInvoiceTotals({
      taxMode: "EXCLUDED",
      lines: [{ quantity: 4, unitPriceCents: 125000, discountBps: 1000 }],
    });
    expect(result.lines[0]?.lineTotalCents).toBe(450000);
    expect(result.subtotalCents).toBe(450000);
    expect(result.itbisCents).toBe(81000);
    expect(result.totalCents).toBe(531000);
  });
});

describe("calculateInvoiceTotals: redondeos half-up en enteros", () => {
  it("ITBIS con .5 centavos redondea hacia arriba (22.5 → 23)", () => {
    const result = calculateInvoiceTotals({
      taxMode: "EXCLUDED",
      lines: [{ quantity: 1, unitPriceCents: 125 }],
    });
    expect(result.itbisCents).toBe(23);
    expect(result.totalCents).toBe(148);
  });

  it("descuento con .5 centavos redondea hacia arriba (33.5 → 34)", () => {
    const result = calculateInvoiceTotals({
      taxMode: "EXCLUDED",
      lines: [{ quantity: 1, unitPriceCents: 335, discountBps: 1000 }],
    });
    expect(result.lines[0]?.lineTotalCents).toBe(301);
    expect(result.subtotalCents).toBe(301);
    expect(result.itbisCents).toBe(54);
    expect(result.totalCents).toBe(355);
  });

  it("INCLUDED desglosa con redondeo (total 10001 → ITBIS 1526, base 8475)", () => {
    const result = calculateInvoiceTotals({
      taxMode: "INCLUDED",
      lines: [{ quantity: 1, unitPriceCents: 10001 }],
    });
    expect(result.itbisCents).toBe(1526);
    expect(result.subtotalCents).toBe(8475);
    expect(result.totalCents).toBe(10001);
    expect(result.totalCents).toBe(result.subtotalCents + result.itbisCents);
  });

  it("tasa 0 % elimina el ITBIS en ambos modos", () => {
    const line = { quantity: 2, unitPriceCents: 100050 };
    const excluded = calculateInvoiceTotals({ taxMode: "EXCLUDED", taxRateBps: 0, lines: [line] });
    const included = calculateInvoiceTotals({ taxMode: "INCLUDED", taxRateBps: 0, lines: [line] });
    expect(excluded.itbisCents).toBe(0);
    expect(included.itbisCents).toBe(0);
    expect(included.subtotalCents).toBe(included.totalCents);
  });

  it("línea gratuita (precio 0) es válida y no altera el total", () => {
    const result = calculateInvoiceTotals({
      taxMode: "EXCLUDED",
      lines: [
        { quantity: 2, unitPriceCents: 1000 },
        { quantity: 1, unitPriceCents: 0 },
      ],
    });
    expect(result.subtotalCents).toBe(2000);
    expect(result.itbisCents).toBe(360);
    expect(result.totalCents).toBe(2360);
  });
});

describe("calculateInvoiceTotals: validaciones de entrada/salida", () => {
  it.each([
    ["cantidad cero", { taxMode: "EXCLUDED", lines: [{ quantity: 0, unitPriceCents: 100 }] }],
    [
      "cantidad no entera",
      { taxMode: "EXCLUDED", lines: [{ quantity: 1.5, unitPriceCents: 100 }] },
    ],
    ["precio negativo", { taxMode: "EXCLUDED", lines: [{ quantity: 1, unitPriceCents: -1 }] }],
    [
      "centavos no enteros",
      { taxMode: "EXCLUDED", lines: [{ quantity: 1, unitPriceCents: 10.5 }] },
    ],
    [
      "descuento > 10000 bps",
      { taxMode: "EXCLUDED", lines: [{ quantity: 1, unitPriceCents: 100, discountBps: 10001 }] },
    ],
    [
      "descuento negativo",
      { taxMode: "EXCLUDED", lines: [{ quantity: 1, unitPriceCents: 100, discountBps: -1 }] },
    ],
    ["sin líneas", { taxMode: "EXCLUDED", lines: [] }],
    ["modo fiscal inválido", { taxMode: "OTRO", lines: [{ quantity: 1, unitPriceCents: 100 }] }],
    [
      "tasa ITBIS fuera de rango",
      { taxMode: "EXCLUDED", taxRateBps: 10001, lines: [{ quantity: 1, unitPriceCents: 100 }] },
    ],
  ])("rechaza %s", (_label, input) => {
    expect(() => calculateInvoiceTotals(asInput(input))).toThrow();
  });

  it("rechaza desborde del entero de 32 bits en el resultado", () => {
    expect(() =>
      calculateInvoiceTotals({
        taxMode: "EXCLUDED",
        lines: [{ quantity: 1_000_000, unitPriceCents: 2_147_483_647 }],
      }),
    ).toThrow();
  });
});
