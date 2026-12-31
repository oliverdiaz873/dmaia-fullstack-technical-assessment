import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";

import app from "../../app.js";
import { confirmInvoice } from "./confirm.service.js";
import { createDraft } from "./invoices.service.js";
import { submitInvoice } from "./submission.service.js";
import { computeSubmissionPayloadHash } from "./invoice-payload.js";
import type { InvoiceWithRelations } from "./invoices.repository.js";

// Carga apps/api/.env si existe (mismo archivo que usa Prisma CLI).
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Sin .env: se usa el entorno del proceso (DATABASE_URL debe estar definido).
}

/**
 * Pruebas de integración HTTP de facturas (B6.3) con Supertest: listado,
 * detalle con líneas/duplicados/intentos, historial de submissions y PATCH
 * (happy path, VERSION_CONFLICT, NOT_EDITABLE, IMMUTABLE,
 * SUBMISSION_IN_PROGRESS, rechazo de campos internos). Los fixtures se crean
 * con los servicios B2/B4/B5; todo se elimina en afterAll y el contador se
 * restaura.
 */
const prisma = new PrismaClient();

const invoiceIds: string[] = [];
const orderIds: string[] = [];
const customerNormalizedNames: string[] = [];
let counterExistedBefore = false;
let counterNextBefore = 1;
let connected = false;

function uniqueSuffix(): string {
  return (
    randomUUID()
      .replace(/[^a-z]/gi, "")
      .slice(0, 12) || "x"
  );
}

async function trackInvoice(invoice: InvoiceWithRelations): Promise<void> {
  invoiceIds.push(invoice.id);
  orderIds.push(invoice.order.id);
  const normalized = invoice.customer?.normalizedName;
  if (normalized !== undefined && !customerNormalizedNames.includes(normalized)) {
    customerNormalizedNames.push(normalized);
  }
}

async function makeDraft(
  customerName: string,
  lines: { description: string; quantity: number; unitPriceCents: number }[] = [
    { description: "producto detallado", quantity: 1, unitPriceCents: 100000 },
  ],
): Promise<InvoiceWithRelations> {
  const result = await createDraft({
    rawText: `B6.3 ${uniqueSuffix()}`,
    idempotencyKey: `k-${randomUUID()}`,
    customerName,
    taxMode: "EXCLUDED",
    lines,
  });
  await trackInvoice(result.invoice);
  return result.invoice;
}

async function makeConfirmed(
  customerName: string,
  lines?: { description: string; quantity: number; unitPriceCents: number }[],
): Promise<InvoiceWithRelations> {
  const draft = await makeDraft(customerName, lines);
  const confirmed = await confirmInvoice(draft.id, { expectedVersion: draft.version });
  await trackInvoice(confirmed.invoice);
  return confirmed.invoice;
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL no está definida: crea la BD local (Etapa 3) y ponla en apps/api/.env.",
    );
  }
  await prisma.$connect();
  connected = true;
  const counter = await prisma.invoiceCounter.findUnique({ where: { id: 1 } });
  counterExistedBefore = counter !== null;
  counterNextBefore = counter?.nextNumber ?? 1;
}, 30_000);

