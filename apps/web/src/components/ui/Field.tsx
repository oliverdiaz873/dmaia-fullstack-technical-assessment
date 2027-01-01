import type { ReactNode } from "react";

/** Clases del control (input/textarea/select) del diseño B7.1. */
export const controlClassName =
  "w-full min-h-11 rounded-[10px] border border-line-2 bg-white px-3 py-2.5 disabled:bg-[#f0f3f6] disabled:text-ink-2 aria-[invalid=true]:border-err aria-[invalid=true]:bg-[#fffafa]";

export interface FieldProps {
  label: ReactNode;
  /** `id` del control asociado (para `htmlFor` y `aria-describedby`). */
  htmlFor?: string;
  hint?: ReactNode;
  /** Id opcional del párrafo de ayuda (para `aria-describedby` del control). */
  hintId?: string;
  error?: ReactNode;
  /** Id opcional del párrafo de error (para `aria-describedby` del control). */
  errorId?: string;
  className?: string;
  children: ReactNode;
}

/** Campo de formulario: etiqueta, control, ayuda y error enlazados por los ids que pase la página. */
export function Field({
  label,
  htmlFor,
  hint,
  hintId,
  error,
  errorId,
  className = "",
  children,
}: FieldProps) {
  return (
    <div className={`mb-4 ${className}`}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-bold text-brand-950">
        {label}
      </label>
      {children}
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-ink-3">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-xs font-semibold text-err">
          {error}
        </p>
      )}
    </div>
  );
}
