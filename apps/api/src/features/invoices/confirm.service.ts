import { createHash } from "node:crypto";

import {
  IdempotencyKeyReusedError,
  InvalidStateError,
  InvoiceNotFoundError,
  PossibleDuplicateError,
  ValidationError,
  VersionConflictError,
} from "../errors.js";
import { isPrismaUniqueViolation, prisma } from "../../lib/prisma.js";
import {
  conditionalConfirmInvoice,
  findDuplicateCandidates,
  findInvoiceByConfirmationKey,
  findInvoiceByIdWithRelations,
  incrementInvoiceCounter,
  type InvoiceWithRelations,
} from "./invoices.repository.js";
import { computeSignatureHash } from "./invoices.signature.js";
import { confirmInvoiceInputSchema, type ConfirmInvoiceInput } from "./schemas.js";

export interface ConfirmInvoiceResult {
  invoice: InvoiceWithRelations;
  /** True si la clave HTTP ya existía con el mismo payload: no se creó nada nuevo. */
  replayed: boolean;
}

/**
 * Huella del request de confirmación (diseño §2): `invoiceId` + versión
 * esperada + `acknowledgeDuplicate` + `signatureHash` del contenido vigente.
 * Incluir `invoiceId` garantiza que una clave de idempotencia jamás pueda
 * reproducir el resultado de otra factura.
 */
function hashConfirmationRequest(parts: {
  invoiceId: string;
  expectedVersion: number;
  acknowledgeDuplicate: boolean;
  signatureHash: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        parts.invoiceId,
        parts.expectedVersion,
        parts.acknowledgeDuplicate,
        parts.signatureHash,
      ]),
    )
    .digest("hex");
}

/**
 * Confirma un borrador: asigna el número consecutivo **una sola vez** y pasa
 * la factura a `CONFIRMED` en una sola transacción (diseño §4 y §7).
 *
 * Orden dentro de la tx: guardas (estado/versión/completitud) → incremento
 * atómico del `InvoiceCounter` (punto de serialización de todas las
 * confirmaciones; un rollback lo revierte, sin huecos) → chequeo de
 * duplicados por `signatureHash` en ventana de 30 días (ya ve todo lo
 * confirmado y commiteado) → update condicional a `CONFIRMED`.
 *
 * `POSSIBLE_DUPLICATE` no consume número ni persiste la clave HTTP: el
 * reintento con `acknowledgeDuplicate: true` funciona con la misma clave o
 * con una nueva. Replay: misma clave + mismo `confirmationRequestHash` →
 * devuelve la factura tal cual; clave distinta en uso →
 * `IDEMPOTENCY_KEY_REUSED`; la carrera concurrente la resuelven el `@unique`
 * de la clave y el update condicional.
 */
export async function confirmInvoice(
  invoiceId: string,
  input: ConfirmInvoiceInput,
): Promise<ConfirmInvoiceResult> {
  const parsed = confirmInvoiceInputSchema.parse(input);
  const acknowledgeDuplicate = parsed.acknowledgeDuplicate ?? false;

  const requestHashFor = (signatureHash: string) =>
    hashConfirmationRequest({
      invoiceId,
      expectedVersion: parsed.expectedVersion,
      acknowledgeDuplicate,
      signatureHash,
    });

  const preRead = await findInvoiceByIdWithRelations(invoiceId);
  if (preRead === null) {
    throw new InvoiceNotFoundError();
  }

  // Replay/conflicto por clave HTTP antes de cualquier guarda de estado.
  if (parsed.idempotencyKey !== undefined) {
    if (preRead.confirmationIdempotencyKey === parsed.idempotencyKey) {
      const requestHash = requestHashFor(computeSignatureHash(preRead));
      if (preRead.confirmationRequestHash === requestHash) {
        return { invoice: preRead, replayed: true };
      }
      throw new IdempotencyKeyReusedError();
    }
    // Backstop global: la clave ya produjo el resultado de OTRA factura.
    const other = await findInvoiceByConfirmationKey(parsed.idempotencyKey);
    if (other !== null) {
      throw new IdempotencyKeyReusedError();
    }
  }

  // Resolución post-carrera: la tx perdedora (P2002 de clave/número o
  // update condicional en 0) relee la ganadora persistida.
  const resolveReplayAfterRace = async (): Promise<ConfirmInvoiceResult | null> => {
    if (parsed.idempotencyKey === undefined) {
      return null;
    }
    const winnerRow = await findInvoiceByConfirmationKey(parsed.idempotencyKey);
    if (winnerRow === null) {
      return null;
    }
    const winner = await findInvoiceByIdWithRelations(winnerRow.id);
    if (winner === null) {
      return null;
    }
    const requestHash = requestHashFor(computeSignatureHash(winner));
    if (winner.confirmationRequestHash !== requestHash) {
      throw new IdempotencyKeyReusedError();
    }
    return { invoice: winner, replayed: true };
  };

  const execute = () =>
    prisma.$transaction(async (tx) => {
      const invoice = await findInvoiceByIdWithRelations(invoiceId, tx);
      if (invoice === null) {
        throw new InvoiceNotFoundError();
      }
      if (invoice.status !== "DRAFT") {
        throw new InvalidStateError("Solo se puede confirmar una factura en estado DRAFT.");
      }
      if (invoice.version !== parsed.expectedVersion) {
        throw new VersionConflictError();
      }
      if (invoice.lines.length === 0 || invoice.totalCents <= 0) {
        throw new ValidationError(
          "El borrador está incompleto: sin líneas o con total no positivo.",
        );
      }

      const signatureHash = computeSignatureHash(invoice);
      const requestHash = requestHashFor(signatureHash);

      // Serialización: el incremento bloquea la fila única del contador; las
      // confirmaciones concurrentes se ordenan aquí y el chequeo de
      // duplicados posterior ve todo lo confirmado y commiteado.
      const number = await incrementInvoiceCounter(tx);

      if (!acknowledgeDuplicate) {
        const candidates = await findDuplicateCandidates(signatureHash, invoiceId, tx);
        if (candidates.length > 0) {
          throw new PossibleDuplicateError(candidates);
        }
      }

      const count = await conditionalConfirmInvoice(
        invoiceId,
        parsed.expectedVersion,
        {
          number,
          signatureHash,
          confirmationIdempotencyKey: parsed.idempotencyKey ?? null,
          confirmationRequestHash: requestHash,
          duplicateAcknowledged: acknowledgeDuplicate,
        },
        tx,
      );
      if (count !== 1) {
        throw new VersionConflictError();
      }

      const updated = await findInvoiceByIdWithRelations(invoiceId, tx);
      if (updated === null) {
        throw new Error("Factura no encontrada tras confirmar (inconsistente).");
      }
      return { invoice: updated, replayed: false };
    });

  try {
    return await execute();
  } catch (error) {
    if (
      parsed.idempotencyKey !== undefined &&
      (isPrismaUniqueViolation(error) ||
        error instanceof VersionConflictError ||
        error instanceof InvalidStateError)
    ) {
      const replay = await resolveReplayAfterRace();
      if (replay !== null) {
        return replay;
      }
    }
    throw error;
  }
}
