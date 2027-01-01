import {
  calculateInvoiceTotals,
  normalizeRdAmount,
  type InvoiceTotalsResult,
  type NormalizeRdAmountResult,
  type TaxMode,
} from "@dmaia/shared";

/**
 * Utilidades monetarias del frontend. Los importes viajan y se calculan en
 * centavos enteros; aquí solo se formatean para mostrar y se convierten los
 * precios escritos por la persona a centavos reutilizando el normalizador
 * compartido (misma validación que el parser del servidor). Ningún total
 * mostrado como definitivo sale de aquí: manda la respuesta de la API.
 */

/** Centavos enteros → «RD$1,500.00» (formato determinista, sin depender de ICU). */
export function formatCents(cents: number): string {
  const negative = cents < 0;
  const value = Math.abs(Math.round(cents));
  const intPart = String(Math.floor(value / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decPart = String(value % 100).padStart(2, "0");
  return `${negative ? "-" : ""}RD$${intPart}.${decPart}`;
}

/** Número consecutivo de factura → «0007» (el backend guarda el entero). */
export function formatInvoiceNumber(number: number | null | undefined): string {
  return number == null ? "—" : String(number).padStart(4, "0");
}

/** Centavos → texto editable «1500.00» para los campos de precio. */
export function centsToPriceInput(cents: number): string {
  const safe = Math.max(0, Math.round(cents));
  return `${Math.floor(safe / 100)}.${String(safe % 100).padStart(2, "0")}`;
}

/**
 * Texto de precio («1500», «1,500», «325,50»…) → centavos, con la validación
 * completa del motor compartido (incl. la advertencia `AMBIGUOUS_AMOUNT`
 * solo para punto + 3 dígitos).
 */
export function parsePriceToCents(text: string): NormalizeRdAmountResult {
  return normalizeRdAmount(text);
}

export interface PreviewLine {
  quantity: number;
  unitPriceCents: number;
  discountBps?: number;
}

/**
 * Totales de vista previa mientras se edita (mismo motor que el servidor).
 * Devuelve `null` si las líneas aún no son calculables; el valor definitivo
 * es siempre el que devuelve la API tras guardar.
 */
export function previewTotals(lines: PreviewLine[], taxMode: TaxMode): InvoiceTotalsResult | null {
  try {
    return calculateInvoiceTotals({ taxMode, lines });
  } catch {
    return null;
  }
}
