import { createHash } from "node:crypto";

import type { AttemptStatus, ExternalAttempt } from "@prisma/client";

import {
  AlreadyAcceptedError,
  ExternalKeyPayloadConflictError,
  IdempotencyKeyReusedError,
  InvoiceNotFoundError,
  NoCorrectionMadeError,
  NotConfirmedError,
  StateUncertainError,
  SubmissionInProgressError,
  VersionConflictError,
} from "../errors.js";
import { isPrismaUniqueViolation, prisma } from "../../lib/prisma.js";
import {
  abandonPendingAttempt,
  closeAttempt,
  createPendingAttempt,
  findAttemptByClientRequestKey,
  findInvoiceByIdWithRelations,
  findLatestAttemptForInvoice,
  findLatestRejectedAttempt,
  listExternalKeysForInvoice,
  lockInvoiceRow,
  maxAttemptNumberForKey,
  updateInvoiceSubmissionMirrors,
  type InvoiceWithRelations,
} from "./invoices.repository.js";
import {
  buildSubmissionPayload,
  computeSubmissionPayloadHash,
  type SubmissionPayload,
} from "./invoice-payload.js";
import {
  consultOperation,
  submitOperation,
  type SimulatorResult,
} from "../external-integration/simulator.js";
import { submitInvoiceInputSchema, type SubmitInvoiceInput } from "./schemas.js";

export interface SubmitInvoiceResult {
  attempt: ExternalAttempt;
  invoice: InvoiceWithRelations;
  /** True si la clave HTTP ya existía: no se creó ni envió nada nuevo. */
  replayed: boolean;
}

/** Umbral de «PENDING fresco»: por debajo bloquea nuevos envíos (409). */
const PENDING_FRESH_MS = 60_000;

/**
 * Huella de la solicitud HTTP de submit: `invoiceId` + `expectedVersion`.
 * Misma clave + mismo hash ⇒ replay; misma clave + hash distinto ⇒
 * `IDEMPOTENCY_KEY_REUSED`. El contenido de la factura no entra aquí: vive
 * en `payloadHash` del intento.
 */
function computeSubmitRequestHash(invoiceId: string, expectedVersion: number | null): string {
  return createHash("sha256")
    .update(JSON.stringify([invoiceId, expectedVersion]))
    .digest("hex");
}

/** `ext_<nº>_op<ordinal>`: ordinal por factura, derivado bajo bloqueo de fila. */
function nextExternalKey(invoice: InvoiceWithRelations, keys: string[]): string {
  const number = invoice.number;
  if (number === null) {
    throw new Error("Factura sin número: no se puede derivar la clave externa.");
  }
  const maxOp = keys.reduce((max, key) => {
    const match = /_op(\d+)$/.exec(key);
    return match === null ? max : Math.max(max, Number.parseInt(match[1] ?? "0", 10));
  }, 0);
  return `ext_${String(number).padStart(4, "0")}_op${maxOp + 1}`;
}

type AttemptCloseStatus = Extract<AttemptStatus, "ACCEPTED" | "REJECTED" | "NO_RESPONSE">;

function mirrorDataForAttempt(
  status: AttemptCloseStatus,
  sim: Pick<SimulatorResult, "confirmationCode" | "rejectionReason">,
): Parameters<typeof updateInvoiceSubmissionMirrors>[1] {
  switch (status) {
    case "ACCEPTED":
      return {
        status: "ACCEPTED",
        confirmationCode: sim.confirmationCode,
        lastRejectionReason: null,
      };
    case "REJECTED":
      return {
        status: "REJECTED",
        lastRejectionReason: sim.rejectionReason ?? "Rechazada por el servicio externo",
      };
    case "NO_RESPONSE":
      return { status: "SUBMISSION_UNCERTAIN" };
  }
}

/** Detalle registrado cuando el contenido de la factura diverge de lo enviado. */
const DIVERGED_RESPONSE_DETAIL =
  "Contenido divergente: la factura cambió durante el envío; requiere revisión manual.";

/** Resultado actual tras una carrera perdida: relee intento y factura. */
async function rereadResult(attemptId: string): Promise<SubmitInvoiceResult> {
  const attempt = await prisma.externalAttempt.findUniqueOrThrow({ where: { id: attemptId } });
  const invoice = await findInvoiceByIdWithRelations(attempt.invoiceId);
  if (invoice === null) {
    throw new InvoiceNotFoundError();
  }
  return { attempt, invoice, replayed: false };
}

