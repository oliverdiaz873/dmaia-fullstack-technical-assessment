import { Link } from "react-router-dom";

import { Alert } from "../../components/ui/Alert";
import { buttonClassName } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";

/**
 * Marcador de ruta del PR de fundación (B7.3 PR 1): la captura e
 * interpretación real de pedidos llega en el PR 2.
 */
export function NewOrderPage() {
  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-10 sm:px-6 lg:px-10">
      <h1 className="text-[clamp(26px,3.4vw,36px)] font-extrabold tracking-tight text-brand-950">
        Nuevo pedido
      </h1>
      <p className="mt-2 max-w-[68ch] text-ink-2">
        Aquí escribirás el pedido en lenguaje natural y la aplicación armará el borrador de factura.
      </p>
      <Card className="mt-6 max-w-[720px]">
        <Alert variant="info" title="Pantalla en construcción">
          La captura e interpretación de pedidos se activa en la siguiente etapa de implementación.
          El diseño, la navegación y los servicios de la aplicación ya están disponibles.
        </Alert>
        <div className="mt-5">
          <Link to="/" className={buttonClassName("ghost")}>
            Volver al inicio
          </Link>
        </div>
      </Card>
    </div>
  );
}
