import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";

import { DomainError } from "../../features/errors.js";

/**
 * Middleware centralizado de errores HTTP (B6.1).
 *
 * Traduce errores de dominio, de Zod y errores internos a un sobre estable
 * `{ error: { code, message, details? } }` sin filtrar stack traces, errores
 * Prisma crudos ni detalles internos. Los endpoints de negocio se montan en
 * B6.2–B6.4; este middleware ya es el único punto de traducción.
 */

/**
 * Correspondencia dominio → HTTP. `NOT_FOUND` → 404, `VALIDATION_ERROR` →
 * 422, `INTERNAL_ERROR` → 500 y cualquier otro código de dominio → 409
 * (incluye `ORDER_WITHOUT_INVOICE`, añadido al catálogo público en B6.1).
 */
function statusForDomainCode(code: string): number {
  switch (code) {
    case "NOT_FOUND":
      return 404;
    case "VALIDATION_ERROR":
      return 422;
    case "INTERNAL_ERROR":
      return 500;
    default:
      return 409;
  }
}

/** Issues de Zod sanitizadas: solo ruta, código y mensaje (sin valores recibidos). */
function sanitizeIssues(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    code: issue.code,
    message: issue.message,
  }));
}

function isPrismaError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError ||
    error instanceof Prisma.PrismaClientValidationError ||
    error instanceof Prisma.PrismaClientRustPanicError ||
    error instanceof Prisma.PrismaClientInitializationError
  );
}

/** Errores de body-parser (`express.json`) llevan `status`/`type` propios. */
function isBodyParserError(error: unknown): error is { status?: number; type?: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { type?: unknown }).type === "string" &&
    (error as { type: string }).type.startsWith("entity.")
  );
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express exige 4 parámetros para reconocer el error middleware
  _next: NextFunction,
): void {
  if (error instanceof DomainError) {
    const status = statusForDomainCode(error.code);
    res.status(status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    });
    return;
  }

  if (error instanceof z.ZodError) {
    res.status(422).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "La solicitud no superó la validación.",
        details: { issues: sanitizeIssues(error) },
      },
    });
    return;
  }

  if (isBodyParserError(error)) {
    const status = typeof error.status === "number" && error.status < 500 ? error.status : 400;
    res.status(status).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "El cuerpo de la solicitud es inválido o excede el tamaño permitido.",
      },
    });
    return;
  }

  if (isPrismaError(error)) {
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Error interno del servidor." },
    });
    return;
  }

  res.status(500).json({
    error: { code: "INTERNAL_ERROR", message: "Error interno del servidor." },
  });
}

/** 404 uniforme para rutas `/api/*` no registradas (se monta antes del error handler). */
export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({
    error: { code: "NOT_FOUND", message: "Recurso no encontrado." },
  });
}
