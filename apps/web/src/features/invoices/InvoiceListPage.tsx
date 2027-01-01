import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { Alert } from "../../components/ui/Alert";
import { Button, buttonClassName } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { StatusPill } from "../../components/ui/StatusPill";
import { usePendingAction } from "../../hooks/use-pending-action";
import { describeApiError } from "../../lib/api/errors";
import type { InvoiceStatus, InvoiceSummary } from "../../lib/api/types";
import { formatCents, formatInvoiceNumber } from "../../lib/money";
import { formatDateTime } from "./AttemptList";
import { listInvoices } from "./api";
import {
  INVOICE_PAGE_SIZE,
  appendInvoicePage,
  filterLoadedInvoices,
  isLastPage,
} from "./list-state";

type StatusFilter = "ALL" | InvoiceStatus;

const FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: "ALL", label: "Todas" },
  { value: "DRAFT", label: "Borrador" },
  { value: "CONFIRMED", label: "Confirmada" },
  { value: "SUBMISSION_UNCERTAIN", label: "Envío incierto" },
  { value: "REJECTED", label: "Rechazada" },
  { value: "ACCEPTED", label: "Aceptada" },
];

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/**
 * Historial de facturas (B7.3 PR 4): filtro por estado en el servidor,
 * búsqueda local sobre lo cargado y paginación acumulativa con «Cargar
 * más». El contrato no devuelve totales, así que no se muestran conteos.
 */
