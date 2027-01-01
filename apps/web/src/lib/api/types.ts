/**
 * Tipos espejo de los DTO HTTP de B6.1–B6.5 (verificados contra los
 * http.dto.ts de cada feature en apps/api y `docs/architecture/api-design.md`).
 * La web no importa los tipos del backend: estos contratos son la frontera.
 * Las fechas llegan como strings ISO (o `null`); los montos, en centavos enteros.
 */

export type OrderStatus =
  "DRAFT_CREATED" | "NEEDS_CLARIFICATION" | "BLOCKED_UNSAFE" | "PARSE_FAILED";

export type InvoiceStatus =
  "DRAFT" | "CONFIRMED" | "SUBMISSION_UNCERTAIN" | "REJECTED" | "ACCEPTED";

export type AttemptStatus = "PENDING" | "ACCEPTED" | "REJECTED" | "NO_RESPONSE" | "ABANDONED";

export type TaxMode = "EXCLUDED" | "INCLUDED";

export interface Paginated<T> {
  items: T[];
  limit: number;
  offset: number;
}

export interface OrderSummary {
  id: string;
  status: OrderStatus;
  warnings: string[];
  clarificationNote: string | null;
  createdAt: string;
}

export interface OrderDetail extends OrderSummary {
  rawText: string;
  invoiceId: string | null;
}

export interface InvoiceSummary {
  id: string;
  orderId: string;
  number: number | null;
  status: InvoiceStatus;
  customerNameSnapshot: string;
  taxMode: TaxMode;
  currency: string;
  subtotalCents: number;
  itbisCents: number;
  totalCents: number;
  version: number;
  confirmedAt: string | null;
  createdAt: string;
}

/** Resumen breve anidado en las respuestas de pedidos. */
export type InvoiceBrief = Pick<
  InvoiceSummary,
  | "id"
  | "status"
  | "number"
  | "customerNameSnapshot"
  | "taxMode"
  | "subtotalCents"
  | "itbisCents"
  | "totalCents"
  | "version"
>;

export interface InvoiceLine {
  id: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  discountBps: number;
  lineTotalCents: number;
  sortOrder: number;
}

export interface InvoiceDetail extends InvoiceSummary {
  confirmationCode: string | null;
  lastRejectionReason: string | null;
  duplicateAcknowledged: boolean;
  updatedAt: string;
  lines: InvoiceLine[];
}

export interface PossibleDuplicate {
  id: string;
  number: number | null;
  confirmedAt: string | null;
}

export interface Attempt {
  id: string;
  externalIdempotencyKey: string;
  attemptNumber: number;
  status: AttemptStatus;
  payloadHash: string;
  confirmationCode: string | null;
  rejectionReason: string | null;
  responseDetail: string | null;
  replayedByExternalService: boolean;
  sentAt: string;
  respondedAt: string | null;
  createdAt: string;
}

/* ---------------- Respuestas de endpoints ---------------- */

export interface CreateOrderResponse {
  order: OrderSummary;
  invoice: InvoiceDetail | null;
}

export interface OrderDetailResponse {
  order: OrderDetail;
  invoice: InvoiceBrief | null;
}

export interface InvoiceDetailResponse {
  invoice: InvoiceDetail;
  possibleDuplicateOf: PossibleDuplicate[];
  attempts: Attempt[];
}

export interface InvoiceResponse {
  invoice: InvoiceDetail;
}

export interface SubmitResponse {
  attempt: Attempt;
  invoiceStatus: InvoiceStatus;
}

export interface SubmissionsResponse {
  items: Attempt[];
}

/** Candidata de duplicado tal como llega en `details.candidates` del 409 (más rica que el DTO). */
export interface DuplicateCandidate {
  id: string;
  number: number | null;
  customerNameSnapshot?: string;
  totalCents?: number;
  confirmedAt?: string | null;
}

/** Línea al guardar (`PATCH`): sin `id` — el servidor reemplaza todas las líneas. */
export interface DraftLineInput {
  description: string;
  quantity: number;
  unitPriceCents: number;
  discountBps?: number;
  sortOrder?: number;
}
