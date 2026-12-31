import { createBrowserRouter } from "react-router-dom";

import { LandingPage } from "../features/landing/LandingPage";

/**
 * Rutas de la aplicación.
 * Etapa 1: solo la ruta raíz con un esqueleto de página inicial.
 * Las rutas de pedidos/facturas se agregarán en etapas posteriores.
 */
export const router = createBrowserRouter([
  {
    path: "/",
    element: <LandingPage />,
  },
]);
