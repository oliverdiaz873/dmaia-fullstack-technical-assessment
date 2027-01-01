import type { ReactNode } from "react";

export type AlertVariant = "info" | "success" | "warning" | "error";

const VARIANT_CLASSES: Record<AlertVariant, string> = {
  info: "border-info-border bg-info-bg text-info",
  success: "border-ok-border bg-ok-bg text-ok",
  warning: "border-warn-border bg-warn-bg text-warn",
  error: "border-err-border bg-err-bg text-err",
};

const VARIANT_ICONS: Record<AlertVariant, string> = {
  info: "ℹ",
  success: "✓",
  warning: "⚠",
  error: "⛔",
};

export interface AlertProps {
  variant?: AlertVariant;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}

/** Aviso de estado: color + icono + texto (nunca solo color). */
export function Alert({ variant = "info", title, children, className = "" }: AlertProps) {
  return (
    <div
      role={variant === "error" ? "alert" : undefined}
      className={`flex gap-2.5 rounded-xl border px-4 py-3.5 text-sm ${VARIANT_CLASSES[variant]} ${className}`}
    >
      <span aria-hidden="true" className="shrink-0">
        {VARIANT_ICONS[variant]}
      </span>
      <div>
        {title && <b className="mb-0.5 block">{title}</b>}
        {children}
      </div>
    </div>
  );
}
