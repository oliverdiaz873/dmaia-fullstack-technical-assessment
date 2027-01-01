import { Link, NavLink } from "react-router-dom";

function navLinkClass({ isActive }: { isActive: boolean }): string {
  return `inline-flex min-h-11 items-center rounded-[10px] px-3.5 py-2.5 font-semibold ${
    isActive ? "bg-brand-900 text-white" : "text-ink-2 hover:bg-brand-50 hover:text-brand-950"
  }`;
}

/** Cabecera fija de escritorio/tablet (en móvil la navegación va abajo). */
export function Header() {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
      <div className="mx-auto flex min-h-16 w-full max-w-[1240px] items-center gap-4 px-4 sm:px-6 lg:px-10">
        <Link
          to="/"
          className="flex min-h-11 items-center gap-2.5 text-lg font-extrabold text-brand-950"
          aria-label="DMAIA AI Solutions, ir al inicio"
        >
          <span
            aria-hidden="true"
            className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px] bg-gradient-to-br from-brand-600 to-brand-500 text-[17px] text-white"
          >
            D
          </span>
          <span>
            DMAIA
            <small className="block text-[10.5px] font-semibold tracking-[0.14em] text-ink-3 uppercase">
              Facturación con IA
            </small>
          </span>
        </Link>
        <nav aria-label="Principal" className="ml-auto hidden items-center gap-1 md:flex">
          <NavLink to="/orders/new" className={navLinkClass}>
            Nuevo pedido
          </NavLink>
          <NavLink to="/invoices" className={navLinkClass}>
            Facturas
          </NavLink>
        </nav>
      </div>
    </header>
  );
}
