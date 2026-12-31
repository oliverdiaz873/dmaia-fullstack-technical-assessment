import {
  Prisma,
  type AttemptStatus,
  type ExternalAttempt,
  type InvoiceStatus,
  type TaxMode,
} from "@prisma/client";

import { prisma, type DbClient } from "../../lib/prisma.js";
import {
  InvoiceCounterNotInitializedError,
  InvoiceNotFoundError,
  type DuplicateCandidate,
} from "../errors.js";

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

// ---------------------------------------------------------------------------
// Lecturas HTTP (B6.1): listados paginados e historial de intentos.
// ---------------------------------------------------------------------------

export interface ListInvoicesFilter {
  status?: InvoiceStatus;
  limit: number;
  offset: number;
}

/** Columnas del resumen de listado: sin líneas ni campos internos. */
const invoiceSummarySelect = {
  id: true,
  orderId: true,
  number: true,
  status: true,
  customerNameSnapshot: true,
  taxMode: true,
  currency: true,
  subtotalCents: true,
  itbisCents: true,
  totalCents: true,
  version: true,
  confirmedAt: true,
  createdAt: true,
} satisfies Prisma.InvoiceSelect;

export type InvoiceSummaryRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceSummarySelect }>;

/**
 * Listado paginado de facturas (B6.1), opcionalmente filtrado por estado.
 * Orden determinista: `createdAt` descendente con `id` como desempate.
 */
export async function listInvoices(
  filter: ListInvoicesFilter,
  db: DbClient = prisma,
): Promise<InvoiceSummaryRow[]> {
  return db.invoice.findMany({
    where: filter.status === undefined ? {} : { status: filter.status },
    select: invoiceSummarySelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: filter.limit,
    skip: filter.offset,
  });
}

/**
 * Historial completo de intentos de envío de una factura, en orden
 * cronológico (`sentAt` ascendente; `createdAt` como desempate estable).
 */
