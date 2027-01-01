import type { ReactNode } from "react";

import { ToastProvider } from "../components/ui/Toast";

/**
 * Proveedores globales de la aplicación.
 * Por ahora solo las notificaciones efímeras (toast); el cliente de datos
 * es `lib/api` sin estado global.
 */
export function Providers({ children }: { children: ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