afterAll(async () => {
  if (!connected) {
    await prisma.$disconnect();
    return;
  }
  if (invoiceIds.length > 0) {
    await prisma.externalAttempt.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  if (orderIds.length > 0) {
    await prisma.invoice.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }
  if (customerNormalizedNames.length > 0) {
    await prisma.customer.deleteMany({
      where: { normalizedName: { in: customerNormalizedNames } },
    });
  }
  if (counterExistedBefore) {
    await prisma.invoiceCounter.upsert({
      where: { id: 1 },
      create: { id: 1, nextNumber: counterNextBefore },
      update: { nextNumber: counterNextBefore },
    });
  } else {
    await prisma.invoiceCounter.deleteMany({ where: { id: 1 } });
  }
  await prisma.$disconnect();
}, 30_000);

describe("B6.3: GET /api/v1/invoices", () => {
  it("lista resúmenes con filtro por status y paginación", async () => {
    const draft = await makeDraft(`Cliente Lista ${uniqueSuffix()}`);

    const res = await request(app).get("/api/v1/invoices?status=DRAFT&limit=100");
    expect(res.status).toBe(200);
    const row = res.body.items.find((i: { id: string }) => i.id === draft.id);
    expect(row).toBeDefined();
    expect(row).toMatchObject({ id: draft.id, status: "DRAFT", number: null });
    expect(row).not.toHaveProperty("lines");
    expect(row).not.toHaveProperty("taxRateBps");
    expect(row).not.toHaveProperty("signatureHash");
    expect(res.body.limit).toBe(100);
    expect(res.body.offset).toBe(0);

    const paged = await request(app).get("/api/v1/invoices?limit=1&offset=0");
    expect(paged.body.items).toHaveLength(1);
    const badStatus = await request(app).get("/api/v1/invoices?status=NOPE");
    expect(badStatus.status).toBe(422);
  });
});

describe("B6.3: GET /api/v1/invoices/:id", () => {
  it("detalle con líneas, possibleDuplicateOf e intentos", async () => {
    const customerName = `Cliente DetHTTP ${uniqueSuffix()}`;
    const lines = [{ description: "artículo gemelo", quantity: 2, unitPriceCents: 40000 }];
    const first = await makeDraft(customerName, lines);
    const second = await makeDraft(customerName, lines);
    const c1 = await confirmInvoice(first.id, { expectedVersion: first.version });
    const c2 = await confirmInvoice(second.id, {
      expectedVersion: second.version,
      acknowledgeDuplicate: true,
    });
    await trackInvoice(c1.invoice);
    await trackInvoice(c2.invoice);

    const res = await request(app).get(`/api/v1/invoices/${second.id}`);

    expect(res.status).toBe(200);
    expect(res.body.invoice.id).toBe(second.id);
    expect(res.body.invoice.lines).toHaveLength(1);
    expect(res.body.invoice.lines[0].description).toBe("artículo gemelo");
    expect(res.body.possibleDuplicateOf.map((d: { id: string }) => d.id)).toContain(first.id);
    expect(res.body.attempts).toEqual([]);

    const hidden = JSON.stringify(res.body);
    for (const field of [
      "taxRateBps",
      "signatureHash",
      "confirmationRequestHash",
      "confirmationIdempotencyKey",
      "customerId",
      "clientRequestKey",
      "requestHash",
      "responsePayload",
    ]) {
      expect(hidden).not.toContain(`"${field}"`);
    }
  });

  it("inexistente → 404 NOT_FOUND", async () => {
    const res = await request(app).get("/api/v1/invoices/no-existe");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});

describe("B6.3: GET /api/v1/invoices/:id/submissions", () => {
  it("historial cronológico de intentos sin campos internos", async () => {
    const invoice = await makeConfirmed(`Cliente SubHist ${uniqueSuffix()}`);
    const submitted = await submitInvoice(invoice.id, {});
    expect(submitted.attempt.status).toBe("ACCEPTED");

    const res = await request(app).get(`/api/v1/invoices/${invoice.id}/submissions`);

    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      id: submitted.attempt.id,
      externalIdempotencyKey: submitted.attempt.externalIdempotencyKey,
      status: "ACCEPTED",
      confirmationCode: submitted.attempt.confirmationCode,
    });
    const json = JSON.stringify(res.body);
    for (const field of ["clientRequestKey", "requestHash", "responsePayload", "invoiceId"]) {
      // invoiceId no es secreto pero no forma parte del contrato del item.
      expect(json).not.toContain(`"${field}"`);
    }

    const missing = await request(app).get("/api/v1/invoices/no-existe/submissions");
    expect(missing.status).toBe(404);
  });
});

describe("B6.3: PATCH /api/v1/invoices/:id", () => {
  it("edita un DRAFT: 200 con totales del servidor y version++", async () => {
    const draft = await makeDraft(`Cliente Patch ${uniqueSuffix()}`, [
      { description: "cuadro", quantity: 1, unitPriceCents: 50000 },
    ]);

    const res = await request(app)
      .patch(`/api/v1/invoices/${draft.id}`)
      .send({
        expectedVersion: draft.version,
        customerName: "Cliente Renombrado",
        lines: [
          { description: "cuadro grande", quantity: 2, unitPriceCents: 60000, discountBps: 0 },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.invoice.customerNameSnapshot).toBe("Cliente Renombrado");
    expect(res.body.invoice.version).toBe(draft.version + 1);
    // 2 × 60000 = 120000 subtotal; ITBIS 18% = 21600; total 141600.
    expect(res.body.invoice.totalCents).toBe(141600);
    expect(res.body.invoice.lines[0].description).toBe("cuadro grande");
    const hidden = JSON.stringify(res.body.invoice);
    expect(hidden).not.toContain('"taxRateBps"');
    expect(hidden).not.toContain('"signatureHash"');
  });

  it("VERSION_CONFLICT con expectedVersion vencida → 409", async () => {
    const draft = await makeDraft(`Cliente VC ${uniqueSuffix()}`);
    const res = await request(app)
      .patch(`/api/v1/invoices/${draft.id}`)
      .send({ expectedVersion: draft.version + 99, customerName: "Otro" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("VERSION_CONFLICT");
  });

  it("NOT_EDITABLE sobre CONFIRMED e IMMUTABLE sobre ACCEPTED → 409", async () => {
    const confirmed = await makeConfirmed(`Cliente NE ${uniqueSuffix()}`);
    const res1 = await request(app)
      .patch(`/api/v1/invoices/${confirmed.id}`)
      .send({ expectedVersion: confirmed.version, customerName: "X" });
    expect(res1.status).toBe(409);
    expect(res1.body.error.code).toBe("NOT_EDITABLE");

    const submitted = await submitInvoice(confirmed.id, {});
    expect(submitted.attempt.status).toBe("ACCEPTED");
    const accepted = await prisma.invoice.findUniqueOrThrow({ where: { id: confirmed.id } });
    const res2 = await request(app)
      .patch(`/api/v1/invoices/${confirmed.id}`)
      .send({ expectedVersion: accepted.version, customerName: "X" });
    expect(res2.status).toBe(409);
    expect(res2.body.error.code).toBe("IMMUTABLE");
  });

  it("SUBMISSION_IN_PROGRESS con intento PENDING sobre factura editable → 409", async () => {
    // REJECTED es editable y puede tener un envío en vuelo: plantar PENDING.
    const draft = await makeDraft(`Cliente SPI ${uniqueSuffix()}`, [
      { description: "horas de servicio", quantity: 1, unitPriceCents: 50000 },
    ]);
    const confirmed = await confirmInvoice(draft.id, { expectedVersion: draft.version });
    await trackInvoice(confirmed.invoice);
    const rejected = await submitInvoice(confirmed.invoice.id, {});
    expect(rejected.attempt.status).toBe("REJECTED");
    await prisma.externalAttempt.create({
      data: {
        invoiceId: draft.id,
        externalIdempotencyKey: `ext_test_${uniqueSuffix()}`,
        attemptNumber: 1,
        status: "PENDING",
        payloadHash: computeSubmissionPayloadHash(rejected.invoice),
        sentAt: new Date(),
      },
    });

    const res = await request(app)
      .patch(`/api/v1/invoices/${draft.id}`)
      .send({ expectedVersion: rejected.invoice.version, customerName: "X" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SUBMISSION_IN_PROGRESS");
  });

  it("campos internos en el body → 422; PATCH inexistente → 404", async () => {
    const draft = await makeDraft(`Cliente Rechazo ${uniqueSuffix()}`);

    for (const field of ["taxRateBps", "status", "number", "signatureHash", "idempotencyKey"]) {
      const res = await request(app)
        .patch(`/api/v1/invoices/${draft.id}`)
        .send({ expectedVersion: draft.version, [field]: "valor" });
      expect(res.status).toBe(422);
    }

    const missing = await request(app)
      .patch("/api/v1/invoices/no-existe")
      .send({ expectedVersion: 1 });
    expect(missing.status).toBe(404);
  });
});
