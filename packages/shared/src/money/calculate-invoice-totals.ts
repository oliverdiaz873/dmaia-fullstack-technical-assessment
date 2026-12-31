import {
  invoiceTotalsInputSchema,
  invoiceTotalsResultSchema,
  type CalculatedInvoiceLine,
  type InvoiceTotalsInput,
  type InvoiceTotalsResult,
} from "./schemas.js";

/** ITBIS por defecto: 18 % expresado en puntos básicos. */
export const DEFAULT_TAX_RATE_BPS = 1800;

/**
 * División con redondeo half-up para enteros no negativos, con BigInt:
 * devuelve ⌊numerador/denominador + 1/2⌋ sin pasar por decimales binarios.
 */
function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  return (2n * numerator + denominator) / (2n * denominator);
}

/**
 * Calcula los totales de una factura en centavos enteros (diseño §3):
 * por línea, `neto = cantidad × precio − descuento` (descuento en bps con
 * redondeo half-up); el ITBIS se redondea half-up **a nivel de factura**.
 * En modo `INCLUDED` los montos de línea ya traen el ITBIS: se desglosa la
 * base dividiendo entre `(10000 + tasa)`. Entradas y resultado se validan
 * con Zod; cualquier desborde del entero de 32 bits hace fallar el cálculo.
 */
export function calculateInvoiceTotals(input: InvoiceTotalsInput): InvoiceTotalsResult {
  const parsed = invoiceTotalsInputSchema.parse(input);
  const taxRateBps = BigInt(parsed.taxRateBps ?? DEFAULT_TAX_RATE_BPS);

  const calculated = parsed.lines.map((line) => {
    const discountBps = BigInt(line.discountBps ?? 0);
    const grossCents = BigInt(line.quantity) * BigInt(line.unitPriceCents);
    const discountCents = roundHalfUpDiv(grossCents * discountBps, 10_000n);
    const lineTotal = grossCents - discountCents;
    const resultLine: CalculatedInvoiceLine = {
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      discountBps: Number(discountBps),
      lineTotalCents: Number(lineTotal),
    };
    return { resultLine, lineTotal };
  });

  const linesSum = calculated.reduce((acc, line) => acc + line.lineTotal, 0n);

  let subtotal: bigint;
  let itbis: bigint;
  let total: bigint;
  if (parsed.taxMode === "EXCLUDED") {
    subtotal = linesSum;
    itbis = roundHalfUpDiv(subtotal * taxRateBps, 10_000n);
    total = subtotal + itbis;
  } else {
    total = linesSum;
    itbis = roundHalfUpDiv(total * taxRateBps, 10_000n + taxRateBps);
    subtotal = total - itbis;
  }

  return invoiceTotalsResultSchema.parse({
    lines: calculated.map((line) => line.resultLine),
    subtotalCents: Number(subtotal),
    itbisCents: Number(itbis),
    totalCents: Number(total),
  });
}
