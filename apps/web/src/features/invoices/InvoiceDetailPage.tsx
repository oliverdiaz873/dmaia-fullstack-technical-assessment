import { Link, useParams } from "react-router-dom";

import { Alert } from "../../components/ui/Alert";
import { buttonClassName } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";

/**
 * Marcador de ruta del PR de fundación (B7.3 PR 1): el editor/detalle real
 * de la factura llega en los PR 3 y 4.
 */
export function InvoiceDetailPage() {
  const { id } = useParams();

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-10 sm:px-6 lg:px-10">
      <h1 className="text-[clamp(26px,3.4vw,36px)] font-extrabold tracking-tight text-brand-950">
        Detalle de factura
      </h1>
      {id && (
        <p className="mt-2 text-sm text-ink-3">
          Referencia:{" "}
          <code className="rounded bg-[#f0f4f8] px-1.5 py-0.5 font-mono text-xs">{id}</code>
        </p>
      )}
      <Card className="mt-6 max-w-[720px]">
        <Alert variant="info" title="Pantalla en construcción">
          El borrador editable, la confirmación y el envío se activan en siguientes etapas de
          implementación.
        </Alert>
        <div className="mt-5">
          <Link to="/invoices" className={buttonClassName("ghost")}>
            Volver a facturas
          </Link>
        </div>
      </Card>
    </div>
  );
}
