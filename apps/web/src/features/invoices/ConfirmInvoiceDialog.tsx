import { useEffect, useRef } from "react";

import { Alert } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import type { ApiErrorInfo } from "../../lib/api/errors";
import type { DuplicateCandidate, InvoiceDetail } from "../../lib/api/types";
import { formatCents, formatInvoiceNumber } from "../../lib/money";
import { formatDateTime } from "./AttemptList";

export interface ConfirmInvoiceDialogProps {
  open: boolean;
  /**
   * Elemento que abrió el diálogo (capturado en el clic, antes de que el
   * `autoFocus` interno mueva el foco). Al cerrar, el foco vuelve a él.
   */
  opener?: HTMLElement | null;
  /**
   * Destino alternativo si el opener ya no está en el documento al cerrar
   * (p. ej. «Confirmar factura» se desmonta cuando DRAFT pasa a CONFIRMED).
   */
  fallbackFocus?: HTMLElement | null;
  invoice: InvoiceDetail;
  /** Candidatas del 409 `POSSIBLE_DUPLICATE` (del error, no del GET). */
  candidates: DuplicateCandidate[] | null;
  acknowledge: boolean;
  onAcknowledgeChange: (value: boolean) => void;
  pending: boolean;
  errorInfo: ApiErrorInfo | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmación de factura: resume el coste, exige el reconocimiento
 * explícito si el servidor reporta un posible duplicado y gestiona el
 * foco (trap simple con Tab, Esc sin confirmar, restauración al cerrar).
 * El número consecutivo lo asigna el servidor una sola vez al confirmar.
 */
export function ConfirmInvoiceDialog({
  open,
  opener,
  fallbackFocus,
  invoice,
  candidates,
  acknowledge,
  onAcknowledgeChange,
  pending,
  errorInfo,
  onConfirm,
  onCancel,
}: ConfirmInvoiceDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  // Refs para que el efecto de ciclo de vida ( Escape / trap / foco ) se
  // suscriba una sola vez por apertura y no se re-ejecute en cada render.
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const openerRef = useRef<HTMLElement | null>(null);
  const fallbackRef = useRef<HTMLElement | null>(null);
  fallbackRef.current = fallbackFocus ?? null;

  useEffect(() => {
    if (!open) return;
    // El opener llega ya capturado desde el clic; el fallback cubre usos
    // sin prop (p. ej. apertura programática).
    openerRef.current =
      opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!pendingRef.current) onCancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      );
      if (!focusables || focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const restoreTo = openerRef.current;
      openerRef.current = null;
      // Si el opener sigue montado (cancelar/Escape) el foco vuelve a él;
      // si desapareció (confirmación exitosa cambia el estado de la
      // factura), se usa el destino alternativo estable.
      if (restoreTo?.isConnected) {
        restoreTo.focus();
      } else {
        fallbackRef.current?.focus();
      }
    };
  }, [open, opener]);

  if (!open) return null;

  const hasCandidates = candidates !== null && candidates.length > 0;
  const lineCount = invoice.lines.length;

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-brand-950/55 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !pending) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="max-h-[calc(100dvh-32px)] w-full max-w-[520px] overflow-y-auto rounded-2xl bg-white p-6 shadow-pop"
      >
        <h2 id="confirm-title" className="text-xl font-extrabold text-brand-950">
          Confirmar factura
        </h2>
        <p className="mt-2 text-ink-2">
          {invoice.customerNameSnapshot} recibirá el número consecutivo siguiente y el contenido
          quedará sellado. {lineCount} {lineCount === 1 ? "línea" : "líneas"} · Subtotal{" "}
          {formatCents(invoice.subtotalCents)} + ITBIS {formatCents(invoice.itbisCents)} ={" "}
          <strong className="text-brand-950">{formatCents(invoice.totalCents)}</strong>.
        </p>

        {hasCandidates && (
          <>
            <Alert variant="warning" title="Posible duplicado" className="mt-4">
              Ya existe una factura confirmada con el mismo contenido en los últimos 30 días:
              <ul className="mt-1.5 grid gap-1">
                {candidates.map((candidate) => (
                  <li key={candidate.id}>
                    <strong>{formatInvoiceNumber(candidate.number)}</strong>
                    {candidate.customerNameSnapshot ? ` · ${candidate.customerNameSnapshot}` : ""}
                    {candidate.totalCents !== undefined
                      ? ` · ${formatCents(candidate.totalCents)}`
                      : ""}
                    {candidate.confirmedAt
                      ? ` · confirmada el ${formatDateTime(candidate.confirmedAt)}`
                      : ""}
                  </li>
                ))}
              </ul>
              Confirmar todavía no consumió número.
            </Alert>
            <label className="mt-3.5 flex cursor-pointer items-start gap-2.5 rounded-xl border border-warn-border bg-warn-bg px-3.5 py-3 text-sm text-[#6d4c00]">
              <input
                type="checkbox"
                data-testid="ack-duplicate"
                checked={acknowledge}
                disabled={pending}
                onChange={(e) => onAcknowledgeChange(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700"
              />
              <span>
                Reconozco que puede ser un duplicado y aun así quiero confirmar como factura nueva.
              </span>
            </label>
          </>
        )}

        {errorInfo && (
          <Alert variant="error" title={errorInfo.title} className="mt-4">
            <p>{errorInfo.message}</p>
            {errorInfo.hint && <p className="mt-1 text-[13px] opacity-90">{errorInfo.hint}</p>}
          </Alert>
        )}

        <div className="mt-5 flex flex-wrap gap-2.5">
          <Button
            autoFocus
            variant="ghost"
            disabled={pending}
            onClick={onCancel}
            className="flex-1 basis-40"
          >
            Cancelar
          </Button>
          <Button
            variant="primary"
            data-testid="btn-confirm-do"
            loading={pending}
            disabled={pending || (hasCandidates && !acknowledge)}
            onClick={onConfirm}
            className="flex-1 basis-40"
          >
            Confirmar y asignar número
          </Button>
        </div>
      </div>
    </div>
  );
}
