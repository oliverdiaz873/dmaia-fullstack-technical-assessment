import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

export type ToastVariant = "success" | "error" | "info";

interface ToastItem {
  id: number;
  message: string;
  variant: ToastVariant;
}

interface ToastApi {
  showToast: (message: string, variant?: ToastVariant) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const VARIANT_CLASS: Record<ToastVariant, string> = {
  success: "bg-brand-950",
  info: "bg-brand-950",
  error: "bg-[#8f1d13]",
};

/**
 * Aviso efímero inferior (patrón del prototipo B7.1): una sola notificación
 * a la vez, `aria-live="polite"`, se retira sola a los ~4 segundos.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const showToast = useCallback<ToastApi["showToast"]>((message, variant = "info") => {
    window.clearTimeout(timer.current);
    setToast({ id: Date.now(), message, variant });
    timer.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className={`fixed bottom-[84px] left-1/2 z-[70] w-[min(92vw,560px)] -translate-x-1/2 animate-fade-in rounded-xl px-5 py-3.5 text-center text-sm font-semibold text-white shadow-pop md:bottom-6 ${VARIANT_CLASS[toast.variant]}`}
        >
          {toast.message}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast debe usarse dentro de <ToastProvider>.");
  return ctx;
}
