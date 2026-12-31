import { createHash } from "node:crypto";

import {
  type Invoice,
  type Order,
  type OrderStatus,
  type ParseSource,
  Prisma,
} from "@prisma/client";

import { isPrismaUniqueViolation, prisma, type DbClient } from "../../lib/prisma.js";
import { IdempotencyKeyReusedError, OrderNotFoundError } from "../errors.js";

/** Texto normalizado para la huella: trim + espacios colapsados + minúsculas. */
export function normalizeOrderText(rawText: string): string {
  return rawText.trim().replace(/\s+/g, " ").toLowerCase();
}

/** SHA-256 hex del texto normalizado (detecta reingresos idénticos, caso 8). */
export function hashOrderText(rawText: string): string {
  return createHash("sha256").update(normalizeOrderText(rawText)).digest("hex");
}

export interface CreateOrderInput {
  rawText: string;
  idempotencyKey?: string;
  /** Por defecto `DRAFT_CREATED`: las órdenes nacen con su clasificación (B3 la producirá). */
  status?: OrderStatus;
  parseSource?: ParseSource;
  parsedPayload?: Prisma.InputJsonValue;
  warnings?: Prisma.InputJsonValue;
  clarificationNote?: string;
}

export interface CreateOrderResult {
  order: Order;
  /** True si la clave HTTP ya existía con el mismo contenido y no se creó nada nuevo. */
  replayed: boolean;
}

function resolveReplay(existing: Order, textHash: string): CreateOrderResult {
  if (existing.textHash !== textHash) {
    throw new IdempotencyKeyReusedError();
  }
  return { order: existing, replayed: true };
}

export async function findOrderByIdempotencyKey(
  idempotencyKey: string,
  db: DbClient = prisma,
): Promise<Order | null> {
  return db.order.findUnique({ where: { idempotencyKey } });
}

export async function findOrderById(id: string, db: DbClient = prisma): Promise<Order> {
  const order = await db.order.findUnique({ where: { id } });
  if (order === null) {
    throw new OrderNotFoundError();
  }
  return order;
}

export type OrderWithInvoice = Order & { invoice: Invoice | null };

/** Orden junto con su factura (única por `orderId`); `null` si no existe. */
export async function findOrderWithInvoice(
  id: string,
  db: DbClient = prisma,
): Promise<OrderWithInvoice | null> {
  return db.order.findUnique({ where: { id }, include: { invoice: true } });
}

export interface ListOrdersPage {
  limit: number;
  offset: number;
}

/**
 * Listado paginado de órdenes (B6.1), opcionalmente filtrado por estado.
 * Orden determinista: `createdAt` descendente con `id` como desempate estable.
 */
export async function listOrdersByStatus(
  status: OrderStatus | undefined,
  page: ListOrdersPage,
  db: DbClient = prisma,
): Promise<Order[]> {
  return db.order.findMany({
    where: status === undefined ? {} : { status },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: page.limit,
    skip: page.offset,
  });
}

/**
 * Crea una orden aplicando la idempotencia HTTP de la clave del cliente:
 * misma clave + mismo contenido ⇒ devuelve la orden original (`replayed`),
 * misma clave + contenido distinto ⇒ `IDEMPOTENCY_KEY_REUSED`; sin clave,
 * cada llamada crea una orden nueva. Ante una carrera concurrente con la
 * misma clave, el `@unique` decide y el perdedor relee la fila ganadora.
 */
export async function createOrder(
  input: CreateOrderInput,
  db: DbClient = prisma,
): Promise<CreateOrderResult> {
  const textHash = hashOrderText(input.rawText);
  const idempotencyKey = input.idempotencyKey ?? null;

  if (idempotencyKey !== null) {
    const existing = await findOrderByIdempotencyKey(idempotencyKey, db);
    if (existing !== null) {
      return resolveReplay(existing, textHash);
    }
  }

  try {
    const order = await db.order.create({
      data: {
        rawText: input.rawText,
        textHash,
        idempotencyKey,
        status: input.status ?? "DRAFT_CREATED",
        parseSource: input.parseSource ?? "SIMULATED",
        parsedPayload: input.parsedPayload,
        warnings: input.warnings,
        clarificationNote: input.clarificationNote,
      },
    });
    return { order, replayed: false };
  } catch (error) {
    if (idempotencyKey === null || !isPrismaUniqueViolation(error)) {
      throw error;
    }
    // Carrera concurrente: releer la ganadora (dentro de una tx abortada
    // esto puede fallar; en ese caso se relanza el error original y quien
    // llama —el servicio— resuelve el replay fuera de la transacción).
    try {
      const existing = await findOrderByIdempotencyKey(idempotencyKey, db);
      if (existing === null) {
        throw error;
      }
      return resolveReplay(existing, textHash);
    } catch (replayError) {
      if (replayError instanceof IdempotencyKeyReusedError) {
        throw replayError;
      }
      throw error;
    }
  }
}
