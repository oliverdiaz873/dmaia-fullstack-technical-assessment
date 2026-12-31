import { Router } from "express";

import { paginatedResponse } from "../../lib/http/pagination.js";
import { parseIdempotencyKey } from "../../lib/http/idempotency-key.js";
import { resourceIdParamSchema } from "../../lib/http/params.js";
import { serializeInvoiceDetail } from "../invoices/http.dto.js";
import { serializeInvoiceBrief, serializeOrder, serializeOrderSummary } from "./http.dto.js";
import { createOrderHttpSchema, listOrdersQuerySchema } from "./http.schemas.js";
import { getOrderDetail, listOrders, submitOrder } from "./orders.service.js";

/**
 * Rutas REST de pedidos (B6.2): `POST/GET /api/v1/orders`. Solo transporte:
 * validación Zod estricta, `Idempotency-Key` por header y serialización DTO.
 * La lógica de negocio vive en `orders.service.ts` (sin Express).
 */
export const ordersRouter = Router();

ordersRouter.post("/", async (req, res) => {
  const body = createOrderHttpSchema.parse(req.body ?? {});
  const idempotencyKey = parseIdempotencyKey(req);
  const result = await submitOrder({
    rawText: body.rawText,
    idempotencyKey,
    // El cliente nunca controla el origen del parseo: siempre SIMULATED.
    parseSource: "SIMULATED",
  });
  res.status(result.replayed ? 200 : 201).json({
    order: serializeOrderSummary(result.order),
    invoice:
      result.invoice === null ? null : serializeInvoiceDetail(result.invoice),
  });
});

ordersRouter.get("/", async (req, res) => {
  const query = listOrdersQuerySchema.parse(req.query);
  const orders = await listOrders(query);
  res.json(paginatedResponse(orders.map(serializeOrderSummary), query));
});

ordersRouter.get("/:id", async (req, res) => {
  const id = resourceIdParamSchema.parse(req.params.id);
  const order = await getOrderDetail(id);
  res.json({
    order: serializeOrder(order, order.invoice?.id ?? null),
    invoice: order.invoice === null ? null : serializeInvoiceBrief(order.invoice),
  });
});
