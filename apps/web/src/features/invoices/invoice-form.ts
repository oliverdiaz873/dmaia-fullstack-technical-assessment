import { parsePriceToCents } from "../../lib/money";
import type { DraftLineInput, InvoiceDetail, TaxMode } from "../../lib/api/types";

/**
 * Estado de formulario del editor de factura y su traducción al contrato
 * `PATCH /api/v1/invoices/:id`. Todo aquí es puro y testeable en node:
 * la página solo orquesta carga, guardado y errores.
 *
 * Claves del contrato que este módulo garantiza:
 * - El cuerpo lleva siempre **todas** las líneas (el servidor las reemplaza).
 * - Nunca viaja el `id` de línea del DTO, ni totales, ni `taxRateBps`.
 * - `sortOrder` es el índice en el arreglo.
 */

export interface InvoiceLineForm {
  /** Clave estable de UI: el `id` de línea del servidor o una clave local nueva. */
  key: string;
  description: string;
  quantityText: string;
  priceText: string;
  discountPercentText: string;
}

export interface InvoiceFormState {
  customerName: string;
  taxMode: TaxMode;
  lines: InvoiceLineForm[];
}

export interface LineFormErrors {
  description?: string;
  quantity?: string;
  price?: string;
  discount?: string;
}

export interface InvoiceFormErrors {
  customer?: string;
  lines?: string;
  lineErrors: LineFormErrors[];
}

/** Límite contractual de líneas por factura (esquema `draftLinesArraySchema`). */
export const MAX_INVOICE_LINES = 100;

/** Mensaje comprensible cuando el cálculo del servidor desborda el entero de 32 bits. */
export const AMOUNT_OVERFLOW_MESSAGE =
  "Los montos calculados superan el límite permitido. Reduce las cantidades o los precios e inténtalo de nuevo.";

export interface ValidationIssueLike {
  path: string;
  code?: string;
  message: string;
}

/**
 * Traduce los `details.issues` de un 422 a errores visibles del formulario.
 * Todo issue recibido queda recogido en algún error visible (campo, línea o
 * general): los de cálculo (`lineTotalCents`, totales) muestran el mensaje
 * de desbordamiento y cualquier ruta desconocida cae en el error general —
 * nunca se descarta un error en silencio.
 */
export function formErrorsFromIssues(
  issues: ValidationIssueLike[],
  lineCount: number,
): InvoiceFormErrors {
  const errors: InvoiceFormErrors = {
    lineErrors: Array.from({ length: lineCount }, () => ({})),
  };
  for (const issue of issues) {
    if (issue.path === "customerName") {
      errors.customer = issue.message;
      continue;
    }
    if (issue.path === "lines") {
      errors.lines = issue.message;
      continue;
    }
    if (
      issue.path === "subtotalCents" ||
      issue.path === "itbisCents" ||
      issue.path === "totalCents"
    ) {
      errors.lines = AMOUNT_OVERFLOW_MESSAGE;
      continue;
    }
    const match = /^lines\.(\d+)\.(.+)$/.exec(issue.path);
    if (match) {
      const index = Number(match[1]);
      const target = errors.lineErrors[index] ?? (errors.lineErrors[index] = {});
      const field = match[2]!;
      if (field === "description") target.description = issue.message;
      else if (field === "quantity") target.quantity = issue.message;
      else if (field === "unitPriceCents") target.price = issue.message;
      else if (field === "discountBps") target.discount = issue.message;
      else if (field === "lineTotalCents") target.price = AMOUNT_OVERFLOW_MESSAGE;
      else errors.lines ??= issue.message;
      continue;
    }
    errors.lines ??= issue.message;
  }
  return errors;
}

export interface PatchInvoiceBody {
  expectedVersion: number;
  customerName: string;
  taxMode: TaxMode;
  lines: DraftLineInput[];
}

export interface ParsedDraftLine {
  description: string;
  quantity: number;
  unitPriceCents: number;
  discountBps: number;
}

export function formFromInvoice(invoice: InvoiceDetail): InvoiceFormState {
  return {
    customerName: invoice.customerNameSnapshot,
    taxMode: invoice.taxMode,
    lines: invoice.lines.map((line) => ({
      key: line.id,
      description: line.description,
      quantityText: String(line.quantity),
      priceText: `${Math.floor(line.unitPriceCents / 100)}.${String(line.unitPriceCents % 100).padStart(2, "0")}`,
      discountPercentText: String(line.discountBps / 100),
    })),
  };
}

