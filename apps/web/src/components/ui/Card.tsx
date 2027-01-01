import type { HTMLAttributes, ReactNode } from "react";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** `md`: padding generoso (contenido); `sm`: padding compacto. */
  padding?: "md" | "sm";
  children: ReactNode;
}

/** Tarjeta blanca del diseño B7.1: borde suave, radio 14 y sombra ligera. */
export function Card({ padding = "md", className = "", children, ...rest }: CardProps) {
  return (
    <div
      className={`rounded-[14px] border border-line bg-card shadow-card ${padding === "md" ? "p-5 sm:p-7" : "p-4 sm:p-5"} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
