import { APP_NAME } from "@dmaia/shared";

/**
 * Página inicial (esqueleto de la etapa 1).
 * En la etapa de implementación cubrirá la presentación comercial de la
 * aplicación (título, beneficios y botón de entrada, responsive).
 */
export function LandingPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col items-center justify-center px-6 py-16 text-center">
      <p className="text-sm font-semibold tracking-widest text-slate-500 uppercase">{APP_NAME}</p>
      <h1 className="mt-4 text-4xl font-bold sm:text-5xl">Facturación asistida por IA</h1>
      <p className="mt-4 max-w-xl text-base text-slate-600">
        Base del proyecto preparada. La construcción de las funcionalidades de pedidos y facturas
        comenzará en la siguiente etapa.
      </p>
    </main>
  );
}
