import { ApiError } from "./errors";

export interface ApiRequestInit {
  method?: string;
  body?: unknown;
  /** Clave de idempotencia de la acción (header; ver `idempotency.ts`). */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

interface ErrorEnvelope {
  error?: { code?: unknown; message?: unknown; details?: unknown };
}

/**
 * Fallo de transporte (al enviar o al leer el cuerpo): el servidor pudo
 * haber procesado la solicitud, así que la UI conserva la clave de
 * idempotencia y reintenta la misma petición en vez de crear un duplicado.
 */
function toNetworkError(cause: unknown): ApiError {
  return new ApiError(
    0,
    "NETWORK_ERROR",
    "No se pudo contactar el servidor. Revisa tu conexión e inténtalo de nuevo.",
    cause instanceof Error ? { cause: cause.message } : undefined,
  );
}

function parseJson(text: string): unknown {
  if (text.trim().length === 0) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Cliente HTTP mínimo sobre `fetch`, mismo origen (`/api/v1/...` vía proxy
 * de Vite en desarrollo y preview). Traduce el sobre de error del contrato
 * a `ApiError`; un fallo de red se expone como `NETWORK_ERROR` (status 0)
 * para que la UI pueda distinguir «sin servidor» de «error de negocio».
 */
export async function apiRequest<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;

  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method,
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    });
  } catch (cause) {
    throw toNetworkError(cause);
  }

  // La lectura del cuerpo también es transporte: si se interrumpe a mitad
  // (el servidor ya pudo guardar el recurso), se clasifica igual que un
  // fallo de red para conservar la clave de idempotencia. Solo las
  // respuestas de error cuyo cuerpo sí se lee siguen el camino HTTP válido.
  let responseText: string;
  try {
    responseText = await response.text();
  } catch (cause) {
    throw toNetworkError(cause);
  }

  const payload = parseJson(responseText);
  if (!response.ok) {
    const envelope = (payload ?? {}) as ErrorEnvelope;
    const code = typeof envelope.error?.code === "string" ? envelope.error.code : "INTERNAL_ERROR";
    const message =
      typeof envelope.error?.message === "string" && envelope.error.message.length > 0
        ? envelope.error.message
        : "Error interno del servidor.";
    throw new ApiError(response.status, code, message, envelope.error?.details);
  }
  return payload as T;
}
