import express from "express";

/**
 * Aplicación Express.
 *
 * Etapa 1 (inicialización): solo infraestructura y un endpoint de salud
 * para verificar que el servidor arranca. Sin lógica de negocio todavía;
 * las funcionalidades vivirán en `src/features/*`.
 */
const app = express();

app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

export default app;
