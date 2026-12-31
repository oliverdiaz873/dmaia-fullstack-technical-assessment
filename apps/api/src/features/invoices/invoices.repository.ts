import { Prisma, type TaxMode } from "@prisma/client";

import { prisma, type DbClient } from "../../lib/prisma.js";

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

export interface PatchInvoiceData {
  customerId: string;
  customerNameSnapshot: string;
  taxMode: TaxMode;
  taxRateBps: number;
  subtotalCents: number;
  itbisCents: number;
  totalCents: number;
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
