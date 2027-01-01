import { describe, expect, it } from "vitest";

import { RetainedKeyStore, requestFingerprint } from "./retained-request";

describe("RetainedKeyStore (clave retenida solo ante NETWORK_ERROR con huella idéntica)", () => {
  it("peek devuelve la clave solo si la huella coincide", () => {
    const store = new RetainedKeyStore();
    const fp = requestFingerprint("inv-1", 3, false);
    store.retain("key-1", fp);
    expect(store.peek(fp)).toBe("key-1");
    expect(store.peek(requestFingerprint("inv-1", 4, false))).toBeNull();
    expect(store.peek(requestFingerprint("inv-1", 3, true))).toBeNull();
    expect(store.peek(requestFingerprint("inv-2", 3, false))).toBeNull();
  });

  it("sin retención no hay clave reutilizable y clear() la libera", () => {
    const store = new RetainedKeyStore();
    const fp = requestFingerprint("inv-1", 3);
    expect(store.peek(fp)).toBeNull();
    store.retain("key-1", fp);
    store.clear();
    expect(store.peek(fp)).toBeNull();
  });

  it("retener una solicitud nueva reemplaza a la anterior", () => {
    const store = new RetainedKeyStore();
    store.retain("key-1", requestFingerprint("inv-1", 3));
    store.retain("key-2", requestFingerprint("inv-1", 4));
    expect(store.peek(requestFingerprint("inv-1", 3))).toBeNull();
    expect(store.peek(requestFingerprint("inv-1", 4))).toBe("key-2");
  });
});

describe("requestFingerprint", () => {
  it("es determinista y distingue cada parte", () => {
    expect(requestFingerprint("inv-1", 3, false)).toBe(requestFingerprint("inv-1", 3, false));
    expect(requestFingerprint("inv-1", 3)).not.toBe(requestFingerprint("inv-1", "3"));
    expect(requestFingerprint("inv-1")).not.toBe(requestFingerprint("inv-1", null));
  });
});
