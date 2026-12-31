import { APP_NAME } from "@dmaia/shared";
import { describe, expect, it } from "vitest";

describe("@dmaia/web (smoke de configuración)", () => {
  it("resuelve el paquete compartido @dmaia/shared", () => {
    expect(APP_NAME).toBe("DMAIA AI Solutions");
  });
});
