import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";

import app from "../../app.js";
import { confirmInvoice } from "./confirm.service.js";
import { createDraft } from "./invoices.service.js";
import { computeSubmissionPayloadHash } from "./invoice-payload.js";
import type { InvoiceWithRelations } from "./invoices.repository.js";

// Carga apps/api/.env si existe (mismo archivo que usa Prisma CLI).
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Sin .env: se usa el entorno del proceso (DATABASE_URL debe estar definido).
}

/**
 * Pruebas de integración HTTP de las acciones B6.4 con Supertest:
 * `POST /api/v1/invoices/:id/confirm` (confirmación, replay por
 * `confirmationRequestHash`, POSSIBLE_DUPLICATE) y
 * `POST /api/v1/invoices/:id/submit` (envío, replay por `clientRequestKey`,
 * rechazo/corrección, NO_RESPONSE del «Colmado Brisa» y su recuperación,
 * concurrencia con la misma clave). Los fixtures se crean con los servicios
 * B2/B4; los submits reales ejercitan el simulador determinista (B5). Todo
 * lo creado —incluido el ledger `ext_*`— se elimina en afterAll.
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
  if (!invoiceIds.includes(invoice.id)) {
    invoiceIds.push(invoice.id);
  }
  if (!orderIds.includes(invoice.order.id)) {
    orderIds.push(invoice.order.id);
  }
  const normalized = invoice.customer?.normalizedName;
  if (normalized !== undefined && !customerNormalizedNames.includes(normalized)) {
    customerNormalizedNames.push(normalized);
  }
}

async function makeDraft(
  customerName: string,
  lines: { description: string; quantity: number; unitPriceCents: number }[] = [
    { description: "artículo detallado", quantity: 1, unitPriceCents: 100000 },
  ],
): Promise<InvoiceWithRelations> {
  const result = await createDraft({
    rawText: `B6.4 ${uniqueSuffix()}`,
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

const HIDDEN_INVOICE_FIELDS = [
  "taxRateBps",
  "signatureHash",
  "confirmationRequestHash",
  "confirmationIdempotencyKey",
  "customerId",
];
const HIDDEN_ATTEMPT_FIELDS = ["clientRequestKey", "requestHash", "responsePayload", "invoiceId"];

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL no está definida: crea la BD local (Etapa 3) y ponla en apps/api/.env.",
    );
  }
  await prisma.$connect();
  connected = true;
  // Aislamiento del ledger: las claves externas son ext_<nº>_op<N> y el
  // contador se restaura entre archivos, así que los números se repiten.
  // Esta suite escribe el ledger vía HTTP; se purga antes y después.
  await prisma.simulatedExternalOperation.deleteMany({
    where: { externalIdempotencyKey: { startsWith: "ext_" } },
  });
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
  await prisma.simulatedExternalOperation.deleteMany({
    where: { externalIdempotencyKey: { startsWith: "ext_" } },
  });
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

describe("B6.4: POST /api/v1/invoices/:id/confirm", () => {
  it("confirma un DRAFT: 200 con number asignado, CONFIRMED y confirmedAt", async () => {
    const draft = await makeDraft(`Cliente ConfOK ${uniqueSuffix()}`);

    const res = await request(app)
      .post(`/api/v1/invoices/${draft.id}/confirm`)
      .send({ expectedVersion: draft.version });

    expect(res.status).toBe(200);
    expect(res.body.invoice.id).toBe(draft.id);
    expect(res.body.invoice.status).toBe("CONFIRMED");
    expect(res.body.invoice.number).not.toBeNull();
    expect(res.body.invoice.confirmedAt).not.toBeNull();
    const hidden = JSON.stringify(res.body.invoice);
    for (const field of HIDDEN_INVOICE_FIELDS) {
      expect(hidden).not.toContain(`"${field}"`);
    }
  });

  it("misma clave y mismo contenido → replay 200; misma clave con acknowledgeDuplicate distinto → 409 REUSED", async () => {
    const draft = await makeDraft(`Cliente ConfReplay ${uniqueSuffix()}`);
    const key = `k-${randomUUID()}`;

    const first = await request(app)
      .post(`/api/v1/invoices/${draft.id}/confirm`)
      .set("Idempotency-Key", key)
      .send({ expectedVersion: draft.version, acknowledgeDuplicate: false });
    expect(first.status).toBe(200);
    expect(first.body.invoice.status).toBe("CONFIRMED");

    const replay = await request(app)
      .post(`/api/v1/invoices/${draft.id}/confirm`)
      .set("Idempotency-Key", key)
      .send({ expectedVersion: draft.version, acknowledgeDuplicate: false });
    expect(replay.status).toBe(200);
    expect(replay.body.invoice.id).toBe(draft.id);
    expect(replay.body.invoice.number).toBe(first.body.invoice.number);

    // El confirmationRequestHash incluye acknowledgeDuplicate: cambiarlo con
    // la misma clave es reutilización con payload distinto.
    const reused = await request(app)
      .post(`/api/v1/invoices/${draft.id}/confirm`)
      .set("Idempotency-Key", key)
      .send({ expectedVersion: draft.version, acknowledgeDuplicate: true });
    expect(reused.status).toBe(409);
    expect(reused.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("POSSIBLE_DUPLICATE → 409 con candidates; acknowledgeDuplicate:true con clave nueva → 200", async () => {
    const customerName = `Cliente Gemelo ${uniqueSuffix()}`;
    const lines = [{ description: "artículo gemelo conf", quantity: 2, unitPriceCents: 40000 }];
    const first = await makeDraft(customerName, lines);
    const second = await makeDraft(customerName, lines);
    await confirmInvoice(first.id, { expectedVersion: first.version });
    await trackInvoice(
      (await prisma.invoice.findUniqueOrThrow({
        where: { id: first.id },
        include: { order: true, customer: true, lines: true },
      })) as InvoiceWithRelations,
    );

    const blocked = await request(app)
      .post(`/api/v1/invoices/${second.id}/confirm`)
      .send({ expectedVersion: second.version, acknowledgeDuplicate: false });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("POSSIBLE_DUPLICATE");
    expect(
      blocked.body.error.details.candidates.map((c: { id: string }) => c.id),
    ).toContain(first.id);

    // El aviso no consumió número ni versión: misma expectedVersion, clave nueva.
    const acknowledged = await request(app)
      .post(`/api/v1/invoices/${second.id}/confirm`)
      .set("Idempotency-Key", `k-${randomUUID()}`)
      .send({ expectedVersion: second.version, acknowledgeDuplicate: true });
    expect(acknowledged.status).toBe(200);
    expect(acknowledged.body.invoice.status).toBe("CONFIRMED");
    expect(acknowledged.body.invoice.number).not.toBeNull();
    expect(acknowledged.body.invoice.duplicateAcknowledged).toBe(true);
  });

  it("VERSION_CONFLICT, INVALID_STATE, 404 y rechazos de validación → catálogo HTTP", async () => {
    const draft = await makeDraft(`Cliente ConfErr ${uniqueSuffix()}`);

    const conflict = await request(app)
      .post(`/api/v1/invoices/${draft.id}/confirm`)
      .send({ expectedVersion: draft.version + 99 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe("VERSION_CONFLICT");

    const confirmed = await makeConfirmed(`Cliente ConfState ${uniqueSuffix()}`);
    const invalid = await request(app)
      .post(`/api/v1/invoices/${confirmed.id}/confirm`)
      .send({ expectedVersion: confirmed.version });
    expect(invalid.status).toBe(409);
    expect(invalid.body.error.code).toBe("INVALID_STATE");

    const missing = await request(app)
      .post("/api/v1/invoices/no-existe/confirm")
      .send({ expectedVersion: 1 });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("NOT_FOUND");

    for (const body of [
      {},
      { expectedVersion: draft.version, taxRateBps: 1800 },
      { expectedVersion: draft.version, status: "CONFIRMED" },
      { expectedVersion: draft.version, idempotencyKey: "en-body" },
    ]) {
      const res = await request(app).post(`/api/v1/invoices/${draft.id}/confirm`).send(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }

    const badKey = await request(app)
      .post(`/api/v1/invoices/${draft.id}/confirm`)
      .set("Idempotency-Key", "k".repeat(129))
      .send({ expectedVersion: draft.version });
    expect(badKey.status).toBe(422);
  });
});

describe("B6.4: POST /api/v1/invoices/:id/submit", () => {
  it("DRAFT sin confirmar → 409 NOT_CONFIRMED", async () => {
    const draft = await makeDraft(`Cliente SubDraft ${uniqueSuffix()}`);

    const res = await request(app).post(`/api/v1/invoices/${draft.id}/submit`).send({});

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("NOT_CONFIRMED");
  });

  it("CONFIRMED → 201 ACCEPTED con confirmationCode; campos internos ocultos", async () => {
    const invoice = await makeConfirmed(`Cliente SubOK ${uniqueSuffix()}`, [
      { description: "repisas de aluminio", quantity: 2, unitPriceCents: 75000 },
    ]);

    const res = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", `k-${randomUUID()}`)
      .send({});

    expect(res.status).toBe(201);
    expect(res.body.invoiceStatus).toBe("ACCEPTED");
    expect(res.body.attempt.status).toBe("ACCEPTED");
    expect(res.body.attempt.confirmationCode).toMatch(/^SIM-\d+-op\d+$/);
    expect(res.body.attempt.attemptNumber).toBe(1);
    const hidden = JSON.stringify(res.body.attempt);
    for (const field of HIDDEN_ATTEMPT_FIELDS) {
      expect(hidden).not.toContain(`"${field}"`);
    }
  });

  it("misma clave y misma solicitud → 200 replay del mismo intento (un solo intento)", async () => {
    const invoice = await makeConfirmed(`Cliente SubReplay ${uniqueSuffix()}`);
    const key = `k-${randomUUID()}`;

    const first = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", key)
      .send({});
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", key)
      .send({});
    expect(replay.status).toBe(200);
    expect(replay.body.attempt.id).toBe(first.body.attempt.id);

    const attempts = await prisma.externalAttempt.findMany({
      where: { invoiceId: invoice.id },
    });
    expect(attempts).toHaveLength(1);
  });

  it("misma clave con expectedVersion distinto → 409 IDEMPOTENCY_KEY_REUSED", async () => {
    const invoice = await makeConfirmed(`Cliente SubReuse ${uniqueSuffix()}`);
    const key = `k-${randomUUID()}`;

    const first = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", key)
      .send({});
    expect(first.status).toBe(201);

    const reused = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", key)
      .send({ expectedVersion: invoice.version + 1 });
    expect(reused.status).toBe(409);
    expect(reused.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("REJECTED → replay 200, NO_CORRECTION_MADE sin cambios y nueva operación tras PATCH", async () => {
    const invoice = await makeConfirmed(`Taller Mota HTTP ${uniqueSuffix()}`, [
      { description: "horas de servicio", quantity: 3, unitPriceCents: 120000 },
    ]);
    const key1 = `k-${randomUUID()}`;

    const rejected = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", key1)
      .send({});
    expect(rejected.status).toBe(201);
    expect(rejected.body.attempt.status).toBe("REJECTED");
    expect(rejected.body.attempt.rejectionReason).toBe("Falta describir el servicio");
    expect(rejected.body.invoiceStatus).toBe("REJECTED");
    const firstExternalKey = rejected.body.attempt.externalIdempotencyKey;

    // Replay con la misma clave devuelve el intento rechazado, no un error.
    const replay = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", key1)
      .send({});
    expect(replay.status).toBe(200);
    expect(replay.body.attempt.id).toBe(rejected.body.attempt.id);
    expect(replay.body.attempt.status).toBe("REJECTED");

    // Misma factura, clave nueva, contenido sin corregir → NO_CORRECTION_MADE.
    const noCorrection = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", `k-${randomUUID()}`)
      .send({});
    expect(noCorrection.status).toBe(409);
    expect(noCorrection.body.error.code).toBe("NO_CORRECTION_MADE");

    // Corrección vía PATCH HTTP y reenvío deliberado con clave nueva.
    const detail = await request(app).get(`/api/v1/invoices/${invoice.id}`);
    const patched = await request(app)
      .patch(`/api/v1/invoices/${invoice.id}`)
      .send({
        expectedVersion: detail.body.invoice.version,
        lines: [
          {
            description: "horas de consultoría de sistemas",
            quantity: 3,
            unitPriceCents: 120000,
          },
        ],
      });
    expect(patched.status).toBe(200);

    const resent = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", `k-${randomUUID()}`)
      .send({});
    expect(resent.status).toBe(201);
    expect(resent.body.attempt.status).toBe("ACCEPTED");
    expect(resent.body.invoiceStatus).toBe("ACCEPTED");
    // La corrección abre una operación nueva: clave externa distinta (op2).
    expect(resent.body.attempt.externalIdempotencyKey).not.toBe(firstExternalKey);
    expect(resent.body.attempt.externalIdempotencyKey).toMatch(/_op2$/);
  });

  it("ACCEPTED + clave nueva → 409 ALREADY_ACCEPTED con confirmationCode", async () => {
    const invoice = await makeConfirmed(`Cliente SubAcc ${uniqueSuffix()}`);
    const first = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", `k-${randomUUID()}`)
      .send({});
    expect(first.status).toBe(201);

    const again = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", `k-${randomUUID()}`)
      .send({});
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("ALREADY_ACCEPTED");
    expect(again.body.error.details.confirmationCode).toBe(
      first.body.attempt.confirmationCode,
    );
  });

  it("PENDING fresco → 409 SUBMISSION_IN_PROGRESS", async () => {
    const invoice = await makeConfirmed(`Cliente SubPend ${uniqueSuffix()}`, [
      { description: "servicio de instalación", quantity: 1, unitPriceCents: 99000 },
    ]);
    // Un envío en vuelo ajeno: intento PENDING persistido hace instantes.
    await prisma.externalAttempt.create({
      data: {
        invoiceId: invoice.id,
        externalIdempotencyKey: `ext_test_${uniqueSuffix()}`,
        attemptNumber: 1,
        status: "PENDING",
        payloadHash: computeSubmissionPayloadHash(invoice),
        sentAt: new Date(),
      },
    });

    const res = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", `k-${randomUUID()}`)
      .send({});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SUBMISSION_IN_PROGRESS");
  });

  it("Colmado Brisa: NO_RESPONSE → SUBMISSION_UNCERTAIN y recuperación por nueva clave → ACCEPTED", async () => {
    // Gatillo determinista del simulador: primera operación (_op1) de
    // «Colmado Brisa» procesa pero pierde la respuesta. El nombre debe
    // normalizar exactamente a "colmado brisa" (sin sufijo) y las líneas
    // ser únicas para no disparar POSSIBLE_DUPLICATE en la confirmación.
    const invoice = await makeConfirmed(`Colmado Brisa`, [
      { description: `entrega ${uniqueSuffix()}`, quantity: 1, unitPriceCents: 50000 },
    ]);

    const lost = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", `k-${randomUUID()}`)
      .send({});
    expect(lost.status).toBe(201);
    expect(lost.body.attempt.status).toBe("NO_RESPONSE");
    expect(lost.body.invoiceStatus).toBe("SUBMISSION_UNCERTAIN");
    const externalKey = lost.body.attempt.externalIdempotencyKey;

    // Nueva acción intencional (clave HTTP nueva): reenvío con la MISMA
    // clave externa; el ledger ya tiene ACCEPTED → reconciliación sin
    // reprocesar, segundo intento ACCEPTED.
    const recovered = await request(app)
      .post(`/api/v1/invoices/${invoice.id}/submit`)
      .set("Idempotency-Key", `k-${randomUUID()}`)
      .send({});
    expect(recovered.status).toBe(201);
    expect(recovered.body.attempt.status).toBe("ACCEPTED");
    expect(recovered.body.attempt.attemptNumber).toBe(2);
    expect(recovered.body.attempt.externalIdempotencyKey).toBe(externalKey);
    expect(recovered.body.attempt.replayedByExternalService).toBe(true);
    expect(recovered.body.invoiceStatus).toBe("ACCEPTED");
  });

  it("sin Idempotency-Key: cada solicitud es independiente; la guarda externa evita duplicados", async () => {
    const invoice = await makeConfirmed(`Cliente SubNoKey ${uniqueSuffix()}`);

    const first = await request(app).post(`/api/v1/invoices/${invoice.id}/submit`).send({});
    expect(first.status).toBe(201);
    expect(first.body.attempt.status).toBe("ACCEPTED");

    // Sin clave HTTP no hay deduplicación: la segunda llamada llega al
    // servicio, que la rechaza por estado (ACCEPTED) — nunca crea un
    // segundo envío ni un segundo intento.
    const second = await request(app).post(`/api/v1/invoices/${invoice.id}/submit`).send({});
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("ALREADY_ACCEPTED");

    const attempts = await prisma.externalAttempt.findMany({
      where: { invoiceId: invoice.id },
    });
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.clientRequestKey).toBeNull();
  });

  it("dos submits concurrentes con la misma clave → un intento, un 201 y un 200", async () => {
    const invoice = await makeConfirmed(`Cliente SubConc ${uniqueSuffix()}`);
    const key = `k-${randomUUID()}`;

    const [a, b] = await Promise.all([
      request(app)
        .post(`/api/v1/invoices/${invoice.id}/submit`)
        .set("Idempotency-Key", key)
        .send({}),
      request(app)
        .post(`/api/v1/invoices/${invoice.id}/submit`)
        .set("Idempotency-Key", key)
        .send({}),
    ]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 201]);
    expect(a.body.attempt.id).toBe(b.body.attempt.id);

    const attempts = await prisma.externalAttempt.findMany({
      where: { invoiceId: invoice.id },
    });
    expect(attempts).toHaveLength(1);
  });
});

describe("B6.4: POST /api/v1/invoices/:id/confirm — concurrencia", () => {
  it("dos confirms concurrentes con la misma clave → ambos 200, un solo número", async () => {
    const draft = await makeDraft(`Cliente ConfConc ${uniqueSuffix()}`);
    const key = `k-${randomUUID()}`;

    const [a, b] = await Promise.all([
      request(app)
        .post(`/api/v1/invoices/${draft.id}/confirm`)
        .set("Idempotency-Key", key)
        .send({ expectedVersion: draft.version }),
      request(app)
        .post(`/api/v1/invoices/${draft.id}/confirm`)
        .set("Idempotency-Key", key)
        .send({ expectedVersion: draft.version }),
    ]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.invoice.id).toBe(draft.id);
    expect(a.body.invoice.number).toBe(b.body.invoice.number);
  });
});
