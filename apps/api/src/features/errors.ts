/**
 * Errores de dominio con código estable del catálogo de `api-design.md`.
 * La capa HTTP (B6) los mapea a su status HTTP correspondiente; los
 * servicios/repositorios solo lanzan estas clases (o errores de validación
 * de Zod / de Prisma, que la capa HTTP también deberá traducir).
 */
export class DomainError extends Error {
  readonly code: string;
  /** Datos adicionales para el `details` del sobre de error HTTP (B6). */
  readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.details = details;
  }
}

export class IdempotencyKeyReusedError extends DomainError {
  constructor() {
    super(
      "IDEMPOTENCY_KEY_REUSED",
      "La clave de idempotencia ya se usó con un contenido diferente.",
    );
  }
}

export class InvoiceNotFoundError extends DomainError {
  constructor() {
    super("NOT_FOUND", "Factura no encontrada.");
  }
}

export class OrderNotFoundError extends DomainError {
  constructor() {
    super("NOT_FOUND", "Pedido no encontrado.");
  }
}

export class OrderWithoutInvoiceError extends DomainError {
  constructor() {
    super("ORDER_WITHOUT_INVOICE", "La orden existe pero no tiene factura asociada.");
  }
}

export class VersionConflictError extends DomainError {
  constructor() {
    super("VERSION_CONFLICT", "La versión esperada no coincide con la versión actual.");
  }
}

export class InvoiceNotEditableError extends DomainError {
  constructor() {
    super("NOT_EDITABLE", "Solo se pueden editar facturas en estado DRAFT o REJECTED.");
  }
}

export class InvoiceImmutableError extends DomainError {
  constructor() {
    super("IMMUTABLE", "Una factura aceptada es inmutable.");
  }
}

export class InvalidStateError extends DomainError {
  constructor(message = "La acción no aplica al estado actual de la factura.") {
    super("INVALID_STATE", message);
  }
}

export class ValidationError extends DomainError {
  constructor(message: string) {
    super("VALIDATION_ERROR", message);
  }
}

/** Candidata de duplicado expuesta en `details.candidates` (api-design §confirm). */
export interface DuplicateCandidate {
  id: string;
  number: number | null;
  customerNameSnapshot: string;
  totalCents: number;
  confirmedAt: Date | null;
}

export class PossibleDuplicateError extends DomainError {
  constructor(candidates: DuplicateCandidate[]) {
    super(
      "POSSIBLE_DUPLICATE",
      "Ya existe una factura confirmada con la misma firma en los últimos 30 días.",
      { candidates },
    );
  }
}

/**
 * La fila única `InvoiceCounter id=1` no existe (seed de la Etapa 3 no
 * aplicado). Es un error de configuración del servidor, no del cliente:
 * se mapea a 500 en la capa HTTP (B6).
 */
export class InvoiceCounterNotInitializedError extends DomainError {
  constructor() {
    super(
      "INTERNAL_ERROR",
      "Contador de facturas no inicializado: falta la fila InvoiceCounter id=1 (seed).",
    );
  }
}

export class NotConfirmedError extends DomainError {
  constructor() {
    super("NOT_CONFIRMED", "Solo se puede enviar una factura en estado CONFIRMED o posterior.");
  }
}

export class SubmissionInProgressError extends DomainError {
  constructor() {
    super("SUBMISSION_IN_PROGRESS", "Ya hay un envío en curso para esta factura.");
  }
}

export class AlreadyAcceptedError extends DomainError {
  constructor(confirmationCode: string | null) {
    super(
      "ALREADY_ACCEPTED",
      "La factura ya fue aceptada por el servicio externo; no admite envíos nuevos.",
      { confirmationCode },
    );
  }
}

export class NoCorrectionMadeError extends DomainError {
  constructor() {
    super(
      "NO_CORRECTION_MADE",
      "La factura fue rechazada y el contenido enviado no cambió: corrige el borrador antes de reenviar.",
    );
  }
}

export class ExternalKeyPayloadConflictError extends DomainError {
  constructor() {
    super(
      "EXTERNAL_KEY_PAYLOAD_CONFLICT",
      "La clave externa de la operación ya se usó con un contenido diferente.",
    );
  }
}

export class StateUncertainError extends DomainError {
  constructor() {
    super(
      "STATE_UNCERTAIN",
      "No se pudo determinar el resultado del envío anterior; la factura queda congelada. Reintenta la conciliación.",
    );
  }
}
