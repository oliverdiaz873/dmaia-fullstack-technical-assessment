import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  OrderWithoutInvoiceError,
  PossibleDuplicateError,
  ValidationError,
} from "../../features/errors.js";
import { errorHandler, notFoundHandler } from "./error-handler.js";

/**
 * Tests unitarios del middleware de errores (B6.1): mapeo dominio→HTTP,
 * ZodError→422 sanitizado, Prisma/desconocidos→500 sin stack y 404 uniforme.
 * No tocan la base de datos.
 */
function buildApp() {
  const app = express();
  app.use(express.json({ limit: "100kb" }));

  app.get("/api/v1/domain/order-without-invoice", () => {
    throw new OrderWithoutInvoiceError();
  });
  app.get("/api/v1/domain/possible-duplicate", () => {
    throw new PossibleDuplicateError([
      {
        id: "inv-1",
        number: 7,
        customerNameSnapshot: "Cliente",
        totalCents: 1000,
        confirmedAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
  });
  app.get("/api/v1/domain/validation", () => {
    throw new ValidationError("Campo inválido.");
  });
  app.get("/api/v1/zod", () => {
    z.object({ name: z.string() }).parse({ name: 42, secret: "x" });
  });
  app.get("/api/v1/unknown", () => {
    throw new Error("fallo interno con stack sensible");
  });
  app.post("/api/v1/large", (_req, res) => res.json({ ok: true }));

  app.use("/api", notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe("errorHandler — errores de dominio", () => {
  it("ORDER_WITHOUT_INVOICE → 409 con el código propio", async () => {
    const res = await request(buildApp()).get("/api/v1/domain/order-without-invoice");

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ORDER_WITHOUT_INVOICE");
    expect(res.body.error.message).toContain("factura");
  });

  it("POSSIBLE_DUPLICATE → 409 con details.candidates serializadas", async () => {
    const res = await request(buildApp()).get("/api/v1/domain/possible-duplicate");

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("POSSIBLE_DUPLICATE");
    expect(res.body.error.details.candidates).toHaveLength(1);
    expect(res.body.error.details.candidates[0].id).toBe("inv-1");
  });

  it("VALIDATION_ERROR de dominio → 422", async () => {
    const res = await request(buildApp()).get("/api/v1/domain/validation");

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("errorHandler — ZodError y errores internos", () => {
  it("ZodError → 422 VALIDATION_ERROR con issues sanitizadas (sin valores)", async () => {
    const res = await request(buildApp()).get("/api/v1/zod");

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    const issues = res.body.error.details.issues as { path: string; message: string }[];
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]?.path).toBe("name");
    expect(JSON.stringify(res.body)).not.toContain("fallo interno");
  });

  it("error desconocido → 500 INTERNAL_ERROR sin stack trace", async () => {
    const res = await request(buildApp()).get("/api/v1/unknown");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Error interno del servidor." },
    });
    expect(JSON.stringify(res.body)).not.toContain("stack sensible");
  });

  it("body > 100 KB → 413 VALIDATION_ERROR (límite express.json)", async () => {
    const res = await request(buildApp())
      .post("/api/v1/large")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ blob: "x".repeat(200 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("JSON malformado → 400 VALIDATION_ERROR", async () => {
    const res = await request(buildApp())
      .post("/api/v1/large")
      .set("Content-Type", "application/json")
      .send("{no-es-json");

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("notFoundHandler", () => {
  it("ruta /api/* no registrada → 404 NOT_FOUND uniforme", async () => {
    const res = await request(buildApp()).get("/api/v1/no-existe");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: "NOT_FOUND", message: "Recurso no encontrado." },
    });
  });
});
