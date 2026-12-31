import { createHash } from "node:crypto";

import type { TaxMode } from "@prisma/client";

/**
 * Fuente mínima para la firma de duplicados (diseño §2): cliente normalizado,
 * modo de ITBIS, total y líneas con sus montos calculados. Estructural a
 * propósito: la sirve tanto la factura persistida (con relaciones) como el
 * estado recién calculado en un PATCH, sin acoplarse a Prisma.
 */
export interface SignatureHashSource {
  customer: { normalizedName: string };
  taxMode: TaxMode;
  totalCents: number;
  lines: ReadonlyArray<{
    description: string;
    quantity: number;
    unitPriceCents: number;
    discountBps: number;
    lineTotalCents: number;
    sortOrder: number;
  }>;
}

/**
 * SHA-256 de la firma canónica del contenido de la factura: cliente
 * normalizado + `taxMode` + `totalCents` + líneas ordenadas por `sortOrder`
 * (descripción, cantidad, precio unitario, descuento bps y total de línea).
 * Serialización JSON de arrays (determinista, inmune a separadores dentro de
 * los textos). Se calcula al confirmar y se **recalcula en cada mutación de
 * una factura numerada** (p. ej. PATCH de una `REJECTED`), de modo que la
 * comparación de duplicados siempre usa el contenido vigente (diseño §12.7).
 */
export function computeSignatureHash(source: SignatureHashSource): string {
  const lines = [...source.lines]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((line) => [
      line.description,
      line.quantity,
      line.unitPriceCents,
      line.discountBps,
      line.lineTotalCents,
    ]);
  const canonical = JSON.stringify([
    source.customer.normalizedName,
    source.taxMode,
    source.totalCents,
    lines,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}