/** Cierre de un envío ya realizado: veredicto del intento + espejos de factura. */
async function closeSubmission(
  attemptId: string,
  attemptStatus: AttemptCloseStatus,
  sim: SimulatorResult,
): Promise<SubmitInvoiceResult> {
  const responseDetail = sim.replayedBySimulator
    ? "Replay del registro del simulador (ya procesada)"
    : attemptStatus === "NO_RESPONSE"
      ? "El servicio procesó la solicitud pero la respuesta se perdió"
      : null;
  const owner = await prisma.externalAttempt.findUniqueOrThrow({
    where: { id: attemptId },
    select: { invoiceId: true, payloadHash: true },
  });
  try {
    await prisma.$transaction(async (tx) => {
      await lockInvoiceRow(owner.invoiceId, tx);
      // Defensa en profundidad: el contenido actual de la factura debe ser
      // idéntico al que se envió. PATCH y submit están serializados por el
      // lock de fila, pero un escritor que lo burle jamás debe producir un
      // ACCEPTED/REJECTED sobre contenido diferente: el intento conserva su
      // veredicto real de transporte y la factura queda congelada.
      const current = await findInvoiceByIdWithRelations(owner.invoiceId, tx);
      if (current === null) {
        throw new InvoiceNotFoundError();
      }
      const diverged = computeSubmissionPayloadHash(current) !== owner.payloadHash;
      const closed = await closeAttempt(
        attemptId,
        attemptStatus,
        {
          confirmationCode: sim.confirmationCode,
          rejectionReason: sim.rejectionReason,
          responseDetail: diverged ? DIVERGED_RESPONSE_DETAIL : responseDetail,
          responsePayload: {
            outcome: sim.outcome,
            replayedBySimulator: sim.replayedBySimulator,
            ...(diverged ? { diverged: true } : {}),
          },
        },
        tx,
      );
      if (closed !== 1) {
        throw new AttemptAlreadyClosedError();
      }
      await updateInvoiceSubmissionMirrors(
        owner.invoiceId,
        diverged ? { status: "SUBMISSION_UNCERTAIN" } : mirrorDataForAttempt(attemptStatus, sim),
        tx,
      );
    });
  } catch (error) {
    if (error instanceof AttemptAlreadyClosedError) {
      // La recuperación concurrente pudo abandonar este intento y crear
      // otro (p. ej. PENDING viejo durante una llamada lenta al servicio):
      // devolver el intento vigente más reciente, no el ABANDONED.
      const latest = await findLatestAttemptForInvoice(owner.invoiceId);
      const invoice = await findInvoiceByIdWithRelations(owner.invoiceId);
      if (latest === null || invoice === null) {
        throw new InvoiceNotFoundError();
      }
      return { attempt: latest, invoice, replayed: false };
    }
    throw error;
  }
  return rereadResult(attemptId);
}

class AttemptAlreadyClosedError extends Error {}

/**
 * Envía la factura al servicio externo simulado (o recupera/reintenta la
 * operación no resuelta). Nunca llama al servicio con una tx abierta:
 * tx1 persiste el intento `PENDING` bajo bloqueo de fila → llamada externa
 * → tx2 cierra condicionalmente y aplica los espejos.
 */
