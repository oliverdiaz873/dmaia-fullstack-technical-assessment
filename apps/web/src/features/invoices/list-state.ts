import type { InvoiceSummary } from "../../lib/api/types";

/** Tamaño de página del listado (el contrato no devuelve total de filas). */
export const INVOICE_PAGE_SIZE = 20;

/** Agrega una página entrante a lo cargado, sin duplicar ids ya presentes. */
export function appendInvoicePage(
  existing: InvoiceSummary[],
  incoming: InvoiceSummary[],
): InvoiceSummary[] {
  const seen = new Set(existing.map((invoice) => invoice.id));
  return [...existing, ...incoming.filter((invoice) => !seen.has(invoice.id))];
}

/**
 * Sin total en el contrato, una página con menos de `limit` filas es la
 * última; una página exactamente llena puede tener una continuación vacía.
 */
export function isLastPage(receivedCount: number, limit: number): boolean {
  return receivedCount < limit;
}

/**
 * Búsqueda **local** sobre las facturas ya cargadas (el servidor no ofrece
 * búsqueda por texto): coincide por nombre de cliente o por número formateado.
 */
export function filterLoadedInvoices(items: InvoiceSummary[], search: string): InvoiceSummary[] {
  const query = search.trim().toLowerCase();
  if (query.length === 0) return items;
  return items.filter(
    (invoice) =>
      invoice.customerNameSnapshot.toLowerCase().includes(query) ||
      (invoice.number !== null && invoice.number.toString().padStart(4, "0").includes(query)) ||
      (invoice.number !== null && invoice.number.toString().includes(query)),
  );
}
