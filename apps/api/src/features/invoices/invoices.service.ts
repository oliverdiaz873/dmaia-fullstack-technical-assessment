import { calculateInvoiceTotals, DEFAULT_TAX_RATE_BPS } from "@dmaia/shared";

import {
  findOrCreateByNormalizedName,
  findCustomerById,
  isCustomerUniqueViolation,
} from "../customers/customers.repository.js";
import {
  IdempotencyKeyReusedError,
  InvoiceImmutableError,
  InvoiceNotEditableError,
  InvoiceNotFoundError,
  OrderWithoutInvoiceError,
  SubmissionInProgressError,
  VersionConflictError,
  type DuplicateCandidate,
} from "../errors.js";
import {
  createOrder,
  findOrderByIdempotencyKey,
  hashOrderText,
} from "../orders/orders.repository.js";
import { isPrismaUniqueViolation, prisma } from "../../lib/prisma.js";
import {
  conditionalPatchInvoice,
  createInvoiceWithLines,
  findDuplicateCandidates,
  findInvoiceByIdWithRelations,
  findInvoiceByOrderId,
  hasPendingAttempt,
  listAttemptsByInvoice,
  listInvoices as listInvoiceRows,
  lockInvoiceRow,
  replaceInvoiceLines,
  type InvoiceLineData,
  type InvoiceSummaryRow,
  type InvoiceWithRelations,
} from "./invoices.repository.js";
import type { ListInvoicesQuery } from "./http.schemas.js";
import type { ExternalAttempt } from "@prisma/client";
import {
  createDraftInputSchema,
  patchInvoiceInputSchema,
  type CreateDraftInput,
  type DraftLineInput,
  type PatchInvoiceInput,
} from "./schemas.js";
import { computeSignatureHash } from "./invoices.signature.js";

/**
 * Reintenta la operación transaccional **una sola vez** solo si falló por la
 * carrera de unicidad del cliente (`normalizedName`): en el segundo intento
 * la fila ya existe y el `find-or-create` la encuentra. Cualquier otro error
 * (incluido un `P2002` de otra entidad) se propaga sin reintentar. En PATCH,
 * el reintento relee el estado/versión actuales, así que si la operación
 * concurrente ganadora ya avanzó la versión, el reintento termina en
 * `VERSION_CONFLICT` limpio.
 */
export async function withCustomerUniqueRetry<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isCustomerUniqueViolation(error)) {
      return operation();
    }
    throw error;
  }
}

export interface CreateDraftResult {
  invoice: InvoiceWithRelations;
  /** True si la clave HTTP de la orden ya existía con el mismo contenido. */
  replayed: boolean;
}

export function toLineData(
  lines: DraftLineInput[],
  calculated: { discountBps: number; lineTotalCents: number }[],
): InvoiceLineData[] {
  return lines.map((line, index) => {
    const computed = calculated[index];
    if (computed === undefined) {
      throw new Error("Línea calculada no encontrada para una línea de entrada.");
    }
    return {
      description: line.description,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      discountBps: computed.discountBps,
      lineTotalCents: computed.lineTotalCents,
      sortOrder: line.sortOrder ?? index,
    };
  });
}

/**
 * Crea orden + cliente + factura borrador + líneas en **una sola
 * transacción**, con los totales calculados exclusivamente en servidor (B1).
 * La factura nace `DRAFT`, `number = null`, `version = 1`. Si la clave HTTP
 * de la orden ya existía con el mismo texto, devuelve la factura original
 * (`replayed: true`) sin crear nada; con texto distinto lanza
 * `IDEMPOTENCY_KEY_REUSED`.
 */
