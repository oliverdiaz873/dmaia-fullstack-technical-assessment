import express from "express";

import { invoicesRouter } from "./features/invoices/invoices.routes.js";
import { ordersRouter } from "./features/orders/orders.routes.js";
import { errorHandler, notFoundHandler } from "./lib/http/error-handler.js";

/**
 * Aplicación Express.
 *
 * Etapa 1 (inicialización): infraestructura y endpoint de salud.
 * B6.1 añade la fundación HTTP: límite de body 100 KB, 404 uniforme para
 * `/api/*` no registradas y el middleware centralizado de errores. Las
 * rutas de negocio llegarán en B6.2–B6.4 bajo `/api/v1`, organizadas por
 * feature en `src/features/*`.
 */
const app = express();

app.use(express.json({ limit: "100kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

// API v1 (B6.2/B6.3): pedidos y consultas de facturas. Rutas por feature.
app.use("/api/v1/orders", ordersRouter);
app.use("/api/v1/invoices", invoicesRouter);

app.use("/api", notFoundHandler);
app.use(errorHandler);

export default app;
