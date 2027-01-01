import { describe, expect, it, vi } from "vitest";

import { ActionGuard } from "./action-guard";

describe("ActionGuard (protección contra dobles clics)", () => {
  it("dos llamadas concurrentes a la misma acción ejecutan la función una sola vez", async () => {
    const guard = new ActionGuard();
    let calls = 0;
    let release!: (v: number) => void;
    const fn = () => {
      calls++;
      return new Promise<number>((resolve) => {
        release = resolve;
      });
    };
    const p1 = guard.run("submit", fn);
    const p2 = guard.run("submit", fn);
    expect(guard.isPending("submit")).toBe(true);
    release(42);
    await expect(p1).resolves.toBe(42);
    await expect(p2).resolves.toBe(42);
    expect(calls).toBe(1);
    expect(guard.isPending("submit")).toBe(false);
  });

  it("claves distintas no se bloquean entre sí", async () => {
    const guard = new ActionGuard();
    const order: string[] = [];
    await Promise.all([
      guard.run("a", async () => {
        order.push("a");
      }),
      guard.run("b", async () => {
        order.push("b");
      }),
    ]);
    expect(order.sort()).toEqual(["a", "b"]);
  });

  it("tras resolver (o rechazar) la acción puede repetirse", async () => {
    const guard = new ActionGuard();
    await guard.run("x", async () => 1);
    await expect(guard.run("x", async () => 2)).resolves.toBe(2);
    await expect(
      guard.run("x", async () => {
        throw new Error("falla");
      }),
    ).rejects.toThrow("falla");
    expect(guard.isPending("x")).toBe(false);
    await expect(guard.run("x", async () => 3)).resolves.toBe(3);
  });

  it("notifica cambios a los suscriptores y permite desuscribir", async () => {
    const guard = new ActionGuard();
    const listener = vi.fn();
    const off = guard.onChange(listener);
    const p = guard.run("k", async () => 1);
    expect(listener).toHaveBeenCalled();
    await p;
    const callsAfterSettle = listener.mock.calls.length;
    off();
    await guard.run("k", async () => 2);
    expect(listener.mock.calls.length).toBe(callsAfterSettle);
  });
});
