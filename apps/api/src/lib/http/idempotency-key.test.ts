import type { Request } from "express";
import { describe, expect, it } from "vitest";

import { ValidationError } from "../../features/errors.js";
import { IDEMPOTENCY_KEY_MAX_LENGTH, parseIdempotencyKey } from "./idempotency-key.js";

/**
 * Tests unitarios del validador de `Idempotency-Key` (B6.1): solo header,
 * opcional, no vacía y ≤128 caracteres.
 */
function reqWithHeader(value: string | string[] | undefined): Request {
  return { headers: value === undefined ? {} : { "idempotency-key": value } } as Request;
}

describe("parseIdempotencyKey", () => {
  it("ausente → undefined (clave opcional en el contrato)", () => {
    expect(parseIdempotencyKey(reqWithHeader(undefined))).toBeUndefined();
  });

  it("válida → devuelve el valor", () => {
    expect(parseIdempotencyKey(reqWithHeader("abc-123"))).toBe("abc-123");
  });

  it("máximo 128 caracteres → aceptada", () => {
    const key = "k".repeat(IDEMPOTENCY_KEY_MAX_LENGTH);
    expect(parseIdempotencyKey(reqWithHeader(key))).toBe(key);
  });

  it("129 caracteres → ValidationError", () => {
    expect(() => parseIdempotencyKey(reqWithHeader("k".repeat(129)))).toThrow(ValidationError);
  });

  it("vacía o solo espacios → ValidationError", () => {
    expect(() => parseIdempotencyKey(reqWithHeader(""))).toThrow(ValidationError);
    expect(() => parseIdempotencyKey(reqWithHeader("   "))).toThrow(ValidationError);
  });

  it("hace trim del valor", () => {
    expect(parseIdempotencyKey(reqWithHeader("  clave-1  "))).toBe("clave-1");
  });
});