export async function createDraft(input: CreateDraftInput): Promise<CreateDraftResult> {
  const parsed = createDraftInputSchema.parse(input);
  const totals = calculateInvoiceTotals({
    taxMode: parsed.taxMode,
    taxRateBps: parsed.taxRateBps,
    lines: parsed.lines,
  });
  const effectiveTaxRateBps = parsed.taxRateBps ?? DEFAULT_TAX_RATE_BPS;
  const textHash = hashOrderText(parsed.rawText);

  const resolveReplay = async (): Promise<CreateDraftResult | null> => {
    if (parsed.idempotencyKey === undefined) {
      return null;
    }
    const existingOrder = await findOrderByIdempotencyKey(parsed.idempotencyKey);
    if (existingOrder === null) {
      return null;
    }
    if (existingOrder.textHash !== textHash) {
      throw new IdempotencyKeyReusedError();
    }
    const invoice = await findInvoiceByOrderId(existingOrder.id);
    if (invoice === null) {
      // La orden existe (p. ej. NEEDS_CLARIFICATION/BLOCKED_UNSAFE creada por
      // el parser) pero nunca tuvo borrador: error de dominio tipado, no un
      // fallo genérico.
      throw new OrderWithoutInvoiceError();
    }
    return { invoice, replayed: true };
  };

  const replayBefore = await resolveReplay();
  if (replayBefore !== null) {
    return replayBefore;
  }

  const executeCreate = () =>
    prisma.$transaction(async (tx) => {
      const { order } = await createOrder(
        {
          rawText: parsed.rawText,
          idempotencyKey: parsed.idempotencyKey,
          status: "DRAFT_CREATED",
        },
        tx,
      );
      const customer = await findOrCreateByNormalizedName(parsed.customerName, tx);
      const invoice = await createInvoiceWithLines(
        {
          orderId: order.id,
          customerId: customer.id,
          customerNameSnapshot: customer.name,
          taxMode: parsed.taxMode,
          taxRateBps: effectiveTaxRateBps,
          subtotalCents: totals.subtotalCents,
          itbisCents: totals.itbisCents,
          totalCents: totals.totalCents,
          lines: toLineData(parsed.lines, totals.lines),
        },
        tx,
      );
      return { invoice, replayed: false };
    });

  try {
    return await withCustomerUniqueRetry(executeCreate);
  } catch (error) {
    // Carrera concurrente con la misma clave HTTP: la tx perdedora aborta
    // por el @unique; fuera de ella se resuelve el replay/conflicto.
    if (parsed.idempotencyKey !== undefined && isPrismaUniqueViolation(error)) {
      const replay = await resolveReplay();
      if (replay !== null) {
        return replay;
      }
    }
    throw error;
  }
}

export async function getInvoiceById(id: string): Promise<InvoiceWithRelations> {
  const invoice = await findInvoiceByIdWithRelations(id);
  if (invoice === null) {
    throw new InvoiceNotFoundError();
  }
  return invoice;
}

/**
 * Actualiza un borrador (o una factura `REJECTED`) en una sola transacción:
 * guardas por estado, lock optimista por `expectedVersion`, cliente
 * (`customerId` + snapshot a la vez), reemplazo de líneas y totales
 * recalculados en servidor (B1). El `number` asignado no se modifica nunca.
 */