export async function submitInvoice(
  invoiceId: string,
  input: SubmitInvoiceInput,
): Promise<SubmitInvoiceResult> {
  const parsed = submitInvoiceInputSchema.parse(input);
  const requestHash = computeSubmitRequestHash(invoiceId, parsed.expectedVersion ?? null);

  const preRead = await findInvoiceByIdWithRelations(invoiceId);
  if (preRead === null) {
    throw new InvoiceNotFoundError();
  }

  // Replay rápido por clave HTTP (pre-tx); la tx1 lo re-verifica bajo lock.
  if (parsed.clientRequestKey !== undefined) {
    const existing = await findAttemptByClientRequestKey(invoiceId, parsed.clientRequestKey);
    if (existing !== null) {
      if (existing.requestHash !== requestHash) {
        throw new IdempotencyKeyReusedError();
      }
      return { attempt: existing, invoice: preRead, replayed: true };
    }
  }

  type Plan =
    | { kind: "replay"; attempt: ExternalAttempt }
    | {
        kind: "send";
        attempt: ExternalAttempt;
        externalKey: string;
        payloadHash: string;
        /** Payload construido dentro de la tx con lock: siempre igual al hash. */
        payload: SubmissionPayload;
      }
    | { kind: "recover_pending"; pending: ExternalAttempt };

  const plan = await (async (): Promise<Plan> => {
    try {
      return await prisma.$transaction(async (tx) => {
        await lockInvoiceRow(invoiceId, tx);
        const invoice = await findInvoiceByIdWithRelations(invoiceId, tx);
        if (invoice === null) {
          throw new InvoiceNotFoundError();
        }

        // Re-verificación bajo lock: un envío concurrente pudo crear el
        // intento entre el pre-check y esta tx.
        if (parsed.clientRequestKey !== undefined) {
          const existing = await findAttemptByClientRequestKey(
            invoiceId,
            parsed.clientRequestKey,
            tx,
          );
          if (existing !== null) {
            if (existing.requestHash !== requestHash) {
              throw new IdempotencyKeyReusedError();
            }
            return { kind: "replay" as const, attempt: existing };
          }
        }

        if (parsed.expectedVersion !== undefined && invoice.version !== parsed.expectedVersion) {
          throw new VersionConflictError();
        }

        const latest = await findLatestAttemptForInvoice(invoiceId, tx);
        if (latest !== null && latest.status === "PENDING") {
          const ageMs = Date.now() - latest.sentAt.getTime();
          if (ageMs < PENDING_FRESH_MS) {
            throw new SubmissionInProgressError();
          }
          // PENDING abandonado: congelar y recuperar (§6.2). La llamada de
          // consulta al ledger ocurre fuera de tx. La congelación no consume
          // versión: el cierre de la recuperación aplica el único version++
          // (o el bump compensatorio de STATE_UNCERTAIN).
          if (invoice.status === "CONFIRMED") {
            await updateInvoiceSubmissionMirrors(
              invoiceId,
              { status: "SUBMISSION_UNCERTAIN" },
              tx,
              false,
            );
          }
          return { kind: "recover_pending" as const, pending: latest };
        }

        switch (invoice.status) {
          case "DRAFT":
            throw new NotConfirmedError();
          case "ACCEPTED":
            throw new AlreadyAcceptedError(invoice.confirmationCode);
          case "CONFIRMED": {
            const keys = await listExternalKeysForInvoice(invoiceId, tx);
            const externalKey = nextExternalKey(invoice, keys);
            const payloadHash = computeSubmissionPayloadHash(invoice);
            const payload = buildSubmissionPayload(invoice);
            const attempt = await createPendingAttempt(
              {
                invoiceId,
                externalIdempotencyKey: externalKey,
                attemptNumber: 1,
                clientRequestKey: parsed.clientRequestKey ?? null,
                requestHash,
                payloadHash,
              },
              tx,
            );
            return { kind: "send" as const, attempt, externalKey, payloadHash, payload };
          }
          case "REJECTED": {
            const currentHash = computeSubmissionPayloadHash(invoice);
            const rejected = await findLatestRejectedAttempt(invoiceId, tx);
            if (rejected !== null && rejected.payloadHash === currentHash) {
              throw new NoCorrectionMadeError();
            }
            const keys = await listExternalKeysForInvoice(invoiceId, tx);
            const externalKey = nextExternalKey(invoice, keys);
            const payload = buildSubmissionPayload(invoice);
            const attempt = await createPendingAttempt(
              {
                invoiceId,
                externalIdempotencyKey: externalKey,
                attemptNumber: 1,
                clientRequestKey: parsed.clientRequestKey ?? null,
                requestHash,
                payloadHash: currentHash,
              },
              tx,
            );
            return {
              kind: "send" as const,
              attempt,
              externalKey,
              payloadHash: currentHash,
              payload,
            };
          }
          case "SUBMISSION_UNCERTAIN": {
            // Único estado no resuelto posible aquí: último intento NO_RESPONSE
            // (el PENDING —fresco o viejo— ya se resolvió arriba).
            if (latest === null || latest.status !== "NO_RESPONSE") {
              throw new StateUncertainError();
            }
            // Reenvío con la MISMA clave externa y el mismo payload.
            const currentHash = computeSubmissionPayloadHash(invoice);
            if (currentHash !== latest.payloadHash) {
              throw new ExternalKeyPayloadConflictError();
            }
            const attemptNumber =
              (await maxAttemptNumberForKey(latest.externalIdempotencyKey, tx)) + 1;
            const attempt = await createPendingAttempt(
              {
                invoiceId,
                externalIdempotencyKey: latest.externalIdempotencyKey,
                attemptNumber,
                clientRequestKey: parsed.clientRequestKey ?? null,
                requestHash,
                payloadHash: currentHash,
              },
              tx,
            );
            return {
              kind: "send" as const,
              attempt,
              externalKey: latest.externalIdempotencyKey,
              payloadHash: currentHash,
              payload: buildSubmissionPayload(invoice),
            };
          }
        }
      });
    } catch (error) {
      // Carrera en la creación del intento por clientRequestKey: la tx
      // perdedora abortó; resolver como replay o conflicto de clave.
      if (parsed.clientRequestKey !== undefined && isPrismaUniqueViolation(error)) {
        const winner = await findAttemptByClientRequestKey(invoiceId, parsed.clientRequestKey);
        if (winner !== null) {
          if (winner.requestHash !== requestHash) {
            throw new IdempotencyKeyReusedError();
          }
          const invoice = await findInvoiceByIdWithRelations(invoiceId);
          if (invoice === null) {
            throw new InvoiceNotFoundError();
          }
          return { kind: "replay" as const, attempt: winner };
        }
      }
      throw error;
    }
  })();

  if (plan.kind === "replay") {
    const invoice = await findInvoiceByIdWithRelations(invoiceId);
    if (invoice === null) {
      throw new InvoiceNotFoundError();
    }
    return { attempt: plan.attempt, invoice, replayed: true };
  }

  if (plan.kind === "recover_pending") {
    return recoverPendingSubmission(plan.pending, parsed.clientRequestKey ?? null, requestHash);
  }

  // plan.kind === "send": llamada externa fuera de tx, con el payload
  // exacto que se hasheó dentro de la tx bloqueada.
  const sim = await submitOperation({
    externalIdempotencyKey: plan.externalKey,
    payloadHash: plan.payloadHash,
    payload: plan.payload,
  });
  const attemptStatus: AttemptCloseStatus = sim.responseLost ? "NO_RESPONSE" : sim.outcome;
  return closeSubmission(plan.attempt.id, attemptStatus, sim);
}

