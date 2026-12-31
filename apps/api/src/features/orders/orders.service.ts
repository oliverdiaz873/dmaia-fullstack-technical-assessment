import type { Order, Prisma } from "@prisma/client";
import {
  calculateInvoiceTotals,
  DEFAULT_TAX_RATE_BPS,
  type InvoiceTotalsResult,
} from "@dmaia/shared";
import { z } from "zod";

import { parseOrderText } from "../ai-parser/ai-parser.service.js";
import type { CompleteParseResult, ParseOrderResult } from "../ai-parser/ai-parser.schemas.js";
import { findOrCreateByNormalizedName } from "../customers/customers.repository.js";
import { IdempotencyKeyReusedError } from "../errors.js";
import {
  createInvoiceWithLines,
  findInvoiceByOrderId,
  type InvoiceWithRelations,
} from "../invoices/invoices.repository.js";

import { toLineData, withCustomerUniqueRetry } from "../invoices/invoices.service.js";
import { isPrismaUniqueViolation, prisma } from "../../lib/prisma.js";
import {
  createOrder,
  findOrderByIdempotencyKey,
  findOrderWithInvoice,
  hashOrderText,
  listOrdersByStatus,
  type OrderWithInvoice,
} from "./orders.repository.js";
import { OrderNotFoundError } from "../errors.js";
import type { ListOrdersQuery } from "./http.schemas.js";

/**
 * Entrada de la orquestación parser→persistencia (B3.2). Sin endpoints HTTP:
 * la capa de transporte (B6) la invocará con el `rawText` del pedido y la
 * clave de idempotencia del cliente.
 */
export const submitOrderInputSchema = z.object({
  rawText: z.string().trim().min(1).max(2000),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  /** Origen del parseo; el parser determinista actual es `SIMULATED`. */
  parseSource: z.enum(["SIMULATED", "AI_API"]).optional(),
});

export type SubmitOrderInput = z.infer<typeof submitOrderInputSchema>;

export interface SubmitOrderResult {
  order: Order;
  /** Factura borrador solo cuando la orden quedó `DRAFT_CREATED`; si no, `null`. */
  invoice: InvoiceWithRelations | null;
  /** True si la clave ya existía con el mismo texto y se devolvió lo persistido. */
  replayed: boolean;
}

const PARSE_FAILED_NOTE = "No se pudo interpretar el pedido.";

interface OrderFields {
  status: "DRAFT_CREATED" | "NEEDS_CLARIFICATION" | "BLOCKED_UNSAFE" | "PARSE_FAILED";
  parsedPayload?: Prisma.InputJsonValue;
  warnings?: Prisma.InputJsonValue;
  clarificationNote?: string;
}

function fieldsForParseResult(parseResult: ParseOrderResult): OrderFields {
  switch (parseResult.status) {
    case "complete":
      return {
        status: "DRAFT_CREATED",
        parsedPayload: parseResult,
        warnings: parseResult.warnings,
      };
    case "needs_clarification":
      return {
        status: "NEEDS_CLARIFICATION",
        parsedPayload: parseResult,
        warnings: parseResult.warnings,
        clarificationNote: parseResult.questions.join(" "),
      };
    case "blocked_unsafe":
      return {
        status: "BLOCKED_UNSAFE",
        parsedPayload: parseResult,
        warnings: parseResult.warnings,
      };
  }
}

/**
 * Plan de persistencia derivado del parser puro. `complete` además valida la
 * viabilidad de los totales B1 **antes** de abrir la transacción: una salida
 * del parser que viole el contrato monetario (p. ej. cantidad fuera de rango)
 * se clasifica `failed`, nunca produce escrituras parciales.
 */
type ParsePlan =
  | { kind: "failed" }
  | { kind: "simple"; fields: OrderFields }
  | { kind: "complete"; parseResult: CompleteParseResult; totals: InvoiceTotalsResult };

function planFromParseResult(parseResult: ParseOrderResult): ParsePlan {
  if (parseResult.status !== "complete") {
    return { kind: "simple", fields: fieldsForParseResult(parseResult) };
  }
  const totals = calculateInvoiceTotals({
    taxMode: parseResult.taxMode,
    lines: parseResult.lines,
  });
  return { kind: "complete", parseResult, totals };
}

