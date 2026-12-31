import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Las suites de integración comparten una sola PostgreSQL y el contador
    // global de numeración: deben correr en serie para que las aserciones de
    // números consecutivos y de no-consumo sean deterministas.
    fileParallelism: false,
  },
});
