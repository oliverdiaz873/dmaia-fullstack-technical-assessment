/**
 * Retención de la clave de idempotencia ante fallos de transporte.
 *
 * Patrón (generaliza el de `NewOrderPage`): la página genera la clave dentro
 * del handler —nunca en render ni efectos— y la retiene junto a la huella
 * del cuerpo. Solo se reutiliza en un reintento cuando el error fue
 * `NETWORK_ERROR` **y** la huella sigue siendo idéntica; ante cualquier
 * respuesta del servidor (éxito, veredicto de negocio o error HTTP) la
 * retención se limpia y la siguiente acción intencional genera clave nueva.
 * La huella debe incluir todo lo que el servidor hashea (p. ej. en
 * confirmación: factura, versión y `acknowledgeDuplicate`).
 */
export interface RetainedRequest {
  key: string;
  fingerprint: string;
}

/** Huella determinista para cuerpos planos de petición (primitivos serializables). */
export function requestFingerprint(...parts: Array<string | number | boolean | null>): string {
  return JSON.stringify(parts);
}

export class RetainedKeyStore {
  #current: RetainedRequest | null = null;

  /** Clave retenida reutilizable para esta huella exacta, o `null`. */
  peek(fingerprint: string): string | null {
    return this.#current?.fingerprint === fingerprint ? this.#current.key : null;
  }

  retain(key: string, fingerprint: string): void {
    this.#current = { key, fingerprint };
  }

  clear(): void {
    this.#current = null;
  }
}
