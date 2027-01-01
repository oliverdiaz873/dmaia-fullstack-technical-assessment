import type {
  CreateOrderResponse,
  InvoiceDetail,
  OrderStatus,
  OrderSummary,
} from "../../lib/api/types";

/** Límite del contrato para `rawText` (tras recortar espacios). */
export const RAW_TEXT_MAX_LENGTH = 2000;

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  DRAFT_CREATED: "Borrador creado",
  NEEDS_CLARIFICATION: "Necesita aclaración",
  BLOCKED_UNSAFE: "Bloqueado",
  PARSE_FAILED: "No interpretado",
};

export type RawTextValidation = { ok: true; text: string } | { ok: false; message: string };

/** Validación previa espejo del contrato (trim + 1–2000); el servidor manda. */
export function validateRawText(input: string): RawTextValidation {
  const text = input.trim();
  if (text.length === 0) {
    return { ok: false, message: "Escribe un pedido antes de interpretarlo." };
  }
  if (text.length > RAW_TEXT_MAX_LENGTH) {
    return {
      ok: false,
      message: `El pedido supera los ${RAW_TEXT_MAX_LENGTH} caracteres (tiene ${text.length}). Resúmelo y vuelve a intentarlo.`,
    };
  }
  return { ok: true, text };
}

/** Vista de la interpretación derivada exclusivamente de la respuesta real. */
export type OrderResultView =
  | { kind: "draft"; order: OrderSummary; invoice: InvoiceDetail }
  | { kind: "clarification"; order: OrderSummary }
  | { kind: "blocked"; order: OrderSummary }
  | { kind: "parse-failed"; order: OrderSummary }
  | { kind: "no-invoice"; order: OrderSummary };

export function toOrderResultView(res: CreateOrderResponse): OrderResultView {
  if (res.invoice !== null) {
    return { kind: "draft", order: res.order, invoice: res.invoice };
  }
  switch (res.order.status) {
    case "NEEDS_CLARIFICATION":
      return { kind: "clarification", order: res.order };
    case "BLOCKED_UNSAFE":
      return { kind: "blocked", order: res.order };
    case "PARSE_FAILED":
      return { kind: "parse-failed", order: res.order };
    default:
      return { kind: "no-invoice", order: res.order };
  }
}
