import type { DuplicateCandidate } from "./types";

/**
 * Error de la capa API: conserva el sobre del contrato
 * `{ error: { code, message, details? } }` y el status HTTP.
 * `NETWORK_ERROR` (status 0) y `INTERNAL_ERROR` son códigos del cliente
 * para fallos sin sobre válido del servidor.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ApiErrorInfo {
  /** Titular corto para mostrar al usuario. */
  title: string;
  /** Mensaje comprensible (el del servidor si existe). */
  message: string;
  /** Siguiente paso sugerido, si aplica. */
  hint?: string;
}

const FALLBACK_INFO: ApiErrorInfo = {
  title: "Algo salió mal",
  message:
    "No pudimos completar la operación. Inténtalo de nuevo y, si persiste, comparte el código del error.",
};

const CODE_INFO: Record<string, ApiErrorInfo> = {
  VALIDATION_ERROR: {
    title: "Revisa los datos",
    message: "Algunos datos no superaron la validación del servidor.",
    hint: "Corrige los campos marcados y vuelve a intentarlo.",
  },
  NOT_FOUND: {
    title: "No encontrado",
    message: "El recurso que buscas no existe o ya no está disponible.",
    hint: "Vuelve al historial de facturas.",
  },
  ORDER_WITHOUT_INVOICE: {
    title: "Pedido sin factura",
    message: "Este pedido no generó una factura (puede estar en aclaración o bloqueado).",
  },
  VERSION_CONFLICT: {
    title: "La factura cambió",
    message: "Alguien más modificó esta factura mientras la editabas.",
    hint: "Recarga la factura para ver la versión actual antes de guardar.",
  },
  INVALID_STATE: {
    title: "Acción no disponible",
    message: "La acción no aplica al estado actual de la factura.",
  },
  NOT_EDITABLE: {
    title: "Factura sellada",
    message: "Una factura confirmada o con envío incierto ya no se puede editar.",
  },
  IMMUTABLE: {
    title: "Factura aceptada",
    message: "Una factura aceptada es inmutable: no admite cambios.",
  },
  POSSIBLE_DUPLICATE: {
    title: "Posible duplicado",
    message: "Ya existe una factura confirmada con el mismo contenido en los últimos 30 días.",
    hint: "Si es una recompra legítima, reconócelo para confirmar de todos modos.",
  },
  IDEMPOTENCY_KEY_REUSED: {
    title: "Solicitud duplicada",
    message: "Esta solicitud ya se procesó con un contenido diferente.",
  },
  NOT_CONFIRMED: {
    title: "Falta confirmar",
    message: "Primero confirma la factura (así recibe su número) y luego podrás enviarla.",
  },
  SUBMISSION_IN_PROGRESS: {
    title: "Envío en curso",
    message: "Ya hay un envío en curso para esta factura.",
    hint: "Espera unos segundos y vuelve a intentarlo.",
  },
  ALREADY_ACCEPTED: {
    title: "Ya aceptada",
    message: "La factura ya fue aceptada por el servicio externo; no admite envíos nuevos.",
  },
  NO_CORRECTION_MADE: {
    title: "Sin cambios por enviar",
    message: "La factura fue rechazada y el contenido enviado no cambió.",
    hint: "Corrige el borrador, guárdalo y luego reenvíalo.",
  },
  EXTERNAL_KEY_PAYLOAD_CONFLICT: {
    title: "Conflicto de envío",
    message: "La operación externa ya se usó con un contenido diferente.",
    hint: "Recarga la factura para ver su estado real.",
  },
  STATE_UNCERTAIN: {
    title: "Envío incierto",
    message: "No se pudo determinar el resultado del envío anterior; la factura queda congelada.",
    hint: "Reintenta la conciliación; no edites el contenido.",
  },
  NETWORK_ERROR: {
    title: "Sin conexión",
    message: "No pudimos contactar el servidor.",
    hint: "Revisa tu conexión e inténtalo de nuevo.",
  },
  INTERNAL_ERROR: {
    title: "Error del servidor",
    message: "Ocurrió un error interno al procesar la solicitud.",
  },
};

/** Traduce cualquier error capturado a un mensaje comprensible (sin filtrar internos). */
export function describeApiError(error: unknown): ApiErrorInfo {
  if (error instanceof ApiError) {
    const known = CODE_INFO[error.code];
    if (known) {
      return error.code === "VALIDATION_ERROR" || error.code === "INTERNAL_ERROR"
        ? { ...known, message: error.message || known.message }
        : known;
    }
    return { title: FALLBACK_INFO.title, message: error.message || FALLBACK_INFO.message };
  }
  return FALLBACK_INFO;
}

/** `details.issues` de un 422 de validación (ruta/código/mensaje sanitizados por el servidor). */
export function getValidationIssues(
  error: unknown,
): Array<{ path: string; code: string; message: string }> {
  if (!(error instanceof ApiError) || typeof error.details !== "object" || error.details === null) {
    return [];
  }
  const issues = (error.details as { issues?: unknown }).issues;
  if (!Array.isArray(issues)) return [];
  return issues.filter(
    (i): i is { path: string; code: string; message: string } =>
      typeof i === "object" &&
      i !== null &&
      typeof (i as { path?: unknown }).path === "string" &&
      typeof (i as { message?: unknown }).message === "string",
  );
}

/** Candidatas de duplicado de un 409 `POSSIBLE_DUPLICATE`. */
export function getDuplicateCandidates(error: unknown): DuplicateCandidate[] {
  if (!(error instanceof ApiError) || typeof error.details !== "object" || error.details === null) {
    return [];
  }
  const candidates = (error.details as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return [];
  return candidates.filter(
    (c): c is DuplicateCandidate =>
      typeof c === "object" && c !== null && typeof (c as { id?: unknown }).id === "string",
  );
}

/** Código de confirmación expuesto por un 409 `ALREADY_ACCEPTED`. */
export function getConfirmationCode(error: unknown): string | null {
  if (!(error instanceof ApiError) || typeof error.details !== "object" || error.details === null) {
    return null;
  }
  const code = (error.details as { confirmationCode?: unknown }).confirmationCode;
  return typeof code === "string" && code.length > 0 ? code : null;
}
