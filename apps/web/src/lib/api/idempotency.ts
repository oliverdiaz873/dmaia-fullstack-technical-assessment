/**
 * Claves de idempotencia del cliente web: un UUID nuevo por cada acción
 * intencional (crear orden, guardar, confirmar, enviar), enviado solo por
 * la cabecera `Idempotency-Key` (nunca en el body). El reintento de la
 * *misma* solicitud en curso reutiliza la clave vía `ActionGuard`; un
 * reintento deliberado tras un veredicto genera una clave nueva.
 */
export function newIdempotencyKey(prefix?: string): string {
  const uuid =
    typeof globalThis.crypto !== "undefined" && "randomUUID" in globalThis.crypto
      ? globalThis.crypto.randomUUID()
      : Array.from({ length: 16 }, () =>
          Math.floor(Math.random() * 256)
            .toString(16)
            .padStart(2, "0"),
        ).join("");
  const raw = prefix ? `${prefix}-${uuid}` : uuid;
  return raw.length > 128 ? raw.slice(0, 128) : raw;
}
