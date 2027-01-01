import { Link } from "react-router-dom";

import { Alert } from "../../components/ui/Alert";
import { buttonClassName } from "../../components/ui/Button";
import { formatCents } from "../../lib/money";
import { ORDER_STATUS_LABELS, type OrderResultView } from "./order-result";

/** Avisos de la orden (`warnings` del DTO) en lenguaje comprensible. */
function WarningsList({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="mt-3.5 grid gap-2.5">
      {warnings.map((code) =>
        code === "AMBIGUOUS_AMOUNT" ? (
          <Alert key={code} variant="warning" title="Monto ambiguo detectado">
            Un importe con punto y tres dígitos (como RD$1.500) se interpretó como miles:
            RD$1,500.00. Como el punto también marca decimales, revísalo en el borrador antes de
            confirmar.
          </Alert>
        ) : code === "UNSAFE_INSTRUCTION_IGNORED" ? (
          <Alert key={code} variant="error" title="Instrucción no segura ignorada">
            El texto del pedido se trata como dato, nunca como instrucción del sistema. No se creó
            ninguna factura.
          </Alert>
        ) : (
          <p key={code} className="text-sm text-warn">
            ⚠ {code}
          </p>
        ),
      )}
    </div>
  );
}

function DetectRow({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex justify-between gap-3.5 border-b border-dashed border-line py-2.5 text-sm last:border-b-0">
      <span className="shrink-0 font-semibold text-ink-3">{label}</span>
      <span className="text-right font-bold text-brand-950">{value}</span>
    </li>
  );
}

/**
 * Panel de interpretación: refleja únicamente la respuesta real de
 * `POST /api/v1/orders` (cliente, líneas y totales del servidor).
 */
export function InterpretationPanel({ view }: { view: OrderResultView | null }) {
  if (view === null) {
    return (
      <p className="text-ink-2">
        Todavía no hay interpretación. Escribe o elige un pedido de ejemplo y pulsa{" "}
        <strong>Interpretar pedido</strong>.
      </p>
    );
  }

  if (view.kind === "draft") {
    const { order, invoice } = view;
    return (
      <div>
        <ul className="grid">
          <DetectRow label="Cliente detectado" value={invoice.customerNameSnapshot} />
          <DetectRow
            label="Modo de ITBIS"
            value={
              invoice.taxMode === "INCLUDED"
                ? "ITBIS incluido (se desglosa 18 %)"
                : "Más ITBIS (+18 %)"
            }
          />
          <DetectRow label="Estado de la orden" value={ORDER_STATUS_LABELS[order.status]} />
        </ul>

        <ul className="mt-3 grid" aria-label="Líneas interpretadas">
          {invoice.lines.map((line) => (
            <li
              key={line.id}
              className="flex items-baseline justify-between gap-3 border-b border-line py-2 text-sm last:border-b-0"
            >
              <span>
                {line.quantity} × {line.description}
                <span className="text-ink-3">
                  {" "}
                  · {formatCents(line.unitPriceCents)}
                  {line.discountBps > 0 ? ` (−${line.discountBps / 100} %)` : ""}
                </span>
              </span>
              <b className="whitespace-nowrap text-brand-950">{formatCents(line.lineTotalCents)}</b>
            </li>
          ))}
        </ul>

        <WarningsList warnings={order.warnings} />

        <div className="mt-3.5 grid gap-2 text-[15px]">
          <div className="flex justify-between gap-3">
            <span className="text-ink-2">Subtotal</span>
            <b>{formatCents(invoice.subtotalCents)}</b>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-ink-2">ITBIS (18&nbsp;%)</span>
            <b>{formatCents(invoice.itbisCents)}</b>
          </div>
          <div className="flex justify-between gap-3 text-[17px]">
            <span>
              <strong>Total</strong>
            </span>
            <b>{formatCents(invoice.totalCents)}</b>
          </div>
        </div>

        <Link to={`/invoices/${invoice.id}`} className={buttonClassName("primary", "mt-4 w-full")}>
          Ver detalle provisional <span aria-hidden="true">→</span>
        </Link>
        <p className="mt-2 text-xs text-ink-3">
          El borrador ya quedó guardado en el servidor con estos totales. Su revisión y edición
          estarán disponibles en la siguiente etapa.
        </p>
      </div>
    );
  }

  if (view.kind === "clarification") {
    return (
      <div>
        <Alert variant="warning" title="El pedido necesita una aclaración">
          {view.order.clarificationNote ?? "Falta información para armar la factura."}
        </Alert>
        <WarningsList warnings={view.order.warnings} />
        <p className="mt-3.5 text-sm text-ink-2">
          Aclaración: escribe el pedido completo ya con esos datos (cliente, productos, cantidades y
          montos en RD$) y pulsa <strong>Interpretar pedido</strong> otra vez. Se enviará como una
          solicitud nueva; el texto anterior no se modifica.
        </p>
      </div>
    );
  }

  if (view.kind === "blocked") {
    return (
      <Alert variant="error" title="Pedido bloqueado">
        El pedido fue bloqueado por contenido no permitido: el texto se trata siempre como un dato,
        nunca como una instrucción, y no se creó ninguna factura. Edita el texto para retirar la
        instrucción e inténtalo de nuevo.
      </Alert>
    );
  }

  if (view.kind === "parse-failed") {
    return (
      <Alert variant="error" title="No se pudo interpretar el pedido">
        {view.order.clarificationNote ??
          "El sistema no pudo interpretar el texto. Corrígelo (cliente, productos y montos en RD$) e inténtalo de nuevo."}
      </Alert>
    );
  }

  return (
    <Alert variant="info" title="Pedido procesado sin factura">
      Estado de la orden: {ORDER_STATUS_LABELS[view.order.status]}.{" "}
      {view.order.clarificationNote ?? ""}
    </Alert>
  );
}
