import { NavLink } from "react-router-dom";

const ITEMS = [
  { to: "/", label: "Inicio", icon: "⌂", end: true },
  { to: "/orders/new", label: "Nuevo", icon: "✎", end: false },
  { to: "/invoices", label: "Facturas", icon: "≣", end: false },
] as const;

/** Barra de navegación inferior móvil (pulgar), visible solo <768px. */
export function BottomNav() {
  return (
    <nav
      aria-label="Principal (móvil)"
      className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-3 border-t border-line-2 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {ITEMS.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }: { isActive: boolean }) =>
            `grid min-h-[58px] place-items-center gap-0.5 text-[11.5px] font-bold ${
              isActive ? "text-brand-700" : "text-ink-2"
            }`
          }
        >
          <span aria-hidden="true" className="text-lg leading-none">
            {item.icon}
          </span>
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}
