import { describe, expect, it } from "vitest";

import { normalizeRdAmount, type MoneyParseWarning } from "./normalize-rd-amount.js";

const OK_CASES: Array<{ input: string; cents: number; warnings: MoneyParseWarning[] }> = [
  // Formatos exigidos por el diseño (§8) y literales del set de pruebas.
  { input: "1.500", cents: 150000, warnings: ["AMBIGUOUS_AMOUNT"] },
  { input: "2.500,75", cents: 250075, warnings: [] },
  { input: "325,50", cents: 32550, warnings: [] },
  { input: "325.50", cents: 32550, warnings: [] },
  // Coma de miles (convención RD$/en-US del set): miles sin advertencia (B7.2).
  { input: "1,500", cents: 150000, warnings: [] },
  { input: "4,000", cents: 400000, warnings: [] },
  { input: "5,900", cents: 590000, warnings: [] },
  { input: "1,250", cents: 125000, warnings: [] },
  { input: "1,200", cents: 120000, warnings: [] },
  // Punto + 3 dígitos: el punto también marca decimales ⇒ ambiguo, con advertencia.
  { input: "2.500", cents: 250000, warnings: ["AMBIGUOUS_AMOUNT"] },
  { input: "12,500", cents: 1250000, warnings: [] },
  { input: "12.500", cents: 1250000, warnings: ["AMBIGUOUS_AMOUNT"] },
  { input: "1,500.50", cents: 150050, warnings: [] },
  { input: "1.500,50", cents: 150050, warnings: [] },
  // Miles repetidos, mezclas y enteros.
  { input: "1.500.000", cents: 150000000, warnings: [] },
  { input: "1,500,000", cents: 150000000, warnings: [] },
  { input: "1.234,5", cents: 123450, warnings: [] },
  { input: "1,234.5", cents: 123450, warnings: [] },
  { input: "1500", cents: 150000, warnings: [] },
  { input: "12.5", cents: 1250, warnings: [] },
  { input: "12,5", cents: 1250, warnings: [] },
  { input: "0", cents: 0, warnings: [] },
  { input: "0.50", cents: 50, warnings: [] },
  { input: "0,50", cents: 50, warnings: [] },
  { input: "1234.50", cents: 123450, warnings: [] },
  // Prefijo RD$ y espacios extremos.
  { input: "RD$1,500", cents: 150000, warnings: [] },
  { input: "  325,50  ", cents: 32550, warnings: [] },
  // Límite superior del entero de 32 bits en centavos.
  { input: "21474836.47", cents: 2147483647, warnings: [] },
];

const INVALID_CASES: Array<{ input: string; reason: string }> = [
  { input: "", reason: "EMPTY" },
  { input: "   ", reason: "EMPTY" },
  { input: "RD$", reason: "EMPTY" },
  { input: "-5,00", reason: "NEGATIVE" },
  { input: "-1.500", reason: "NEGATIVE" },
  { input: "abc", reason: "INVALID_FORMAT" },
  { input: "1.5.2.5", reason: "INVALID_FORMAT" },
  { input: "1234.500", reason: "INVALID_FORMAT" },
  { input: "1234,500", reason: "INVALID_FORMAT" },
  { input: "10.1234", reason: "INVALID_FORMAT" },
  { input: "1,2345", reason: "INVALID_FORMAT" },
  { input: "1..500", reason: "INVALID_FORMAT" },
  { input: "1.", reason: "INVALID_FORMAT" },
  { input: ".50", reason: "INVALID_FORMAT" },
  { input: "0500,00", reason: "INVALID_FORMAT" },
  { input: "1.234.56", reason: "INVALID_FORMAT" },
  { input: "9999999999", reason: "OVERFLOW" },
  { input: "21474836.48", reason: "OVERFLOW" },
];

describe("normalizeRdAmount: formatos válidos", () => {
  it.each(OK_CASES)("«$input» → $cents centavos", ({ input, cents, warnings }) => {
    expect(normalizeRdAmount(input)).toEqual({ status: "ok", cents, warnings });
  });
});

describe("normalizeRdAmount: formatos inválidos (sin conversión silenciosa)", () => {
  it.each(INVALID_CASES)("«$input» → inválido ($reason)", ({ input, reason }) => {
    expect(normalizeRdAmount(input)).toEqual({ status: "invalid", reason, warnings: [] });
  });
});
