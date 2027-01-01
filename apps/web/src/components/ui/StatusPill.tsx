import type { InvoiceStatus } from "../../lib/api/types";

/** Etiquetas y colores de estado (B7.1): siempre texto + punto, nunca solo color. */
export const INVOICE_STATUS_META: Record<InvoiceStatus, { label: string; className: string }> = {
  DRAFT: { label: "Borrador", className: "border-draft-border bg-draft-bg text-draft-text" },
  CONFIRMED: { label: "Confirmada", className: "border-info-border bg-info-bg text-info" },
  SUBMISSION_UNCERTAIN: {
    label: "Envío incierto",
    className: "border-warn-border bg-warn-bg text-warn",
  },
  REJECTED: { label: "Rechazada", className: "border-err-border bg-err-bg text-err" },
  ACCEPTED: { label: "Aceptada", className: "border-ok-border bg-ok-bg text-ok" },
};

export function StatusPill({ status }: { status: InvoiceStatus }) {
  const meta = INVOICE_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-[7px] whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-bold ${meta.className}`}
    >
      <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-current" />
      {meta.label}
    </span>
  );
}
