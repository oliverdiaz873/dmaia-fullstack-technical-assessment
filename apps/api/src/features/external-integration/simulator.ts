import { prisma, isPrismaUniqueViolation } from "../../lib/prisma.js";
import { normalizeCustomerName } from "../customers/customers.repository.js";
import { ExternalKeyPayloadConflictError } from "../errors.js";
import type { SubmissionPayload } from "../invoices/invoice-payload.js";
import type { SimulatedOutcome } from "@prisma/client";

/**
 * Servicio externo de facturación **simulado** (determinista, sin DGII real).
 *
 * Garantías (database-design §6.3):
 * - El ledger `SimulatedExternalOperation` es la única fuente de verdad:
 *   `externalIdempotencyKey` es PK, el outcome es inmutable y un `INSERT`
 *   fallido por `P2002` (carrera entre instancias/procesos) se resuelve
 *   releyendo la fila ganadora → replay o conflicto, nunca dos outcomes.
 * - Mutex por clave dentro del proceso: las llamadas concurrentes con la
 *   misma clave se serializan; claves distintas no se bloquean.
 * - Reglas de escenario por contenido del payload (set de pruebas §9):
 *   descripción genérica de servicio → rechazo; primera operación de
 *   «Colmado Brisa» → procesada pero con respuesta perdida.
 */

/** Descripciones de servicio genéricas que el servicio simulado rechaza. */
const GENERIC_SERVICE_DESCRIPTION_RE =
  /^(horas?( de servicio)?|servicio|servicios|mano de obra)\.?$/i;

const LOST_RESPONSE_CUSTOMER = "colmado brisa";

export interface ScenarioVerdict {
  outcome: SimulatedOutcome;
  rejectionReason: string | null;
}

/** Evaluación pura y determinista del escenario según el contenido enviado. */
export function evaluateScenario(payload: SubmissionPayload): ScenarioVerdict {
  const hasGenericService = payload.lines.some((line) =>
    GENERIC_SERVICE_DESCRIPTION_RE.test(line.description.trim()),
  );
  if (hasGenericService) {
    return { outcome: "REJECTED", rejectionReason: "Falta describir el servicio" };
  }
  return { outcome: "ACCEPTED", rejectionReason: null };
}

/** `ext_0003_op1` → `SIM-0003-op1` (determinista, sin estado adicional). */
export function deriveConfirmationCode(externalIdempotencyKey: string): string {
  const match = /^ext_(\d+)_op(\d+)$/.exec(externalIdempotencyKey);
  if (match === null) {
    throw new Error(`Clave externa con formato inesperado: ${externalIdempotencyKey}`);
  }
  return `SIM-${match[1]}-op${match[2]}`;
}

export interface SimulatorResult {
  outcome: SimulatedOutcome;
  confirmationCode: string | null;
  rejectionReason: string | null;
  /** True si el ledger ya tenía la clave: no se reprocesó. */
  replayedBySimulator: boolean;
  /**
   * True solo en el primer procesamiento de la operación de «Colmado Brisa»:
   * el ledger guarda `ACCEPTED` pero al llamador se le entrega «sin
   * respuesta» (respuesta perdida tras procesar — caso 5 del set de pruebas).
   */
  responseLost: boolean;
}

interface LedgerRow {
  payloadHash: string;
  outcome: SimulatedOutcome;
  confirmationCode: string | null;
  rejectionReason: string | null;
}

function toResult(row: LedgerRow, replayedBySimulator: boolean): SimulatorResult {
  return {
    outcome: row.outcome,
    confirmationCode: row.confirmationCode,
    rejectionReason: row.rejectionReason,
    replayedBySimulator,
    responseLost: false,
  };
}

// Mutex por clave externa (cola encadenada de promesas, §6.3.2).
const keyTails = new Map<string, Promise<void>>();

function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = keyTails.get(key) ?? Promise.resolve();
  const run = prev.then(fn);
  keyTails.set(
    key,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

/**
 * Procesa una operación del servicio externo con idempotencia por clave:
 * replay del ledger si la clave ya existe con el mismo payload; conflicto
 * si el payload difiere; si no existe, evalúa el escenario y persiste el
 * outcome como único punto de commit.
 */
export async function submitOperation(input: {
  externalIdempotencyKey: string;
  payloadHash: string;
  payload: SubmissionPayload;
}): Promise<SimulatorResult> {
  return withKeyLock(input.externalIdempotencyKey, () => submitOperationLocked(input));
}

async function submitOperationLocked(input: {
  externalIdempotencyKey: string;
  payloadHash: string;
  payload: SubmissionPayload;
}): Promise<SimulatorResult> {
  const key = input.externalIdempotencyKey;
  const existing = await prisma.simulatedExternalOperation.findUnique({
    where: { externalIdempotencyKey: key },
  });
  if (existing !== null) {
    if (existing.payloadHash !== input.payloadHash) {
      throw new ExternalKeyPayloadConflictError();
    }
    return toResult(existing, true);
  }

  const verdict = evaluateScenario(input.payload);
  const confirmationCode = verdict.outcome === "ACCEPTED" ? deriveConfirmationCode(key) : null;
  try {
    await prisma.simulatedExternalOperation.create({
      data: {
        externalIdempotencyKey: key,
        payloadHash: input.payloadHash,
        outcome: verdict.outcome,
        confirmationCode,
        rejectionReason: verdict.rejectionReason,
      },
    });
  } catch (error) {
    // Respaldo multi-instancia: otra ejecución insertó primero la misma clave.
    if (isPrismaUniqueViolation(error)) {
      const winner = await prisma.simulatedExternalOperation.findUniqueOrThrow({
        where: { externalIdempotencyKey: key },
      });
      if (winner.payloadHash !== input.payloadHash) {
        throw new ExternalKeyPayloadConflictError();
      }
      return toResult(winner, true);
    }
    throw error;
  }

  const responseLost =
    verdict.outcome === "ACCEPTED" &&
    normalizeCustomerName(input.payload.customerNameSnapshot) === LOST_RESPONSE_CUSTOMER &&
    /_op1$/.test(key);
  return {
    outcome: verdict.outcome,
    confirmationCode,
    rejectionReason: verdict.rejectionReason,
    replayedBySimulator: false,
    responseLost,
  };
}

/**
 * Consulta el ledger por clave externa (reconciliación §6.2): devuelve el
 * outcome registrado o `null` si el servicio nunca procesó la operación.
 * Lanza si el ledger es inalcanzable → el llamador decide `STATE_UNCERTAIN`.
 */
export async function consultOperation(externalIdempotencyKey: string): Promise<{
  outcome: SimulatedOutcome;
  confirmationCode: string | null;
  rejectionReason: string | null;
  payloadHash: string;
} | null> {
  const row = await prisma.simulatedExternalOperation.findUnique({
    where: { externalIdempotencyKey },
    select: { outcome: true, confirmationCode: true, rejectionReason: true, payloadHash: true },
  });
  return row;
}