export function InvoiceListPage() {
  const { run } = usePendingAction();
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<InvoiceSummary[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [moreError, setMoreError] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const seqRef = useRef(0);

  const loadFirst = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++seqRef.current;
      const isCurrent = () => seq === seqRef.current && !signal?.aborted;
      // Si había un «Cargar más» en vuelo, su respuesta quedará descartada
      // por la secuencia; el indicador tampoco debe quedar bloqueado.
      setLoadingMore(false);
      setLoadError(null);
      try {
        const res = await listInvoices(
          { status: filter === "ALL" ? undefined : filter, limit: INVOICE_PAGE_SIZE, offset: 0 },
          signal,
        );
        if (!isCurrent()) return;
        setItems(res.items);
        setOffset(res.items.length);
        setHasMore(!isLastPage(res.items.length, INVOICE_PAGE_SIZE));
      } catch (error) {
        if (!isCurrent() || isAbortError(error)) return;
        setItems([]);
        setLoadError(error);
      }
    },
    [filter],
  );

  useEffect(() => {
    const controller = new AbortController();
    setItems(null);
    setOffset(0);
    setHasMore(false);
    setMoreError(null);
    setLoadingMore(false);
    void loadFirst(controller.signal);
    return () => controller.abort();
  }, [loadFirst]);

  const visible = useMemo(() => filterLoadedInvoices(items ?? [], search), [items, search]);
  const moreInfo = moreError ? describeApiError(moreError) : null;

  const handleLoadMore = () => {
    const seq = seqRef.current;
    // La clave incluye la secuencia de carga: si un «Cargar más» anterior
    // sigue en vuelo tras un cambio de filtro, la guardia no debe bloquear
    // la nueva petición (su respuesta ya se descarta por `seq`).
    void run(`list-more:${seq}`, async () => {
      setLoadingMore(true);
      setMoreError(null);
      try {
        const res = await listInvoices({
          status: filter === "ALL" ? undefined : filter,
          limit: INVOICE_PAGE_SIZE,
          offset,
        });
        if (seq !== seqRef.current) return;
        setItems((prev) => appendInvoicePage(prev ?? [], res.items));
        setOffset((current) => current + res.items.length);
        setHasMore(!isLastPage(res.items.length, INVOICE_PAGE_SIZE));
      } catch (error) {
        if (seq === seqRef.current) setMoreError(error);
      } finally {
        if (seq === seqRef.current) setLoadingMore(false);
      }
    });
  };

  const handleClear = () => {
    setSearch("");
    setFilter("ALL");
  };

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 sm:px-6 lg:px-10">
      <div className="flex flex-wrap items-end justify-between gap-3 pt-7 pb-1.5">
        <div>
          <h1 className="text-[clamp(26px,3.4vw,36px)] font-extrabold tracking-tight text-brand-950">
            Facturas
          </h1>
          <p className="mt-2 text-ink-2">
            {items === null
              ? "Cargando facturas…"
              : `Mostrando ${visible.length} de ${items.length} facturas cargadas. Pulsa «Ver» para abrir el detalle.`}
          </p>
        </div>
        <Link to="/orders/new" className={buttonClassName("primary")}>
          + Nueva factura
        </Link>
      </div>

      <div className="pb-12">
        <div
          className="mt-4 mb-4 flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Filtrar por estado"
        >
          {FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              data-testid={`filter-${option.value}`}
              aria-pressed={filter === option.value}
              onClick={() => setFilter(option.value)}
              className={`min-h-10 rounded-full border px-3.5 py-2 text-[13px] font-semibold ${
                filter === option.value
                  ? "border-brand-900 bg-brand-900 text-white"
                  : "border-line-2 bg-white text-ink-2 hover:border-brand-500 hover:text-brand-700"
              }`}
            >
              {option.label}
            </button>
          ))}
          <div className="w-full sm:ml-auto sm:w-auto sm:min-w-[240px]">
            <label htmlFor="hist-search" className="sr-only">
              Buscar por cliente o número (solo en las facturas cargadas)
            </label>
            <input
              id="hist-search"
              data-testid="hist-search"
              type="search"
              value={search}
              placeholder="Buscar por cliente o n.º…"
              onChange={(e) => setSearch(e.target.value)}
              className="min-h-11 w-full rounded-[10px] border border-line-2 bg-white px-3 py-2.5"
            />
            <p className="mt-1 text-xs text-ink-3">
              La búsqueda filtra solo las facturas cargadas en esta página.
            </p>
          </div>
        </div>

        {loadError ? (
          <Card className="max-w-[720px]">
            <Alert variant="error" title={describeApiError(loadError).title}>
              <p>{describeApiError(loadError).message}</p>
            </Alert>
            <div className="mt-5">
              <Button variant="ghost" data-testid="btn-retry-load" onClick={() => void loadFirst()}>
                Reintentar
              </Button>
            </div>
          </Card>
        ) : items === null ? (
          <div className="grid gap-3" aria-label="Cargando facturas">
            <div className="skeleton h-16 w-full" />
            <div className="skeleton h-16 w-full" />
            <div className="skeleton h-16 w-2/3" />
          </div>
        ) : visible.length === 0 ? (
          <Card className="p-9 text-center text-ink-2">
            <b className="mb-1.5 block text-base text-brand-950">Ninguna factura coincide</b>
            Prueba con otro filtro o limpia la búsqueda.
            <div className="mt-4">
              <Button variant="ghost" data-testid="btn-clear-list" onClick={handleClear}>
                Limpiar filtros
              </Button>
            </div>
          </Card>
        ) : (
          <>
            <table className="w-full table-fixed border-collapse rounded-[14px] bg-white shadow-card max-md:block">
              <caption className="sr-only">
                Facturas cargadas (en móvil se muestran como tarjetas)
              </caption>
              <colgroup className="max-md:hidden">
                <col className="w-[12%]" />
                <col className="w-[34%]" />
                <col className="w-[20%]" />
                <col className="w-[18%]" />
                <col className="w-[16%]" />
              </colgroup>
              <thead className="max-md:sr-only">
                <tr>
                  {["N.º", "Cliente", "Estado", "Total", "Acción"].map((heading) => (
                    <th
                      key={heading}
                      scope="col"
                      className="border-b-2 border-line bg-[#f8fafc] px-3.5 py-3 text-left text-[11.5px] font-extrabold tracking-[0.08em] text-ink-3 uppercase"
                    >
                      {heading}
                      {heading === "Acción" && <span className="sr-only">Ver detalle</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="max-md:block">
                {visible.map((invoice) => (
                  <tr
                    key={invoice.id}
                    data-testid="hist-row"
                    className="mb-3 block rounded-xl border border-line bg-white p-1.5 shadow-card max-md:hover:bg-brand-50 md:mb-0 md:rounded-none md:border-0 md:p-0 md:shadow-none md:odd:bg-white"
                  >
                    <td
                      data-label="N.º"
                      className="flex items-center justify-between gap-3.5 border-b border-line px-3.5 py-2.5 text-sm md:table-cell md:border-b"
                    >
                      <span className="text-[11.5px] font-bold tracking-[0.06em] text-ink-3 uppercase md:hidden">
                        N.º
                      </span>
                      <span className="font-extrabold text-brand-950 tabular-nums">
                        {formatInvoiceNumber(invoice.number)}
                      </span>
                    </td>
                    <td
                      data-label="Cliente"
                      className="flex items-center justify-between gap-3.5 border-b border-line px-3.5 py-2.5 text-sm md:table-cell md:border-b"
                    >
                      <span className="text-[11.5px] font-bold tracking-[0.06em] text-ink-3 uppercase md:hidden">
                        Cliente
                      </span>
                      <span className="font-bold text-brand-950">
                        {invoice.customerNameSnapshot}
                        <span className="sr-only">
                          {" "}
                          · creada el {formatDateTime(invoice.createdAt)}
                        </span>
                      </span>
                    </td>
                    <td
                      data-label="Estado"
                      className="flex items-center justify-between gap-3.5 border-b border-line px-3.5 py-2.5 text-sm md:table-cell md:border-b"
                    >
                      <span className="text-[11.5px] font-bold tracking-[0.06em] text-ink-3 uppercase md:hidden">
                        Estado
                      </span>
                      <StatusPill status={invoice.status} />
                    </td>
                    <td
                      data-label="Total"
                      className="flex items-center justify-between gap-3.5 border-b border-line px-3.5 py-2.5 text-sm md:table-cell md:border-b"
                    >
                      <span className="text-[11.5px] font-bold tracking-[0.06em] text-ink-3 uppercase md:hidden">
                        Total
                      </span>
                      <span className="font-bold whitespace-nowrap tabular-nums">
                        {formatCents(invoice.totalCents)}
                      </span>
                    </td>
                    <td
                      data-label=""
                      className="flex items-center justify-end px-3.5 py-2.5 text-sm md:table-cell"
                    >
                      <Link
                        to={`/invoices/${invoice.id}`}
                        data-testid="btn-open-invoice"
                        className={buttonClassName("ghost", "min-h-10 px-3.5 py-2 text-sm")}
                      >
                        Ver
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {moreInfo && (
              <Alert variant="error" title={moreInfo.title} className="mt-4">
                <p>{moreInfo.message}</p>
              </Alert>
            )}
            {hasMore && (
              <div className="mt-5 text-center">
                <Button
                  variant="ghost"
                  data-testid="btn-load-more"
                  loading={loadingMore}
                  disabled={loadingMore}
                  onClick={handleLoadMore}
                >
                  Cargar más facturas
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
