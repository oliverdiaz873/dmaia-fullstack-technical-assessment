import { Link } from "react-router-dom";
import { APP_NAME } from "@dmaia/shared";

import { Card } from "../../components/ui/Card";
import { StatusPill } from "../../components/ui/StatusPill";
import { buttonClassName } from "../../components/ui/Button";

const BENEFITS = [
  {
    icon: "💬",
    title: "Escribe como hablas",
    text: "Sin formularios eternos: pega el pedido tal cual te llega por WhatsApp o en persona.",
  },
  {
    icon: "✎",
    title: "Revisa antes de confirmar",
    text: "Cliente, líneas, descuentos e ITBIS en un borrador editable. Nada se envía sin tu autorización.",
  },
  {
    icon: "🛡",
    title: "Sin duplicados",
    text: "Reintentos seguros con la misma clave externa: si no hubo respuesta, reintentas sin crear otra factura.",
  },
] as const;

const STEPS = [
  {
    title: "Escribe el pedido",
    text: "Lenguaje natural, con el cliente, los productos y los montos en RD$.",
  },
  {
    title: "Revisa el borrador",
    text: "Corrige cantidades, precios y descripciones. El subtotal, el ITBIS y el total se recalculan al instante.",
  },
  {
    title: "Confirma y envía",
    text: "Se asigna el número consecutivo una sola vez y el servicio externo responde: aceptada, rechazada o sin respuesta.",
  },
] as const;

const MOCK_LINES = [
  { label: "2 × sillas · RD$1,500.00", amount: "RD$3,000.00" },
  { label: "1 × mesa · RD$4,000.00", amount: "RD$4,000.00" },
  { label: "ITBIS (18 %)", amount: "RD$1,260.00" },
] as const;

/**
 * Página inicial definitiva (B7.3): puerto fiel de la landing aprobada en
 * el prototipo B7.1 — propuesta de valor, ejemplo resuelto, beneficios y
 * pasos, con el CTA principal hacia la captura de pedidos.
 */
export function LandingPage() {
  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 sm:px-6 lg:px-10">
      <div className="grid items-center gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:py-16">
        <div>
          <p className="text-xs font-extrabold tracking-[0.16em] text-brand-600 uppercase">
            {APP_NAME}
          </p>
          <h1 className="mt-3 text-[clamp(34px,5.2vw,56px)] leading-[1.12] font-extrabold tracking-[-0.03em] text-brand-950">
            De un mensaje de WhatsApp a una factura{" "}
            <span className="text-brand-600">lista para enviar</span>
          </h1>
          <p className="mt-4 max-w-[52ch] text-lg text-ink-2">
            Escribe el pedido como lo dirías normalmente. La aplicación interpreta cliente,
            productos y montos, arma un borrador editable y calcula el ITBIS del 18&nbsp;% para que
            solo confirmes y envíes.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link to="/orders/new" className={buttonClassName("primary", "max-sm:w-full")}>
              Crear una factura <span aria-hidden="true">→</span>
            </Link>
            <Link to="/invoices" className={buttonClassName("ghost", "max-sm:w-full")}>
              Ver facturas
            </Link>
          </div>
          <p className="mt-3 text-[13px] text-ink-3">
            El servicio externo es un simulador: nunca se conecta a la DGII ni envía datos reales.
          </p>
        </div>

        <Card padding="md" aria-label="Ejemplo de factura interpretada">
          <h2 className="text-base font-bold text-brand-950">
            Así se vería tu pedido interpretado
          </h2>
          <p className="mt-3 rounded-[10px] border border-line bg-brand-50 px-3.5 py-3 text-sm">
            “Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una y 1 mesa a RD$4,000, más ITBIS.”
          </p>
          <div className="mt-4 grid gap-2 text-sm">
            <div className="flex items-center justify-between gap-3 border-b border-dashed border-line pb-2">
              <span>Muebles Sol</span>
              <StatusPill status="DRAFT" />
            </div>
            {MOCK_LINES.map((line) => (
              <div
                key={line.label}
                className="flex justify-between gap-3 border-b border-dashed border-line pb-2"
              >
                <span>{line.label}</span>
                <span>{line.amount}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-baseline justify-between">
            <span>Total</span>
            <b className="text-2xl text-brand-950">RD$8,260.00</b>
          </div>
          <p className="mt-2 text-xs text-ink-3">
            Ejemplo ilustrativo con datos ficticios del set de pruebas.
          </p>
        </Card>
      </div>

      <div className="grid gap-4 py-3 md:grid-cols-3">
        {BENEFITS.map((b) => (
          <Card key={b.title} padding="sm">
            <div aria-hidden="true" className="mb-2.5 text-[22px]">
              {b.icon}
            </div>
            <h3 className="mb-1.5 text-base font-bold text-brand-950">{b.title}</h3>
            <p className="text-sm text-ink-2">{b.text}</p>
          </Card>
        ))}
      </div>

      <h2 className="mt-6 mb-3.5 text-xl font-bold text-brand-950">Cómo funciona</h2>
      <div className="grid gap-4 pb-14 md:grid-cols-3">
        {STEPS.map((s, i) => (
          <Card key={s.title} padding="sm">
            <p className="text-xs font-extrabold tracking-[0.12em] text-brand-600 uppercase">
              Paso {i + 1}
            </p>
            <h3 className="mt-1.5 mb-1.5 text-base font-bold text-brand-950">{s.title}</h3>
            <p className="text-sm text-ink-2">{s.text}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