export function newLineForm(key: string): InvoiceLineForm {
  return { key, description: "", quantityText: "1", priceText: "0.00", discountPercentText: "0" };
}

function parseQuantity(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= 1 && value <= 1_000_000 ? value : null;
}

/** Porcentaje con hasta 2 decimales → puntos básicos ("" equivale a 0 %). */
function parsePercentToBps(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return 0;
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || "0");
  return bps <= 10_000 ? bps : null;
}

/** Líneas ya parseadas y válidas, o `null` si alguna no se puede interpretar. */
export function parseFormLines(form: InvoiceFormState): ParsedDraftLine[] | null {
  const parsed: ParsedDraftLine[] = [];
  for (const line of form.lines) {
    const price = parsePriceToCents(line.priceText);
    const quantity = parseQuantity(line.quantityText);
    const discountBps = parsePercentToBps(line.discountPercentText);
    const description = line.description.trim();
    if (
      price.status !== "ok" ||
      quantity === null ||
      discountBps === null ||
      description.length === 0
    ) {
      return null;
    }
    parsed.push({ description, quantity, unitPriceCents: price.cents, discountBps });
  }
  return parsed;
}

export function validateInvoiceForm(form: InvoiceFormState): InvoiceFormErrors {
  const errors: InvoiceFormErrors = { lineErrors: form.lines.map(() => ({})) };
  const customer = form.customerName.trim();
  if (customer.length === 0) errors.customer = "El cliente es obligatorio.";
  else if (customer.length > 200) errors.customer = "El cliente supera los 200 caracteres.";

  if (form.lines.length === 0) {
    errors.lines = "Agrega al menos una línea.";
  } else if (form.lines.length > MAX_INVOICE_LINES) {
    errors.lines = `Máximo ${MAX_INVOICE_LINES} líneas por factura (tienes ${form.lines.length}).`;
  }

  form.lines.forEach((line, index) => {
    const lineErrors = errors.lineErrors[index] ?? (errors.lineErrors[index] = {});
    const description = line.description.trim();
    if (description.length === 0) lineErrors.description = "Escribe una descripción.";
    else if (description.length > 200)
      lineErrors.description = "La descripción supera los 200 caracteres.";
    if (parseQuantity(line.quantityText) === null) {
      lineErrors.quantity = "Cantidad entera entre 1 y 1.000.000.";
    }
    if (parsePriceToCents(line.priceText).status !== "ok") {
      lineErrors.price = "Precio válido en RD$ (ej.: 1500.00).";
    }
    if (parsePercentToBps(line.discountPercentText) === null) {
      lineErrors.discount = "Descuento entre 0 % y 100 % (hasta 2 decimales).";
    }
  });

  return errors;
}

export function hasInvoiceFormErrors(errors: InvoiceFormErrors): boolean {
  return Boolean(
    errors.customer ??
    errors.lines ??
    errors.lineErrors.some((line) => Object.values(line).some(Boolean)),
  );
}

/** Cuerpo del `PATCH`: exige un formulario válido (validar antes de llamar). */
export function toPatchBody(expectedVersion: number, form: InvoiceFormState): PatchInvoiceBody {
  const parsed = parseFormLines(form) ?? [];
  return {
    expectedVersion,
    customerName: form.customerName.trim(),
    taxMode: form.taxMode,
    lines: parsed.map((line, index) => ({ ...line, sortOrder: index })),
  };
}

/**
 * ¿Difiere el formulario del último DTO conocido? Comparación semántica
 * (centavos y bps ya parseados): reformatear un precio sin cambiar el monto
 * no cuenta. Un campo no interpretable cuenta como cambio, para que
 * «Guardar» pueda mostrar su error de validación.
 */
export function isInvoiceFormDirty(invoice: InvoiceDetail, form: InvoiceFormState): boolean {
  if (
    form.customerName.trim() !== invoice.customerNameSnapshot ||
    form.taxMode !== invoice.taxMode
  ) {
    return true;
  }
  const parsed = parseFormLines(form);
  if (parsed === null || parsed.length !== invoice.lines.length) return true;
  return parsed.some((line, index) => {
    const current = invoice.lines[index]!;
    return (
      line.description !== current.description ||
      line.quantity !== current.quantity ||
      line.unitPriceCents !== current.unitPriceCents ||
      line.discountBps !== current.discountBps
    );
  });
}