/**
 * Orquesta parser determinista (B3.1, puro) + persistencia (B2):
 * - `complete` ⇒ orden `DRAFT_CREATED` + cliente + factura `DRAFT` + líneas en
 *   **una sola transacción**, totales recalculados en servidor (B1, 1800 bps).
 * - `needs_clarification` ⇒ orden `NEEDS_CLARIFICATION` con `parsedPayload`,
 *   `warnings` y `clarificationNote` (las preguntas), sin cliente ni factura.
 * - `blocked_unsafe` ⇒ orden `BLOCKED_UNSAFE` con la advertencia
 *   `UNSAFE_INSTRUCTION_IGNORED`, sin cliente ni factura.
 * - `parse_failed` (excepción del parser o salida que viola el contrato de
 *   persistencia) ⇒ orden `PARSE_FAILED`, sin escrituras parciales.
 *
 * Idempotencia: misma clave + mismo `rawText` normalizado ⇒ devuelve la orden
 * y la factura persistidas (`replayed: true`), sea cual sea su estado;
 * misma clave + texto distinto ⇒ `IDEMPOTENCY_KEY_REUSED`. La carrera
 * concurrente con la misma clave la resuelve el `@unique` de la clave: el
 * perdedor relee la fila ganadora fuera de su transacción abortada.
 */
export async function submitOrder(input: SubmitOrderInput): Promise<SubmitOrderResult> {
  const parsed = submitOrderInputSchema.parse(input);
  const parseSource = parsed.parseSource ?? "SIMULATED";
  const textHash = hashOrderText(parsed.rawText);

  const resolveReplay = async (): Promise<SubmitOrderResult | null> => {
    if (parsed.idempotencyKey === undefined) {
      return null;
    }
    const existing = await findOrderByIdempotencyKey(parsed.idempotencyKey);
    if (existing === null) {
      return null;
    }
    if (existing.textHash !== textHash) {
      throw new IdempotencyKeyReusedError();
    }
    const invoice = await findInvoiceByOrderId(existing.id);
    return { order: existing, invoice, replayed: true };
  };

  const earlyReplay = await resolveReplay();
  if (earlyReplay !== null) {
    return earlyReplay;
  }

  let plan: ParsePlan;
  try {
    plan = planFromParseResult(parseOrderText(parsed.rawText));
  } catch {
    plan = { kind: "failed" };
  }

  const orderData = (fields: OrderFields) => ({
    rawText: parsed.rawText,
    idempotencyKey: parsed.idempotencyKey,
    status: fields.status,
    parseSource,
    parsedPayload: fields.parsedPayload,
    warnings: fields.warnings,
    clarificationNote: fields.clarificationNote,
  });

  const persistSimple = async (fields: OrderFields): Promise<SubmitOrderResult> => {
    const { order, replayed } = await createOrder(orderData(fields), prisma);
    if (replayed) {
      const invoice = await findInvoiceByOrderId(order.id);
      return { order, invoice, replayed: true };
    }
    return { order, invoice: null, replayed: false };
  };

  if (plan.kind === "failed") {
    return persistSimple({
      status: "PARSE_FAILED",
      clarificationNote: PARSE_FAILED_NOTE,
    });
  }
  if (plan.kind === "simple") {
    return persistSimple(plan.fields);
  }

  // complete: orden + cliente + factura + líneas en una sola transacción.
  const { parseResult, totals } = plan;
  const executeCreate = () =>
    prisma.$transaction(async (tx) => {
      const fields = fieldsForParseResult(parseResult);
      const { order, replayed: orderReplayed } = await createOrder(orderData(fields), tx);
      if (orderReplayed) {
        const invoice = await findInvoiceByOrderId(order.id, tx);
        return { order, invoice, replayed: true };
      }
      const customer = await findOrCreateByNormalizedName(parseResult.customerName, tx);
      const invoice = await createInvoiceWithLines(
        {
          orderId: order.id,
          customerId: customer.id,
          customerNameSnapshot: customer.name,
          taxMode: parseResult.taxMode,
          taxRateBps: DEFAULT_TAX_RATE_BPS,
          subtotalCents: totals.subtotalCents,
          itbisCents: totals.itbisCents,
          totalCents: totals.totalCents,
          lines: toLineData(parseResult.lines, totals.lines),
        },
        tx,
      );
      return { order, invoice, replayed: false };
    });

  try {
    return await withCustomerUniqueRetry(executeCreate);
  } catch (error) {
    // Carrera concurrente con la misma clave: la tx perdedora aborta por el
    // @unique; fuera de ella se resuelve el replay/conflicto.
    if (parsed.idempotencyKey !== undefined && isPrismaUniqueViolation(error)) {
      const replay = await resolveReplay();
      if (replay !== null) {
        return replay;
      }
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Lecturas HTTP (B6.1): listados y detalle. Sin lógica de negocio nueva.
// ---------------------------------------------------------------------------

/** Listado paginado de órdenes, opcionalmente filtrado por estado. */
export async function listOrders(query: ListOrdersQuery): Promise<Order[]> {
  return listOrdersByStatus(query.status, { limit: query.limit, offset: query.offset });
}

/** Orden con su factura (o `null`); `OrderNotFoundError` si no existe. */
export async function getOrderDetail(id: string): Promise<OrderWithInvoice> {
  const order = await findOrderWithInvoice(id);
  if (order === null) {
    throw new OrderNotFoundError();
  }
  return order;
}
