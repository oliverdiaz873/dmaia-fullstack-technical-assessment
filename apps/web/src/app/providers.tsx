import type { ReactNode } from "react";

/**
 * Proveedores globales de la aplicación.
 * Etapa 1: sin proveedores todavía; este componente marca dónde irán
 * (tema, cliente de datos, etc.) cuando se implementen funcionalidades.
 */
export function Providers({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
