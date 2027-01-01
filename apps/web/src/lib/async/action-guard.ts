/**
 * Guardia de acciones en curso: mientras una acción (crear, guardar,
 * confirmar, enviar…) está pendiente, las llamadas repetidas con la misma
 * clave —p. ej. un doble clic— reciben la misma promesa en vez de ejecutar
 * dos veces. Al terminar, la clave queda libre.
 */
export class ActionGuard {
  readonly #pending = new Map<string, Promise<unknown>>();
  readonly #listeners = new Set<() => void>();

  isPending(key: string): boolean {
    return this.#pending.has(key);
  }

  /**
   * Versión/moneda de cambio para `useSyncExternalStore`: cambia en cada
   * alta y baja de una acción, para que los componentes se re-rendericen.
   */
  #version = 0;

  get version(): number {
    return this.#version;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #notify(): void {
    this.#version++;
    for (const listener of this.#listeners) listener();
  }

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.#pending.get(key);
    if (existing) return existing as Promise<T>;

    const promise = (async () => fn())();
    this.#pending.set(key, promise);
    this.#notify();
    const cleanup = () => {
      if (this.#pending.get(key) === promise) {
        this.#pending.delete(key);
        this.#notify();
      }
    };
    // Rama separada: limpia tanto en éxito como en error sin tragar el rechazo.
    void promise.then(cleanup, cleanup);
    return promise;
  }
}

/** Instancia compartida por toda la aplicación. */
export const actionGuard = new ActionGuard();
