import { Router } from "express";

import { paginatedResponse } from "../../lib/http/pagination.js";
import { parseIdempotencyKey } from "../../lib/http/idempotency-key.js";
import { resourceIdParamSchema } from "../../lib/http/params.js";
import {
  serializeAttempt,
  serializeInvoiceDetail,
  serializeInvoiceSummary,
  serializePossibleDuplicate,
} from "./http.dto.js";
import {
  confirmInvoiceHttpSchema,
  listInvoicesQuerySchema,
  patchInvoiceHttpSchema,
  submitInvoiceHttpSchema,
} from "./http.schemas.js";
import { confirmInvoice } from "./confirm.service.js";
import {
  getInvoiceById,
  getInvoiceDetail,
  listInvoices,
  patchInvoice,
} from "./invoices.service.js";
import { submitInvoice } from "./submission.service.js";
import { listAttemptsByInvoice } from "./invoices.repository.js";

/**
 * Rutas REST de facturas (B6.3/B6.4): listados, detalle con duplicados,
 * historial de intentos, PATCH de borrador/rechazada, confirmación y envío
 * al servicio externo simulado. Solo transporte: schemas estrictos,
 * validación de `:id`, header `Idempotency-Key` y DTOs.
 */
export const invoicesRouter = Router();

invoicesRouter.get("/", async (req, res) => {
  const query = listInvoicesQuerySchema.parse(req.query);
  const invoices = await listInvoices(query);
  res.json(paginatedResponse(invoices.map(serializeInvoiceSummary), query));
});

invoicesRouter.get("/:id/submissions", async (req, res) => {
  const id = resourceIdParamSchema.parse(req.params.id);
  await getInvoiceById(id); // 404 NOT_FOUND si no existe
  const attempts = await listAttemptsByInvoice(id);
  res.json({ items: attempts.map(serializeAttempt) });
});

invoicesRouter.get("/:id", async (req, res) => {
  const id = resourceIdParamSchema.parse(req.params.id);
  const detail = await getInvoiceDetail(id);
  res.json({
    invoice: serializeInvoiceDetail(detail.invoice),
    possibleDuplicateOf: detail.possibleDuplicateOf.map(serializePossibleDuplicate),
    attempts: detail.attempts.map(serializeAttempt),
  });
});

invoicesRouter.patch("/:id", async (req, res) => {
  const id = resourceIdParamSchema.parse(req.params.id);
  const body = patchInvoiceHttpSchema.parse(req.body ?? {});
  const invoice = await patchInvoice(id, body);
  res.json({ invoice: serializeInvoiceDetail(invoice) });
});

// B6.4: acciones sobre la factura. `Idempotency-Key` va por header y llega al
// servicio como `idempotencyKey` (confirmación, alcance global) o
// `clientRequestKey` (envío, alcance por factura). El servicio decide replay,
// guards de estado y códigos de error; aquí solo se traduce HTTP.
invoicesRouter.post("/:id/confirm", async (req, res) => {
  const id = resourceIdParamSchema.parse(req.params.id);
  const body = confirmInvoiceHttpSchema.parse(req.body ?? {});
  const result = await confirmInvoice(id, {
    expectedVersion: body.expectedVersion,
    acknowledgeDuplicate: body.acknowledgeDuplicate,
    idempotencyKey: parseIdempotencyKey(req),
  });
  // El contrato responde 200 tanto en confirmación nueva como en replay.
  res.json({ invoice: serializeInvoiceDetail(result.invoice) });
});

invoicesRouter.post("/:id/submit", async (req, res) => {
  const id = resourceIdParamSchema.parse(req.params.id);
  const body = submitInvoiceHttpSchema.parse(req.body ?? {});
  const result = await submitInvoice(id, {
    expectedVersion: body.expectedVersion,
    clientRequestKey: parseIdempotencyKey(req),
  });
  res.status(result.replayed ? 200 : 201).json({
    attempt: serializeAttempt(result.attempt),
    invoiceStatus: result.invoice.status,
  });
});
