import { apiRequest } from "../../lib/api/client";
import type { InvoiceDetailResponse, InvoiceResponse } from "../../lib/api/types";
import type { PatchInvoiceBody } from "./invoice-form";

/** Detalle completo de una factura (líneas, duplicados informativos e intentos). */
export function getInvoiceDetail(id: string, signal?: AbortSignal): Promise<InvoiceDetailResponse> {
  return apiRequest<InvoiceDetailResponse>(`/api/v1/invoices/${id}`, { signal });
}

/**
 * Guarda el borrador (`PATCH`): sin clave de idempotencia — el contrato
 * protege el guardado con `expectedVersion` (lock optimista en el cuerpo).
 * La respuesta trae los totales y la versión del servidor, que mandan.
 */
export function patchInvoice(
  id: string,
  body: PatchInvoiceBody,
  signal?: AbortSignal,
): Promise<InvoiceResponse> {
  return apiRequest<InvoiceResponse>(`/api/v1/invoices/${id}`, { method: "PATCH", body, signal });
}
