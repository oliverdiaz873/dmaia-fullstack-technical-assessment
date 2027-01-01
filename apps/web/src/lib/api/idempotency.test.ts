import { describe, expect, it } from "vitest";

import { newIdempotencyKey } from "./idempotency";

describe("newIdempotencyKey", () => {
  it("genera valores únicos, no vacíos y ≤128 caracteres (límite del contrato)", () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThan(0);
    expect(a.length).toBeLessThanOrEqual(128);
    expect(b.length).toBeLessThanOrEqual(128);
  });

  it("acepta un prefijo para distinguir la acción en diagnósticos", () => {
    const k = newIdempotencyKey("confirm");
    expect(k.startsWith("confirm-")).toBe(true);
    expect(k.length).toBeLessThanOrEqual(128);
  });
});
