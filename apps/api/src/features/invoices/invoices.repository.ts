import { Prisma, type TaxMode } from "@prisma/client";

import { prisma, type DbClient } from "../../lib/prisma.js";
import type { DuplicateCandidate } from "../errors.js";

export const invoiceInclude = {
  customer: true,
  order: true,
  lines: { orderBy: { sortOrder: "asc" as const } },
} satisfies Prisma.InvoiceInclude;

export type InvoiceWithRelations = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

export interface InvoiceLineData {
  description: string;
  quantity: number;
  unitPriceCents: number;
  discountBps: number;
  lineTotalCents: number;
  sortOrder: number;
}

export interface CreateInvoiceData {
  orderId: string;
  customerId: string;
  customerNameSnapshot: string;
  taxMode: TaxMode;
  taxRateBps: number;
  subtotalCents: number;
  itbisCents: number;
  totalCents: number;
  lines: InvoiceLineData[];
}

/** Crea la factura (siempre `DRAFT`, `number = null`, `version = 1`) con sus líneas. */
export async function createInvoiceWithLines(
  data: CreateInvoiceData,
  db: DbClient = prisma,
): Promise<InvoiceWithRelations> {
  return db.invoice.create({
    data: {
      orderId: data.orderId,
      customerId: data.customerId,
      customerNameSnapshot: data.customerNameSnapshot,
      taxMode: data.taxMode,
      taxRateBps: data.taxRateBps,
      subtotalCents: data.subtotalCents,
      itbisCents: data.itbisCents,
      totalCents: data.totalCents,
      lines: { create: data.lines },
    },
    include: invoiceInclude,
  });
}

export async function findInvoiceByIdWithRelations(
  id: string,
  db: DbClient = prisma,
): Promise<InvoiceWithRelations | null> {
  return db.invoice.findUnique({ where: { id }, include: invoiceInclude });
}

export async function findInvoiceByOrderId(
  orderId: string,
  db: DbClient = prisma,
): Promise<InvoiceWithRelations | null> {
  return db.invoice.findUnique({ where: { orderId }, include: invoiceInclude });
}

/** Busca la factura que tenga persistida esta clave HTTP de confirmación. */
export async function findInvoiceByConfirmationKey(
  confirmationIdempotencyKey: string,
  db: DbClient = prisma,
): Promise<Prisma.InvoiceGetPayload<object> | null> {
  return db.invoice.findUnique({ where: { confirmationIdempotencyKey } });
}

/** Ventana de duplicados: factura numerada confirmada en los últimos 30 días. */
const DUPLICATE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Candidatas de duplicado para el chequeo de confirmación: misma
 * `signatureHash`, otra factura, con número asignado y `confirmedAt` dentro
 * de la ventana de 30 días. Se ejecuta **después** del incremento del
 * contador dentro de la tx, de modo que ve todo lo confirmado y commiteado.
 */
export async function findDuplicateCandidates(
  signatureHash: string,
  excludeInvoiceId: string,
  db: DbClient = prisma,
): Promise<DuplicateCandidate[]> {
  return db.invoice.findMany({
    where: {
      signatureHash,
      id: { not: excludeInvoiceId },
      number: { not: null },
      confirmedAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
    },
    select: {
      id: true,
      number: true,
      customerNameSnapshot: true,
      totalCents: true,
      confirmedAt: true,
    },
    orderBy: { confirmedAt: "desc" },
  });
}

/**
 * Incremento atómico del contador único y devolución del número asignado.
 * Debe llamarse **dentro** de la tx de confirmación: la fila actúa como punto
 * de serialización de todas las confirmaciones y un rollback revierte el
 * incremento (sin huecos por errores). Si la fila `id=1` no existe (seed no
 * aplicado), falla de forma segura y explícita antes de tocar la factura.
 */
export async function incrementInvoiceCounter(db: DbClient): Promise<number> {
  try {
    const counter = await db.invoiceCounter.update({
      where: { id: 1 },
      data: { nextNumber: { increment: 1 } },
    });
    return counter.nextNumber - 1;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      throw new Error("InvoiceCounter no inicializado: falta la fila id=1 (seed de la Etapa 3).");
    }
    throw error;
  }
}

export interface ConfirmInvoiceData {
  number: number;
  signatureHash: string;
  confirmationIdempotencyKey: string | null;
  confirmationRequestHash: string;
  duplicateAcknowledged: boolean;
}

/**
 * Update condicional de confirmación por `id + version esperada + status
 * DRAFT`: solo una escritura concurrente obtiene `count === 1`; la otra
 * aborta su tx (el incremento del contador ya quedó revertido).
 */
export async function conditionalConfirmInvoice(
  id: string,
  expectedVersion: number,
  data: ConfirmInvoiceData,
  db: DbClient = prisma,
): Promise<number> {
  const result = await db.invoice.updateMany({
    where: { id, version: expectedVersion, status: "DRAFT" },
    data: {
      number: data.number,
      status: "CONFIRMED",
      signatureHash: data.signatureHash,
      confirmationIdempotencyKey: data.confirmationIdempotencyKey,
      confirmationRequestHash: data.confirmationRequestHash,
      duplicateAcknowledged: data.duplicateAcknowledged,
      confirmedAt: new Date(),
      version: { increment: 1 },
    },
  });
  return result.count;
}

export interface PatchInvoiceData {
  customerId: string;
  customerNameSnapshot: string;
  taxMode: TaxMode;
  taxRateBps: number;
  subtotalCents: number;
  itbisCents: number;
  totalCents: number;
  /** Recalculada al mutar una factura numerada; `null` en borradores. */
  signatureHash: string | null;
}

/**
 * Update condicional por `id + version esperada + estado editable`
 * (`DRAFT`/`REJECTED`): solo una de dos escrituras concurrentes con la misma
 * versión encuentra `count === 1`; la otra obtiene 0 y debe abortar su tx.
 * El número de factura no se toca aquí (se conserva en correcciones).
 */
export async function conditionalPatchInvoice(
  id: string,
  expectedVersion: number,
  data: PatchInvoiceData,
  db: DbClient = prisma,
): Promise<number> {
  const result = await db.invoice.updateMany({
    where: { id, version: expectedVersion, status: { in: ["DRAFT", "REJECTED"] } },
    data: { ...data, version: { increment: 1 } },
  });
  return result.count;
}

/** Reemplaza todas las líneas de la factura (dentro de la misma tx del PATCH). */
export async function replaceInvoiceLines(
  invoiceId: string,
  lines: InvoiceLineData[],
  db: DbClient = prisma,
): Promise<void> {
  await db.invoiceLine.deleteMany({ where: { invoiceId } });
  await db.invoiceLine.createMany({
    data: lines.map((line) => ({ ...line, invoiceId })),
  });
}
