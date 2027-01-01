import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "ghost" | "soft" | "dangerSoft";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-brand-700 text-white hover:bg-brand-600",
  ghost: "border-line-2 bg-white text-brand-950 hover:border-brand-600",
  soft: "border-transparent bg-brand-50 text-brand-700 hover:bg-brand-50/70",
  dangerSoft: "border-transparent bg-err-bg text-err hover:bg-err-bg/60",
};

/** Clases compartidas por `<Button>` y por enlaces con aspecto de botón. */
export function buttonClassName(variant: ButtonVariant = "primary", extra = ""): string {
  return [
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-[11px] border px-5 py-3 text-center font-bold transition-colors",
    "disabled:cursor-not-allowed disabled:opacity-55",
    VARIANT_CLASSES[variant],
    extra,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** Muestra un spinner y deshabilita el botón (protección contra dobles clics). */
  loading?: boolean;
  children: ReactNode;
}

export function Button({
  variant = "primary",
  loading = false,
  disabled = false,
  type = "button",
  className = "",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClassName(variant, className)}
      {...rest}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current opacity-50 border-t-current"
        />
      )}
      {children}
    </button>
  );
}
