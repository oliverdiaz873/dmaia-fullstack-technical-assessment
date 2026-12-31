import type { Request } from "express";

import { ValidationError } from "../../features/errors.js";

/** Máximo de caracteres de la cabecera `Idempotency-Key` (contrato B6). */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;

/**
 * Extrae y valida la cabecera `Idempotency-Key` (única vía HTTP admitida;
 * nunca se acepta en el body). Devuelve `undefined` si está ausente — la
 * clave es opcional en el contrato y sin ella no hay deduplicación HTTP.
 * Si está presente debe ser no vacía (tras trim) y ≤128 caracteres; en caso
 * contrario lanza `ValidationError` (→ 422 en la capa HTTP).
 */
export function parseIdempotencyKey(req: Request): string | undefined {
  const raw = req.headers["idempotency-key"];
  if (raw === undefined) {
    return undefined;
  }
  const value = (Array.isArray(raw) ? raw[0] : raw).trim();
  if (value.length === 0 || value.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    throw new ValidationError(
      `La cabecera Idempotency-Key debe tener entre 1 y ${IDEMPOTENCY_KEY_MAX_LENGTH} caracteres.`,
    );
  }
  return value;
}
