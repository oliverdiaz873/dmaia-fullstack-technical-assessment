import { useCallback, useSyncExternalStore } from "react";

import { actionGuard } from "../lib/async/action-guard";

/**
 * Protección contra dobles clics para acciones async de la UI.
 * `run(clave, fn)` ejecuta `fn` una sola vez mientras está en curso (las
 * llamadas repetidas devuelven la misma promesa); `isPending(clave)`
 * alimenta `disabled`/`loading` de botones.
 */
export function usePendingAction() {
  const version = useSyncExternalStore(
    (onChange) => actionGuard.onChange(onChange),
    () => actionGuard.version,
    () => actionGuard.version,
  );
  void version; // fuerza re-render en cada cambio de la guardia

  const run = useCallback(
    <T>(key: string, fn: () => Promise<T>): Promise<T> => actionGuard.run(key, fn),
    [],
  );
  const isPending = useCallback((key: string): boolean => actionGuard.isPending(key), []);

  return { run, isPending };
}
