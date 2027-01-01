import { APP_NAME } from "@dmaia/shared";

export function Footer() {
  return (
    <footer className="border-t border-line bg-white py-7 text-[13px] text-ink-3">
      <div className="mx-auto flex w-full max-w-[1240px] flex-wrap justify-between gap-x-6 gap-y-2 px-4 sm:px-6 lg:px-10">
        <span>{APP_NAME} · Facturación asistida por IA</span>
        <span>El servicio externo de facturación es un simulador; no se conecta a la DGII.</span>
      </div>
    </footer>
  );
}