/**
 * Recuperación de un `PENDING` abandonado (§6.2): consulta el ledger antes
 * de decidir. Con outcome → reconcilia sin reenviar; sin registro → marca
 * `ABANDONED` y reenvía con la misma clave externa; indeterminado →
 * `STATE_UNCERTAIN` sin tocar nada más.
 */
async function recoverPendingSubmission(
  pending: ExternalAttempt,
  clientRequestKey: string | null,
  requestHash: string,
): Promise<SubmitInvoiceResult> {
  const ledger = await consultOperation(pending.externalIdempotencyKey).catch(async () => {
    // Consulta indeterminada: la factura queda congelada en
    // SUBMISSION_UNCERTAIN y esta mutación lógica consume su única
    // version++ (la congelación de tx1 se hizo con bumpVersion:false).
    await prisma.$transaction(async (tx) => {
      await lockInvoiceRow(pending.invoiceId, tx);
      await updateInvoiceSubmissionMirrors(
        pending.invoiceId,
        { status: "SUBMISSION_UNCERTAIN" },
        tx,
        true,
      );
    });
    throw new StateUncertainError();
  });
  if (ledger === null) {
    // El servicio nunca procesó la clave: reenviar con la misma clave externa.
    return resendAbandonedOperation(pending, clientRequestKey, requestHash);
  }
  // El outcome del ledger solo aplica si el contenido coincide con el de la
  // operación registrada; un hash distinto es un conflicto de clave externa.
  if (ledger.payloadHash !== pending.payloadHash) {
    throw new ExternalKeyPayloadConflictError();
  }

  // Reconciliación sin reenvío: cerrar el PENDING con el outcome del ledger.
  try {
    await prisma.$transaction(async (tx) => {
      await lockInvoiceRow(pending.invoiceId, tx);
      // Misma defensa que en closeSubmission: el outcome del ledger solo
      // puede espejarse si el contenido actual sigue siendo el enviado.
      const current = await findInvoiceByIdWithRelations(pending.invoiceId, tx);
      if (current === null) {
        throw new InvoiceNotFoundError();
      }
      const diverged = computeSubmissionPayloadHash(current) !== pending.payloadHash;
      const closed = await closeAttempt(
        pending.id,
        ledger.outcome,
        {
          confirmationCode: ledger.confirmationCode,
          rejectionReason: ledger.rejectionReason,
          responseDetail: diverged
            ? DIVERGED_RESPONSE_DETAIL
            : "Reconciliado por consulta (sin reenvío)",
          responsePayload: { reconciled: true, ...(diverged ? { diverged: true } : {}) },
        },
        tx,
      );
      if (closed !== 1) {
        throw new AttemptAlreadyClosedError();
      }
      // B1: la reconciliación no crea intento nuevo, pero si el intento
      // reconciliado no tenía clave HTTP propia y esta solicitud trae una
      // nueva para la factura, se persiste aquí para que su reintento
      // pueda hacer replay. Nunca se sobrescribe una clave existente (la
      // del remitente original sigue siendo replayable por sí misma).
      if (clientRequestKey !== null && pending.clientRequestKey === null) {
        await tx.externalAttempt.update({
          where: { id: pending.id },
          data: { clientRequestKey, requestHash },
        });
      }
      await updateInvoiceSubmissionMirrors(
        pending.invoiceId,
        diverged
          ? { status: "SUBMISSION_UNCERTAIN" }
          : mirrorDataForAttempt(ledger.outcome, {
              confirmationCode: ledger.confirmationCode,
              rejectionReason: ledger.rejectionReason,
            }),
        tx,
      );
    });
  } catch (error) {
    if (error instanceof AttemptAlreadyClosedError) {
      const reread = await rereadResult(pending.id);
      // Otro envío/reconciliación ganó la carrera y ya persistió la clave:
      // si el requestHash difiere, la clave se reutilizó con otra solicitud.
      if (
        clientRequestKey !== null &&
        reread.attempt.clientRequestKey === clientRequestKey &&
        reread.attempt.requestHash !== requestHash
      ) {
        throw new IdempotencyKeyReusedError();
      }
      return reread;
    }
    throw error;
  }
  return rereadResult(pending.id);
}

