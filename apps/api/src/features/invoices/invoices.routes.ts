import { Router } from "express";

import { paginatedResponse } from "../../lib/http/pagination.js";
import { resourceIdParamSchema } from "../../lib/http/params.js";
import {
  serializeAttempt,
  serializeInvoiceDetail,
  serializeInvoiceSummary,
  serializePossibleDuplicate,
} from "./http.dto.js";
import { listInvoicesQuerySchema, patchInvoiceHttpSchema } from "./http.schemas.js";
import {
  getInvoiceById,
  getInvoiceDetail,
  listInvoices,
  patchInvoice,
} from "./invoices.service.js";
import { listAttemptsByInvoice } from "./invoices.repository.js";

/**
 * Rutas REST de facturas (B6.3): listados, detalle con duplicados,
 * historial de intentos y PATCH de borrador/rechazada. Confirmación y envío
 * llegarán en B6.4. Solo transporte: schemas estrictos, validación de
 * `:id` y DTOs.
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
