import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";

import { BottomNav } from "./BottomNav";
import { Footer } from "./Footer";
import { Header } from "./Header";

/**
 * Layout raíz: cabecera fija, contenido con `Outlet`, pie y navegación
 * inferior móvil. Restaura el scroll al tope en cada cambio de ruta.
 */
export function AppShell() {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-0 focus:left-0 focus:z-[99] focus:bg-brand-900 focus:px-4 focus:py-2.5 focus:text-white"
      >
        Saltar al contenido
      </a>
      <Header />
      <main id="main" className="w-full flex-1">
        <Outlet />
      </main>
      <div className="pb-16 md:pb-0">
        <Footer />
      </div>
      <BottomNav />
    </div>
  );
}