/** Ledger no conocía la clave: ABANDONED el PENDING viejo + nuevo intento, misma clave. */
async function resendAbandonedOperation(
  pending: ExternalAttempt,
  clientRequestKey: string | null,
  requestHash: string,
): Promise<SubmitInvoiceResult> {
  const invoice = await findInvoiceByIdWithRelations(pending.invoiceId);
  if (invoice === null || invoice.number === null) {
    throw new InvoiceNotFoundError();
  }
  // El contenido no puede haber cambiado en una operación no resuelta.
  if (computeSubmissionPayloadHash(invoice) !== pending.payloadHash) {
    throw new ExternalKeyPayloadConflictError();
  }

  let newAttempt: ExternalAttempt;
  try {
    newAttempt = await prisma.$transaction(async (tx) => {
      await lockInvoiceRow(pending.invoiceId, tx);
      const abandoned = await abandonPendingAttempt(pending.id, tx);
      if (abandoned !== 1) {
        throw new AttemptAlreadyClosedError();
      }
      const attemptNumber = (await maxAttemptNumberForKey(pending.externalIdempotencyKey, tx)) + 1;
      return createPendingAttempt(
        {
          invoiceId: pending.invoiceId,
          externalIdempotencyKey: pending.externalIdempotencyKey,
          attemptNumber,
          clientRequestKey,
          requestHash,
          payloadHash: pending.payloadHash,
        },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof AttemptAlreadyClosedError) {
      // Otro envío/reconciliación ganó la carrera: devolver el intento más
      // reciente de la factura (el nuevo PENDING del ganador o su veredicto).
      const latest = await findLatestAttemptForInvoice(pending.invoiceId);
      const fresh = await findInvoiceByIdWithRelations(pending.invoiceId);
      if (latest === null || fresh === null) {
        throw new InvoiceNotFoundError();
      }
      // L1: si el ganador persistió la misma clientRequestKey con otro
      // requestHash, la clave se reutilizó con una solicitud diferente.
      if (
        clientRequestKey !== null &&
        latest.clientRequestKey === clientRequestKey &&
        latest.requestHash !== requestHash
      ) {
        throw new IdempotencyKeyReusedError();
      }
      return { attempt: latest, invoice: fresh, replayed: false };
    }
    // L2: backstop de la unicidad [invoiceId, clientRequestKey]: la tx
    // perdedora abortó; resolver replay/conflicto fuera de la tx, igual que
    // en la creación inicial del intento.
    if (clientRequestKey !== null && isPrismaUniqueViolation(error)) {
      const winner = await findAttemptByClientRequestKey(pending.invoiceId, clientRequestKey);
      if (winner !== null) {
        if (winner.requestHash !== requestHash) {
          throw new IdempotencyKeyReusedError();
        }
        const fresh = await findInvoiceByIdWithRelations(pending.invoiceId);
        if (fresh === null) {
          throw new InvoiceNotFoundError();
        }
        return { attempt: winner, invoice: fresh, replayed: true };
      }
    }
    throw error;
  }

  const sim = await submitOperation({
    externalIdempotencyKey: pending.externalIdempotencyKey,
    payloadHash: pending.payloadHash,
    payload: buildSubmissionPayload(invoice),
  });
  const attemptStatus: AttemptCloseStatus = sim.responseLost ? "NO_RESPONSE" : sim.outcome;
  return closeSubmission(newAttempt.id, attemptStatus, sim);
}