export async function patchInvoice(
  id: string,
  input: PatchInvoiceInput,
): Promise<InvoiceWithRelations> {
  const parsed = patchInvoiceInputSchema.parse(input);

  const executePatch = () =>
    prisma.$transaction(async (tx) => {
      // Mismo lock de fila que submitInvoice: serializa PATCH con los envíos
      // (tx1/tx2) para que el payloadHash del intento nunca quede obsoleto.
      await lockInvoiceRow(id, tx);
      const current = await findInvoiceByIdWithRelations(id, tx);
      if (current === null) {
        throw new InvoiceNotFoundError();
      }
      // Precedencia de guardas: IMMUTABLE (ACCEPTED) → NOT_EDITABLE
      // (CONFIRMED / SUBMISSION_UNCERTAIN) → SUBMISSION_IN_PROGRESS
      // (envío en vuelo) → VERSION_CONFLICT.
      if (current.status === "ACCEPTED") {
        throw new InvoiceImmutableError();
      }
      if (current.status !== "DRAFT" && current.status !== "REJECTED") {
        throw new InvoiceNotEditableError();
      }
      if (await hasPendingAttempt(id, tx)) {
        throw new SubmissionInProgressError();
      }
      if (current.version !== parsed.expectedVersion) {
        throw new VersionConflictError();
      }

      const customer =
        parsed.customerName !== undefined
          ? await findOrCreateByNormalizedName(parsed.customerName, tx)
          : await findCustomerById(current.customerId, tx);
      if (customer === null) {
        throw new Error("Cliente de la factura no encontrado (FK inconsistente).");
      }

      const taxMode = parsed.taxMode ?? current.taxMode;
      const taxRateBps = parsed.taxRateBps ?? current.taxRateBps;
      const lineInputs: DraftLineInput[] =
        parsed.lines ??
        current.lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPriceCents: line.unitPriceCents,
          discountBps: line.discountBps,
          sortOrder: line.sortOrder,
        }));

      const totals = calculateInvoiceTotals({ taxMode, taxRateBps, lines: lineInputs });
      const lineData = toLineData(lineInputs, totals.lines);
      // La firma de duplicados se recalcula en cada mutación de una factura
      // **numerada** (diseño §12.7): en `REJECTED` conserva su número pero la
      // comparación futura usa el contenido corregido. En `DRAFT` queda null.
      const signatureHash =
        current.number === null
          ? null
          : computeSignatureHash({
              customer: { normalizedName: customer.normalizedName },
              taxMode,
              totalCents: totals.totalCents,
              lines: lineData,
            });

      const count = await conditionalPatchInvoice(
        id,
        parsed.expectedVersion,
        {
          customerId: customer.id,
          customerNameSnapshot: customer.name,
          taxMode,
          taxRateBps,
          subtotalCents: totals.subtotalCents,
          itbisCents: totals.itbisCents,
          totalCents: totals.totalCents,
          signatureHash,
        },
        tx,
      );
      if (count !== 1) {
        throw new VersionConflictError();
      }

      await replaceInvoiceLines(id, lineData, tx);

      const updated = await findInvoiceByIdWithRelations(id, tx);
      if (updated === null) {
        throw new Error("Factura no encontrada tras el PATCH (inconsistente).");
      }
      return updated;
    });

  return withCustomerUniqueRetry(executePatch);
}

// ---------------------------------------------------------------------------
// Lecturas HTTP (B6.1): listados, detalle con duplicados e historial.
// ---------------------------------------------------------------------------

/** Listado paginado de facturas, opcionalmente filtrado por estado. */
export async function listInvoices(query: ListInvoicesQuery): Promise<InvoiceSummaryRow[]> {
  return listInvoiceRows({
    status: query.status,
    limit: query.limit,
    offset: query.offset,
  });
}

export interface InvoiceDetailReadModel {
  invoice: InvoiceWithRelations;
  /** Candidatas de duplicado informativas (misma firma, ventana 30 días). */
  possibleDuplicateOf: DuplicateCandidate[];
  /** Historial completo de intentos de envío en orden cronológico. */
  attempts: ExternalAttempt[];
}

/**
 * Detalle de lectura para `GET /api/v1/invoices/:id`: factura con líneas,
 * `possibleDuplicateOf` informativo (solo si la factura tiene firma, es
 * decir, fue confirmada) y el historial de intentos. Sin N+1: dos consultas
 * acotadas además de la lectura principal.
 */
export async function getInvoiceDetail(id: string): Promise<InvoiceDetailReadModel> {
  const invoice = await getInvoiceById(id);
  const [possibleDuplicateOf, attempts] = await Promise.all([
    invoice.signatureHash === null
      ? Promise.resolve([])
      : findDuplicateCandidates(invoice.signatureHash, invoice.id),
    listAttemptsByInvoice(invoice.id),
  ]);
  return { invoice, possibleDuplicateOf, attempts };
}
