import { createBrowserRouter } from "react-router-dom";

import { AppShell } from "../components/layout/AppShell";
import { NotFoundPage } from "../components/layout/NotFoundPage";
import { InvoiceDetailPage } from "../features/invoices/InvoiceDetailPage";
import { InvoiceListPage } from "../features/invoices/InvoiceListPage";
import { LandingPage } from "../features/landing/LandingPage";
import { NewOrderPage } from "../features/orders/NewOrderPage";

/**
 * Rutas de la aplicación (B7.3 PR 1 — fundación).
 * Las rutas ya están previstas con el layout definitivo; pedidos,
 * edición/envío e historial se implementan en los PR siguientes.
 */
export const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { index: true, element: <LandingPage /> },
      { path: "orders/new", element: <NewOrderPage /> },
      { path: "invoices", element: <InvoiceListPage /> },
      { path: "invoices/:id", element: <InvoiceDetailPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