export async function listAttemptsByInvoice(
  invoiceId: string,
  db: DbClient = prisma,
): Promise<ExternalAttempt[]> {
  return db.externalAttempt.findMany({
    where: { invoiceId },
    orderBy: [{ sentAt: "asc" }, { createdAt: "asc" }],
  });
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
      throw new InvoiceCounterNotInitializedError();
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

// ---------------------------------------------------------------------------
// Envío al servicio externo (B5): bloqueo de fila, intentos y espejos.
// ---------------------------------------------------------------------------

/**
 * Bloquea la fila de la factura hasta el fin de la tx (`SELECT … FOR UPDATE`).
 * Es el punto de serialización de `submitInvoice`: dos envíos concurrentes
 * sobre la misma factura se ordenan aquí y el segundo ve el intento
 * `PENDING` ya confirmado por el primero. Prisma no expone row-lock; la
 * query raw es la vía explícita y única del repo para este fin.
 */
export async function lockInvoiceRow(id: string, db: DbClient): Promise<void> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "invoices" WHERE "id" = ${id} FOR UPDATE`;
  if (rows.length === 0) {
    throw new InvoiceNotFoundError();
  }
}

/** ¿Existe algún intento `PENDING` para la factura? (guarda de PATCH durante envíos.) */
export async function hasPendingAttempt(
  invoiceId: string,
  db: DbClient = prisma,
): Promise<boolean> {
  const pending = await db.externalAttempt.findFirst({
    where: { invoiceId, status: "PENDING" },
    select: { id: true },
  });
  return pending !== null;
}

/** Intento creado por una clave HTTP concreta (alcance por factura). */
export async function findAttemptByClientRequestKey(
  invoiceId: string,
  clientRequestKey: string,
  db: DbClient = prisma,
): Promise<ExternalAttempt | null> {
  return db.externalAttempt.findUnique({
    where: { invoiceId_clientRequestKey: { invoiceId, clientRequestKey } },
  });
}

/** Intento más reciente de la factura (cualquier estado). */
export async function findLatestAttemptForInvoice(
  invoiceId: string,
  db: DbClient = prisma,
): Promise<ExternalAttempt | null> {
  return db.externalAttempt.findFirst({
    where: { invoiceId },
    orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
  });
}

/** Último intento con veredicto `REJECTED`: identifica la operación rechazada. */
export async function findLatestRejectedAttempt(
  invoiceId: string,
  db: DbClient = prisma,
): Promise<ExternalAttempt | null> {
  return db.externalAttempt.findFirst({
    where: { invoiceId, status: "REJECTED" },
    orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
  });
}

/** Claves externas de todos los intentos de la factura (para derivar el ordinal). */
export async function listExternalKeysForInvoice(
  invoiceId: string,
  db: DbClient = prisma,
): Promise<string[]> {
  const rows = await db.externalAttempt.findMany({
    where: { invoiceId },
    select: { externalIdempotencyKey: true },
  });
  return rows.map((row) => row.externalIdempotencyKey);
}

/** Mayor `attemptNumber` persistido para una clave externa (0 si no hay). */
export async function maxAttemptNumberForKey(
  externalIdempotencyKey: string,
  db: DbClient = prisma,
): Promise<number> {
  const agg = await db.externalAttempt.aggregate({
    where: { externalIdempotencyKey },
    _max: { attemptNumber: true },
  });
  return agg._max.attemptNumber ?? 0;
}

export interface CreateAttemptData {
  invoiceId: string;
  externalIdempotencyKey: string;
  attemptNumber: number;
  clientRequestKey: string | null;
  /** SHA-256({invoiceId, expectedVersion}) de la solicitud HTTP. */
  requestHash: string | null;
  /** SHA-256 del contenido externo enviado (sin estado local). */
  payloadHash: string;
}

/** Crea el intento físico en `PENDING` (persistido antes de llamar al servicio). */
export async function createPendingAttempt(
  data: CreateAttemptData,
  db: DbClient = prisma,
): Promise<ExternalAttempt> {
  return db.externalAttempt.create({
    data: { ...data, status: "PENDING" },
  });
}

export interface CloseAttemptData {
  confirmationCode?: string | null;
  rejectionReason?: string | null;
  responseDetail?: string | null;
  responsePayload?: Prisma.InputJsonValue;
}

/**
 * Cierra un intento `PENDING` con su veredicto de transporte/negocio.
 * Condicional por `id + status=PENDING`: solo el primero que llega escribe
 * (`count === 1`); un cierre concurrente (p. ej. reconciliación) obtiene 0
 * y el llamador debe abortar su tx y releer el estado real.
 */
export async function closeAttempt(
  id: string,
  status: Extract<AttemptStatus, "ACCEPTED" | "REJECTED" | "NO_RESPONSE">,
  data: CloseAttemptData,
  db: DbClient = prisma,
): Promise<number> {
  const result = await db.externalAttempt.updateMany({
    where: { id, status: "PENDING" },
    data: {
      status,
      confirmationCode: data.confirmationCode ?? null,
      rejectionReason: data.rejectionReason ?? null,
      responseDetail: data.responseDetail ?? null,
      ...(data.responsePayload !== undefined ? { responsePayload: data.responsePayload } : {}),
      respondedAt: new Date(),
    },
  });
  return result.count;
}

/** `PENDING → ABANDONED` condicional (recuperación: el ledger no conocía la clave). */
export async function abandonPendingAttempt(id: string, db: DbClient = prisma): Promise<number> {
  const result = await db.externalAttempt.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "ABANDONED", respondedAt: new Date() },
  });
  return result.count;
}

export interface SubmissionMirrorData {
  status: InvoiceStatus;
  /** Solo en ACCEPTED: código del intento aceptado (inmutable después). */
  confirmationCode?: string | null;
  /** En REJECTED: motivo; en ACCEPTED se limpia (null). */
  lastRejectionReason?: string | null;
}

/**
 * Espejos de la factura tras un veredicto o una congelación: estado,
 * `confirmationCode`/`lastRejectionReason` y `version++`. El `number` nunca
 * se toca (se conserva para siempre una vez asignado).
 *
 * `bumpVersion` (default `true`) permite congelar sin consumir versión:
 * en la recuperación de un `PENDING` viejo, la tx1 marca
 * `SUBMISSION_UNCERTAIN` con `bumpVersion:false` y el cierre posterior
 * (veredicto, reenvío o `STATE_UNCERTAIN`) aplica el único `version++`
 * de la mutación lógica completa.
 */
export async function updateInvoiceSubmissionMirrors(
  id: string,
  data: SubmissionMirrorData,
  db: DbClient = prisma,
  bumpVersion = true,
): Promise<void> {
  await db.invoice.update({
    where: { id },
    data: {
      status: data.status,
      ...(data.confirmationCode !== undefined ? { confirmationCode: data.confirmationCode } : {}),
      ...(data.lastRejectionReason !== undefined
        ? { lastRejectionReason: data.lastRejectionReason }
        : {}),
      ...(bumpVersion ? { version: { increment: 1 } } : {}),
    },
  });
}
