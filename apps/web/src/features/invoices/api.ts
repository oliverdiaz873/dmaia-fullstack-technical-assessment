import { apiRequest } from "../../lib/api/client";
import type {
  InvoiceDetailResponse,
  InvoiceResponse,
  InvoiceStatus,
  InvoiceSummary,
  Paginated,
  SubmitResponse,
} from "../../lib/api/types";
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

export interface ListInvoicesParams {
  status?: InvoiceStatus;
  limit?: number;
  offset?: number;
}

/** Listado paginado de facturas (sin total en el contrato). */
export function listInvoices(
  params: ListInvoicesParams = {},
  signal?: AbortSignal,
): Promise<Paginated<InvoiceSummary>> {
  const query = new URLSearchParams();
  if (params.status) query.set("status", params.status);
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  if (params.offset !== undefined) query.set("offset", String(params.offset));
  const suffix = query.toString();
  return apiRequest<Paginated<InvoiceSummary>>(`/api/v1/invoices${suffix ? `?${suffix}` : ""}`, {
    signal,
  });
}

export interface ConfirmInvoiceBody {
  expectedVersion: number;
  acknowledgeDuplicate?: boolean;
}

/**
 * Confirma un borrador: asigna el número consecutivo una sola vez en el
 * servidor. El duplicado responde 409 sin consumir número; el reintento
 * reconocido va con `acknowledgeDuplicate:true` y clave nueva.
 */
export function confirmInvoice(
  id: string,
  body: ConfirmInvoiceBody,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<InvoiceResponse> {
  return apiRequest<InvoiceResponse>(`/api/v1/invoices/${id}/confirm`, {
    method: "POST",
    body,
    idempotencyKey,
    signal,
  });
}

export interface SubmitInvoiceBody {
  expectedVersion?: number;
}

/**
 * Envía (o reintenta/recupera) la factura al servicio externo simulado.
 * La respuesta es el intento y el nuevo estado; la factura completa se
 * re-lee con `getInvoiceDetail` tras cada resultado.
 */
export function submitInvoice(
  id: string,
  body: SubmitInvoiceBody,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<SubmitResponse> {
  return apiRequest<SubmitResponse>(`/api/v1/invoices/${id}/submit`, {
    method: "POST",
    body,
    idempotencyKey,
    signal,
  });
}
