import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Etapa 1: entorno Node para pruebas de lógica/configuración.
    // Cuando existan componentes, se podrá cambiar a jsdom por archivo.
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
