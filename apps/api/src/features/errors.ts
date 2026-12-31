/**
 * Errores de dominio con código estable del catálogo de `api-design.md`.
 * La capa HTTP (B6) los mapea a su status HTTP correspondiente; los
 * servicios/repositorios solo lanzan estas clases (o errores de validación
 * de Zod / de Prisma, que la capa HTTP también deberá traducir).
 */
export class DomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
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
