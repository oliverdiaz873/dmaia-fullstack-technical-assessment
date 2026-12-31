import { describe, expect, it } from "vitest";

import { APP_NAME } from "./index.js";

describe("@dmaia/shared (smoke de configuración)", () => {
  it("exporta la constante compartida de la aplicación", () => {
    expect(APP_NAME).toBe("DMAIA AI Solutions");
  });
});
