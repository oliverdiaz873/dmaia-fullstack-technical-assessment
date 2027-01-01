import { Link } from "react-router-dom";

import { buttonClassName } from "../ui/Button";
import { Card } from "../ui/Card";

export function NotFoundPage() {
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-16 sm:px-6">
      <Card className="text-center">
        <p className="text-sm font-extrabold tracking-[0.16em] text-brand-600 uppercase">
          Error 404
        </p>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-brand-950">
          Página no encontrada
        </h1>
        <p className="mx-auto mt-3 max-w-[46ch] text-ink-2">
          La dirección que buscas no existe en esta aplicación.
        </p>
        <div className="mt-6">
          <Link to="/" className={buttonClassName("primary")}>
            Volver al inicio
          </Link>
        </div>
      </Card>
    </div>
  );
}
