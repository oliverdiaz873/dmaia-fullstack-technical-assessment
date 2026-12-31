import { createHash, randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createDraft, patchInvoice } from "./invoices.service.js";
import { confirmInvoice } from "./confirm.service.js";
import { submitInvoice } from "./submission.service.js";
import { computeSubmissionPayloadHash } from "./invoice-payload.js";
import { consultOperation, submitOperation } from "../external-integration/simulator.js";
import type { InvoiceWithRelations } from "./invoices.repository.js";

// consultOperation y submitOperation quedan espiables: el primero simula
// un ledger inalcanzable (STATE_UNCERTAIN); el segundo permite intercalar
// escrituras/carreras deterministas. Sin mockImplementation el spy llama
// a la implementación real.
vi.mock("../external-integration/simulator.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../external-integration/simulator.js")>();
  return {
    ...mod,
    consultOperation: vi.fn(mod.consultOperation),
    submitOperation: vi.fn(mod.submitOperation),
  };
});

// Carga apps/api/.env si existe (mismo archivo que usa Prisma CLI).
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Sin .env: se usa el entorno del proceso (DATABASE_URL debe estar definido).
}

/**
 * Pruebas de integración del envío al servicio externo simulado (B5):
 * aceptación, rechazo con corrección (caso 6), respuesta perdida y replay
 * del ledger (caso 5), idempotencia de clientRequestKey/requestHash en tres
 * ejes, guardas de estado, recuperación de PENDING (fresco/viejo,
 * reconciliación sin reenvío, reenvío con misma clave, indeterminado) y
 * unicidad del ledger. Todo lo creado se elimina en afterAll.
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

function trackInvoice(invoice: InvoiceWithRelations): void {
  invoiceIds.push(invoice.id);
  orderIds.push(invoice.order.id);
  const normalized = invoice.customer?.normalizedName;
  if (normalized !== undefined && !customerNormalizedNames.includes(normalized)) {
    customerNormalizedNames.push(normalized);
  }
}

async function makeDraft(
  customerName: string,
  lines: { description: string; quantity: number; unitPriceCents: number; discountBps?: number }[],
) {
  const result = await createDraft({
    rawText: `B5 ${uniqueSuffix()}`,
    idempotencyKey: `k-${randomUUID()}`,
    customerName,
    taxMode: "EXCLUDED",
    lines,
  });
  trackInvoice(result.invoice);
  return result.invoice;
}

async function makeConfirmedDraft(
  customerName: string,
  lines: { description: string; quantity: number; unitPriceCents: number; discountBps?: number }[],
): Promise<InvoiceWithRelations> {
  const draft = await makeDraft(customerName, lines);
  const confirmed = await confirmInvoice(draft.id, { expectedVersion: draft.version });
  trackInvoice(confirmed.invoice);
  return confirmed.invoice;
}

function externalKeyFor(invoice: InvoiceWithRelations, op = 1): string {
  return `ext_${String(invoice.number ?? 0).padStart(4, "0")}_op${op}`;
}

/** Planta un intento PENDING con la antigüedad indicada (simula abandono). */
async function plantPendingAttempt(
  invoice: InvoiceWithRelations,
  opts: { ageMs: number; externalKey?: string; clientRequestKey?: string },
) {
  const key = opts.externalKey ?? externalKeyFor(invoice, 1);
  return prisma.externalAttempt.create({
    data: {
      invoiceId: invoice.id,
      externalIdempotencyKey: key,
      attemptNumber: 1,
      clientRequestKey: opts.clientRequestKey ?? null,
      requestHash: null,
      payloadHash: computeSubmissionPayloadHash(invoice),
      status: "PENDING",
      sentAt: new Date(Date.now() - opts.ageMs),
    },
  });
}

async function expectDomainError(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  const error: unknown = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).not.toBeNull();
  return error as Record<string, unknown>;
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL no está definida: crea la BD local (Etapa 3) y ponla en apps/api/.env.",
    );
  }
  await prisma.$connect();
  connected = true;
  // Aislamiento: las claves externas son ext_<nº>_op<N> y el contador se
  // restaura entre archivos, así que los números se repiten entre
  // ejecuciones. Esta suite es la única que escribe el ledger; se purga
  // antes y después para que una ejecución abortada no contamine la
  // siguiente con un payloadHash distinto.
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

describe("B5: submitInvoice — flujo principal", () => {
  it("envía una CONFIRMED: intento ACCEPTED, confirmationCode SIM-<nº>-op1 y espejos en la factura", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Acepta ${uniqueSuffix()}`, [
      { description: "cajas de vasos", quantity: 2, unitPriceCents: 32550 },
    ]);
    const versionBefore = invoice.version;

    const result = await submitInvoice(invoice.id, { clientRequestKey: `ck-${randomUUID()}` });

    expect(result.replayed).toBe(false);
    expect(result.attempt.status).toBe("ACCEPTED");
    expect(result.attempt.attemptNumber).toBe(1);
    expect(result.attempt.externalIdempotencyKey).toBe(externalKeyFor(invoice, 1));
    expect(result.attempt.confirmationCode).toBe(
      `SIM-${String(invoice.number).padStart(4, "0")}-op1`,
    );
    expect(result.attempt.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.attempt.requestHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.attempt.respondedAt).not.toBeNull();

    expect(result.invoice.status).toBe("ACCEPTED");
    expect(result.invoice.confirmationCode).toBe(result.attempt.confirmationCode);
    expect(result.invoice.lastRejectionReason).toBeNull();
    expect(result.invoice.number).toBe(invoice.number);
    expect(result.invoice.version).toBe(versionBefore + 1);
  });

  it("NOT_CONFIRMED al enviar un borrador sin confirmar", async () => {
    const draft = await makeDraft(`Cliente Borr ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 10000 },
    ]);
    const error = await expectDomainError(submitInvoice(draft.id, {}));
    expect(error.code).toBe("NOT_CONFIRMED");
  });

  it("VERSION_CONFLICT con expectedVersion vencida", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Ver ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 10000 },
    ]);
    const error = await expectDomainError(
      submitInvoice(invoice.id, { expectedVersion: invoice.version + 9 }),
    );
    expect(error.code).toBe("VERSION_CONFLICT");
  });

  it("ALREADY_ACCEPTED con details.confirmationCode tras la aceptación", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Ya ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 10000 },
    ]);
    const first = await submitInvoice(invoice.id, {});
    expect(first.invoice.status).toBe("ACCEPTED");

    const error = await expectDomainError(submitInvoice(invoice.id, {}));
    expect(error.code).toBe("ALREADY_ACCEPTED");
    expect((error.details as { confirmationCode: string }).confirmationCode).toBe(
      first.attempt.confirmationCode,
    );
  });
});

describe("B5: submitInvoice — idempotencia de clientRequestKey", () => {
  it("misma factura + misma clave + mismo requestHash → replay del intento; hash distinto → IDEMPOTENCY_KEY_REUSED", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Rep ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 20000 },
    ]);
    const key = `ck-${randomUUID()}`;

    const first = await submitInvoice(invoice.id, { clientRequestKey: key });
    const replay = await submitInvoice(invoice.id, { clientRequestKey: key });
    expect(replay.replayed).toBe(true);
    expect(replay.attempt.id).toBe(first.attempt.id);

    // Misma clave pero requestHash distinto (otro expectedVersion).
    const error = await expectDomainError(
      submitInvoice(invoice.id, { clientRequestKey: key, expectedVersion: 1 }),
    );
    expect(error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("misma clave en facturas DIFERENTES → operaciones independientes", async () => {
    const a = await makeConfirmedDraft(`Cliente KeyA ${uniqueSuffix()}`, [
      { description: "ítem a", quantity: 1, unitPriceCents: 10000 },
    ]);
    const b = await makeConfirmedDraft(`Cliente KeyB ${uniqueSuffix()}`, [
      { description: "ítem b", quantity: 1, unitPriceCents: 20000 },
    ]);
    const key = `ck-${randomUUID()}`;

    const ra = await submitInvoice(a.id, { clientRequestKey: key });
    const rb = await submitInvoice(b.id, { clientRequestKey: key });

    expect(ra.replayed).toBe(false);
    expect(rb.replayed).toBe(false);
    expect(ra.attempt.id).not.toBe(rb.attempt.id);
    expect(ra.attempt.externalIdempotencyKey).not.toBe(rb.attempt.externalIdempotencyKey);
    expect(ra.attempt.status).toBe("ACCEPTED");
    expect(rb.attempt.status).toBe("ACCEPTED");
  });

  it("dos submits concurrentes con la MISMA clave HTTP → un intento y un replay", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Conc ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 15000 },
    ]);
    const key = `ck-${randomUUID()}`;
    const input = { clientRequestKey: key };

    const [a, b] = await Promise.all([
      submitInvoice(invoice.id, input),
      submitInvoice(invoice.id, input),
    ]);

    expect(a.attempt.id).toBe(b.attempt.id);
    expect([a.replayed, b.replayed].filter(Boolean)).toHaveLength(1);
    const attempts = await prisma.externalAttempt.findMany({ where: { invoiceId: invoice.id } });
    expect(attempts).toHaveLength(1);
  });
});

describe("B5: submitInvoice — rechazo y corrección (caso 6 del Excel)", () => {
  it("Taller Mota: REJECTED → NO_CORRECTION_MADE sin cambios → PATCH → op2 ACCEPTED conservando número", async () => {
    const invoice = await makeConfirmedDraft(`Taller Mota ${uniqueSuffix()}`, [
      { description: "horas de servicio", quantity: 3, unitPriceCents: 120000 },
    ]);
    const numberBefore = invoice.number;

    const rejected = await submitInvoice(invoice.id, {});
    expect(rejected.attempt.status).toBe("REJECTED");
    expect(rejected.attempt.rejectionReason).toBe("Falta describir el servicio");
    expect(rejected.invoice.status).toBe("REJECTED");
    expect(rejected.invoice.lastRejectionReason).toBe("Falta describir el servicio");
    expect(rejected.invoice.number).toBe(numberBefore);
    expect(rejected.invoice.confirmationCode).toBeNull();

    // Reenvío sin corrección → NO_CORRECTION_MADE.
    const noCorrection = await expectDomainError(submitInvoice(invoice.id, {}));
    expect(noCorrection.code).toBe("NO_CORRECTION_MADE");

    // PATCH de corrección (mismo número, descripción detallada).
    const patched = await patchInvoice(invoice.id, {
      expectedVersion: rejected.invoice.version,
      lines: [
        { description: "reparación de motor del vehículo", quantity: 3, unitPriceCents: 120000 },
      ],
    });
    expect(patched.number).toBe(numberBefore);

    const accepted = await submitInvoice(invoice.id, {});
    expect(accepted.attempt.status).toBe("ACCEPTED");
    expect(accepted.attempt.externalIdempotencyKey).toBe(externalKeyFor(invoice, 2));
    expect(accepted.attempt.attemptNumber).toBe(1);
    expect(accepted.invoice.status).toBe("ACCEPTED");
    expect(accepted.invoice.number).toBe(numberBefore);
    expect(accepted.invoice.confirmationCode).toBe(accepted.attempt.confirmationCode);
    expect(accepted.invoice.lastRejectionReason).toBeNull();

    // Historial: dos operaciones con claves distintas, en orden.
    const attempts = await prisma.externalAttempt.findMany({ where: { invoiceId: invoice.id } });
    const byKey = new Map(attempts.map((a) => [a.externalIdempotencyKey, a]));
    expect([...byKey.keys()].sort()).toEqual(
      [externalKeyFor(invoice, 1), externalKeyFor(invoice, 2)].sort(),
    );
    expect(byKey.get(externalKeyFor(invoice, 1))?.status).toBe("REJECTED");
    expect(byKey.get(externalKeyFor(invoice, 2))?.status).toBe("ACCEPTED");
  });
});

describe("B5: submitInvoice — respuesta perdida y replay del ledger (caso 5)", () => {
  it("Colmado Brisa: NO_RESPONSE → SUBMISSION_UNCERTAIN → reintento misma clave → ACCEPTED por replay", async () => {
    // Nombre exacto del Excel: la regla de respuesta perdida exige el
    // normalizedName "colmadobrisa" (sin sufijos de test).
    const invoice = await makeConfirmedDraft(`Colmado Brisa`, [
      { description: "cajas de vasos", quantity: 10, unitPriceCents: 32550 },
    ]);
    const numberBefore = invoice.number;
    const key = externalKeyFor(invoice, 1);

    const lost = await submitInvoice(invoice.id, {});
    expect(lost.attempt.status).toBe("NO_RESPONSE");
    expect(lost.attempt.responseDetail).toContain("respuesta se perdió");
    expect(lost.invoice.status).toBe("SUBMISSION_UNCERTAIN");
    expect(lost.invoice.number).toBe(numberBefore);

    // El ledger procesó la operación como ACCEPTED aunque la respuesta se perdió.
    const ledgerRow = await prisma.simulatedExternalOperation.findUniqueOrThrow({
      where: { externalIdempotencyKey: key },
    });
    expect(ledgerRow.outcome).toBe("ACCEPTED");
    expect(ledgerRow.confirmationCode).toBe(`SIM-${String(numberBefore).padStart(4, "0")}-op1`);

    // Reintento: nueva solicitud HTTP, misma clave externa, mismo payload.
    const retried = await submitInvoice(invoice.id, {});
    expect(retried.attempt.status).toBe("ACCEPTED");
    expect(retried.attempt.attemptNumber).toBe(2);
    expect(retried.attempt.externalIdempotencyKey).toBe(key);
    expect(retried.attempt.confirmationCode).toBe(ledgerRow.confirmationCode);
    expect(retried.attempt.responseDetail).toContain("Replay del registro del simulador");
    expect(retried.invoice.status).toBe("ACCEPTED");
    expect(retried.invoice.number).toBe(numberBefore);

    // El ledger sigue teniendo una sola fila: no se reprocesó.
    const ledgerCount = await prisma.simulatedExternalOperation.count({
      where: { externalIdempotencyKey: key },
    });
    expect(ledgerCount).toBe(1);
  });
});

describe("B5: submitInvoice — recuperación de PENDING", () => {
  it("PENDING fresco → SUBMISSION_IN_PROGRESS", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Fresh ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 10000 },
    ]);
    await plantPendingAttempt(invoice, { ageMs: 5_000 });

    const error = await expectDomainError(submitInvoice(invoice.id, {}));
    expect(error.code).toBe("SUBMISSION_IN_PROGRESS");
  });

  it("PENDING viejo + ledger sin registro → ABANDONED + reenvío con la MISMA clave externa", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Stale ${uniqueSuffix()}`, [
      { description: "cajas de papel", quantity: 4, unitPriceCents: 125000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const pending = await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });

    const result = await submitInvoice(invoice.id, {});

    const attempts = await prisma.externalAttempt.findMany({
      where: { invoiceId: invoice.id },
      orderBy: { attemptNumber: "asc" },
    });
    expect(attempts).toHaveLength(2);
    expect(attempts[0]?.id).toBe(pending.id);
    expect(attempts[0]?.status).toBe("ABANDONED");
    expect(attempts[1]?.status).toBe("ACCEPTED");
    expect(attempts[1]?.attemptNumber).toBe(2);
    expect(attempts[1]?.externalIdempotencyKey).toBe(key);
    expect(result.attempt.id).toBe(attempts[1]?.id);
    expect(result.invoice.status).toBe("ACCEPTED");
    expect(result.invoice.number).toBe(invoice.number);
  });

  it("PENDING viejo + ledger con outcome → reconcilia sin reenviar (cierra el PENDING)", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Rec ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 30000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const pending = await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });
    const payloadHash = computeSubmissionPayloadHash(invoice);
    await prisma.simulatedExternalOperation.create({
      data: {
        externalIdempotencyKey: key,
        payloadHash,
        outcome: "ACCEPTED",
        confirmationCode: "SIM-7777-op1",
      },
    });

    const result = await submitInvoice(invoice.id, {});

    expect(result.attempt.id).toBe(pending.id);
    expect(result.attempt.status).toBe("ACCEPTED");
    expect(result.attempt.responseDetail).toBe("Reconciliado por consulta (sin reenvío)");
    expect(result.attempt.confirmationCode).toBe("SIM-7777-op1");
    expect(result.invoice.status).toBe("ACCEPTED");
    expect(result.invoice.confirmationCode).toBe("SIM-7777-op1");

    // No se creó ningún intento nuevo ni se reprocesó el ledger.
    const attempts = await prisma.externalAttempt.findMany({ where: { invoiceId: invoice.id } });
    expect(attempts).toHaveLength(1);
    const ledgerCount = await prisma.simulatedExternalOperation.count({
      where: { externalIdempotencyKey: key },
    });
    expect(ledgerCount).toBe(1);
  });

  it("PENDING viejo + ledger inalcanzable → STATE_UNCERTAIN sin tocar nada; el reintento posterior recupera", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Unc ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 40000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const pending = await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });

    vi.mocked(consultOperation).mockRejectedValueOnce(new Error("ledger unreachable"));
    const error = await expectDomainError(submitInvoice(invoice.id, {}));
    expect(error.code).toBe("STATE_UNCERTAIN");

    // La factura quedó congelada y el PENDING intacto (nunca se cierra por timeout).
    const frozen = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(frozen.status).toBe("SUBMISSION_UNCERTAIN");
    const stillPending = await prisma.externalAttempt.findUniqueOrThrow({
      where: { id: pending.id },
    });
    expect(stillPending.status).toBe("PENDING");

    // Reintento posterior: el ledger no conoce la clave → reenvío y aceptación.
    const recovered = await submitInvoice(invoice.id, {});
    expect(recovered.attempt.status).toBe("ACCEPTED");
    expect(recovered.attempt.externalIdempotencyKey).toBe(key);
    expect(recovered.invoice.status).toBe("ACCEPTED");
  });
});

describe("B5: simulador — ledger y unicidad", () => {
  it("submitOperation: replay del ledger con mismo payload y conflicto con payload distinto", async () => {
    const invoice = await makeConfirmedDraft(`Cliente Led ${uniqueSuffix()}`, [
      { description: "lámparas", quantity: 1, unitPriceCents: 100000 },
    ]);
    const key = `ext_9999_op${Math.floor(Math.random() * 900) + 100}`;
    const payload = {
      number: invoice.number ?? 0,
      customerNameSnapshot: invoice.customerNameSnapshot,
      taxMode: "EXCLUDED" as const,
      taxRateBps: 1800,
      currency: "DOP",
      lines: [
        {
          description: "lámparas",
          quantity: 1,
          unitPriceCents: 100000,
          discountBps: 0,
          lineTotalCents: 100000,
        },
      ],
      subtotalCents: 100000,
      itbisCents: 18000,
      totalCents: 118000,
    };
    const hash = "a".repeat(64);

    const first = await submitOperation({
      externalIdempotencyKey: key,
      payloadHash: hash,
      payload,
    });
    expect(first.outcome).toBe("ACCEPTED");
    expect(first.replayedBySimulator).toBe(false);

    const replay = await submitOperation({
      externalIdempotencyKey: key,
      payloadHash: hash,
      payload,
    });
    expect(replay.replayedBySimulator).toBe(true);
    expect(replay.confirmationCode).toBe(first.confirmationCode);

    const conflict = await expectDomainError(
      submitOperation({ externalIdempotencyKey: key, payloadHash: "b".repeat(64), payload }),
    );
    expect(conflict.code).toBe("EXTERNAL_KEY_PAYLOAD_CONFLICT");

    const ledgerCount = await prisma.simulatedExternalOperation.count({
      where: { externalIdempotencyKey: key },
    });
    expect(ledgerCount).toBe(1);
  });
});

describe("Regresión M1: PATCH serializado con submit y payloadHash en cierres", () => {
  it("patchInvoice sobre REJECTED con intento PENDING en vuelo → SUBMISSION_IN_PROGRESS", async () => {
    const invoice = await makeConfirmedDraft(`Cliente M1a ${uniqueSuffix()}`, [
      { description: "horas de servicio", quantity: 1, unitPriceCents: 50000 },
    ]);
    const rejected = await submitInvoice(invoice.id, {});
    expect(rejected.attempt.status).toBe("REJECTED");

    // Simula un segundo envío en vuelo (op2 PENDING fresca).
    await plantPendingAttempt(invoice, {
      ageMs: 5_000,
      externalKey: externalKeyFor(invoice, 2),
    });

    const error = await expectDomainError(
      patchInvoice(invoice.id, {
        expectedVersion: rejected.invoice.version,
        lines: [{ description: "servicio detallado", quantity: 1, unitPriceCents: 50000 }],
      }),
    );
    expect(error.code).toBe("SUBMISSION_IN_PROGRESS");
  });

  it("contenido divergente durante el envío → intento con veredicto real pero factura SUBMISSION_UNCERTAIN", async () => {
    const invoice = await makeConfirmedDraft(`Cliente M1b ${uniqueSuffix()}`, [
      { description: "cajas de papel", quantity: 2, unitPriceCents: 80000 },
    ]);
    const lineId = invoice.lines[0]?.id;
    expect(lineId).toBeDefined();
    const { submitOperation: realSubmit } = await vi.importActual<
      typeof import("../external-integration/simulator.js")
    >("../external-integration/simulator.js");

    // Escritura directa que burla el lock de fila (simula un escritor que
    // no respeta la serialización) mientras el intento está PENDING.
    vi.mocked(submitOperation).mockImplementationOnce(async (input) => {
      await prisma.invoiceLine.update({
        where: { id: lineId as string },
        data: { description: "contenido alterado por fuera del servicio" },
      });
      return realSubmit(input);
    });

    const result = await submitInvoice(invoice.id, {});

    // El intento conserva el veredicto real del transporte...
    expect(result.attempt.status).toBe("ACCEPTED");
    expect(result.attempt.responseDetail).toContain("divergente");
    // ...pero la factura NUNCA queda ACCEPTED sobre contenido distinto.
    expect(result.invoice.status).toBe("SUBMISSION_UNCERTAIN");
    expect(result.invoice.confirmationCode).toBeNull();
    const persisted = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice.id },
      include: { lines: true },
    });
    expect(persisted.lines[0]?.description).toBe("contenido alterado por fuera del servicio");
  });

  it("PATCH legítimo antes del envío → el intento hashea y envía el contenido corregido", async () => {
    const invoice = await makeConfirmedDraft(`Cliente M1c ${uniqueSuffix()}`, [
      { description: "horas de servicio", quantity: 1, unitPriceCents: 50000 },
    ]);
    const rejected = await submitInvoice(invoice.id, {});
    expect(rejected.attempt.status).toBe("REJECTED");

    const patched = await patchInvoice(invoice.id, {
      expectedVersion: rejected.invoice.version,
      lines: [
        { description: "diagnóstico eléctrico del vehículo", quantity: 1, unitPriceCents: 50000 },
      ],
    });
    const result = await submitInvoice(invoice.id, {});

    expect(result.attempt.status).toBe("ACCEPTED");
    expect(result.attempt.payloadHash).toBe(computeSubmissionPayloadHash(patched));
    expect(result.invoice.status).toBe("ACCEPTED");
    expect(result.invoice.number).toBe(invoice.number);
  });
});

describe("Regresión B1: replay en reconciliación sin reenvío", () => {
  it("reconciliación con clientRequestKey nueva → el reintento hace replay del intento reconciliado", async () => {
    const invoice = await makeConfirmedDraft(`Cliente B1a ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 25000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const pending = await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });
    await prisma.simulatedExternalOperation.create({
      data: {
        externalIdempotencyKey: key,
        payloadHash: computeSubmissionPayloadHash(invoice),
        outcome: "ACCEPTED",
        confirmationCode: "SIM-8888-op1",
      },
    });

    const ck = `ck-${randomUUID()}`;
    const expectedVersion = invoice.version;
    const first = await submitInvoice(invoice.id, { clientRequestKey: ck, expectedVersion });
    expect(first.attempt.id).toBe(pending.id);
    expect(first.attempt.status).toBe("ACCEPTED");
    expect(first.attempt.clientRequestKey).toBe(ck);
    expect(first.attempt.requestHash).toMatch(/^[0-9a-f]{64}$/);

    // Reintento idéntico → replay del intento reconciliado (sin nuevo envío).
    const replay = await submitInvoice(invoice.id, { clientRequestKey: ck, expectedVersion });
    expect(replay.replayed).toBe(true);
    expect(replay.attempt.id).toBe(pending.id);
  });

  it("intento ya claveado → la clave nueva de la recuperación NO se persiste y el reintento da guardia determinista", async () => {
    const invoice = await makeConfirmedDraft(`Cliente B1b ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 26000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const pending = await plantPendingAttempt(invoice, {
      ageMs: 120_000,
      externalKey: key,
      clientRequestKey: "ck-original",
    });
    await prisma.simulatedExternalOperation.create({
      data: {
        externalIdempotencyKey: key,
        payloadHash: computeSubmissionPayloadHash(invoice),
        outcome: "ACCEPTED",
        confirmationCode: "SIM-9999-op1",
      },
    });

    const ck2 = `ck-${randomUUID()}`;
    const first = await submitInvoice(invoice.id, { clientRequestKey: ck2 });
    expect(first.attempt.id).toBe(pending.id);
    // La clave del remitente original se conserva; la nueva no se escribe.
    const persisted = await prisma.externalAttempt.findUniqueOrThrow({
      where: { id: pending.id },
    });
    expect(persisted.clientRequestKey).toBe("ck-original");

    // Reintento con ck2: no hay replay (nunca se persistió), pero el guardia
    // de estado responde de forma determinista — sin P2002 ni duplicados.
    const error = await expectDomainError(submitInvoice(invoice.id, { clientRequestKey: ck2 }));
    expect(error.code).toBe("ALREADY_ACCEPTED");
  });
});

describe("Regresión B2: una sola version++ por mutación lógica", () => {
  it("reconciliación con resultado → version +1 exacto", async () => {
    const invoice = await makeConfirmedDraft(`Cliente B2a ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 27000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });
    await prisma.simulatedExternalOperation.create({
      data: {
        externalIdempotencyKey: key,
        payloadHash: computeSubmissionPayloadHash(invoice),
        outcome: "ACCEPTED",
        confirmationCode: "SIM-1111-op1",
      },
    });
    const versionBefore = invoice.version;

    await submitInvoice(invoice.id, {});
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.version).toBe(versionBefore + 1);
  });

  it("reenvío recuperado (ledger sin registro) → version +1 exacto", async () => {
    const invoice = await makeConfirmedDraft(`Cliente B2b ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 28000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });
    const versionBefore = invoice.version;

    await submitInvoice(invoice.id, {});
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.version).toBe(versionBefore + 1);
    expect(after.status).toBe("ACCEPTED");
  });

  it("consulta indeterminada → STATE_UNCERTAIN con version +1 exacto", async () => {
    const invoice = await makeConfirmedDraft(`Cliente B2c ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 29000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });
    const versionBefore = invoice.version;

    vi.mocked(consultOperation).mockRejectedValueOnce(new Error("ledger unreachable"));
    const error = await expectDomainError(submitInvoice(invoice.id, {}));
    expect(error.code).toBe("STATE_UNCERTAIN");
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.status).toBe("SUBMISSION_UNCERTAIN");
    expect(after.version).toBe(versionBefore + 1);
  });
});

describe("Regresión B3: cierre devuelve el intento vigente tras carrera", () => {
  it("si el intento original es abandonado durante el envío, se devuelve el intento vigente", async () => {
    const invoice = await makeConfirmedDraft(`Cliente B3 ${uniqueSuffix()}`, [
      { description: "cajas de vidrio", quantity: 1, unitPriceCents: 60000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const { submitOperation: realSubmit } = await vi.importActual<
      typeof import("../external-integration/simulator.js")
    >("../external-integration/simulator.js");

    // Simula una recuperación concurrente: durante la llamada al servicio,
    // otro proceso abandona el intento PENDING y crea uno más reciente.
    let newerId: string | null = null;
    vi.mocked(submitOperation).mockImplementationOnce(async (input) => {
      const original = await prisma.externalAttempt.findFirstOrThrow({
        where: { invoiceId: invoice.id, status: "PENDING" },
      });
      await prisma.externalAttempt.update({
        where: { id: original.id },
        data: { status: "ABANDONED", respondedAt: new Date() },
      });
      const newer = await prisma.externalAttempt.create({
        data: {
          invoiceId: invoice.id,
          externalIdempotencyKey: key,
          attemptNumber: 2,
          clientRequestKey: null,
          requestHash: null,
          payloadHash: input.payloadHash,
          status: "PENDING",
        },
      });
      newerId = newer.id;
      return realSubmit(input);
    });

    const result = await submitInvoice(invoice.id, {});

    expect(newerId).not.toBeNull();
    // Devuelve el intento vigente (el PENDING creado por la recuperación),
    // no el intento original abandonado.
    expect(result.attempt.id).toBe(newerId);
    expect(result.attempt.status).toBe("PENDING");
    const original = await prisma.externalAttempt.findFirstOrThrow({
      where: { invoiceId: invoice.id, attemptNumber: 1 },
    });
    expect(original.status).toBe("ABANDONED");
    expect(result.invoice.status).toBe("CONFIRMED");
  });
});

describe("Regresión L1–L4 (hallazgos de la auditoría final del PR #8)", () => {
  it("L4/L3: divergencia durante la reconciliación → responsePayload.diverged y factura SUBMISSION_UNCERTAIN", async () => {
    const invoice = await makeConfirmedDraft(`Cliente L4a ${uniqueSuffix()}`, [
      { description: "cajas de papel", quantity: 2, unitPriceCents: 80000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const pending = await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });
    const payloadHash = computeSubmissionPayloadHash(invoice);
    await prisma.simulatedExternalOperation.create({
      data: {
        externalIdempotencyKey: key,
        payloadHash,
        outcome: "ACCEPTED",
        confirmationCode: "SIM-8888-op1",
      },
    });
    const lineId = invoice.lines[0]?.id;
    expect(lineId).toBeDefined();
    const { consultOperation: realConsult } = await vi.importActual<
      typeof import("../external-integration/simulator.js")
    >("../external-integration/simulator.js");

    // El contenido cambia mientras se consulta el ledger (burlando el lock):
    // la reconciliación debe conservar el veredicto real pero congelar la
    // factura y marcar la divergencia de forma estructurada (L3).
    vi.mocked(consultOperation).mockImplementationOnce(async (externalKey) => {
      await prisma.invoiceLine.update({
        where: { id: lineId as string },
        data: { description: "contenido alterado durante la reconciliación" },
      });
      return realConsult(externalKey);
    });

    const result = await submitInvoice(invoice.id, {});

    expect(result.attempt.id).toBe(pending.id);
    expect(result.attempt.status).toBe("ACCEPTED");
    expect(result.attempt.responseDetail).toContain("divergente");
    const payload = result.attempt.responsePayload as Record<string, unknown> | null;
    expect(payload?.["reconciled"]).toBe(true);
    expect(payload?.["diverged"]).toBe(true);
    expect(result.invoice.status).toBe("SUBMISSION_UNCERTAIN");
    expect(result.invoice.confirmationCode).toBeNull();
  });

  it("L1/L4: reenvío pierde la carrera y el vigente tiene la misma clave con OTRO requestHash → IDEMPOTENCY_KEY_REUSED", async () => {
    const invoice = await makeConfirmedDraft(`Cliente L1 ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 30000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const pending = await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });
    const clientKey = `ck-${randomUUID()}`;

    // Dentro de la consulta al ledger (fuera de tx), un envío concurrente
    // gana: abandona el PENDING y persiste SU intento con nuestra misma
    // clientRequestKey pero un requestHash distinto (otra expectedVersion).
    vi.mocked(consultOperation).mockImplementationOnce(async () => {
      await prisma.externalAttempt.update({
        where: { id: pending.id },
        data: { status: "ABANDONED" },
      });
      await prisma.externalAttempt.create({
        data: {
          invoiceId: invoice.id,
          externalIdempotencyKey: key,
          attemptNumber: 2,
          clientRequestKey: clientKey,
          requestHash: "f".repeat(64),
          payloadHash: pending.payloadHash,
          status: "ACCEPTED",
          sentAt: new Date(),
        },
      });
      return null; // el ledger no conoce la clave → ruta de reenvío
    });

    const error = await expectDomainError(
      submitInvoice(invoice.id, { clientRequestKey: clientKey }),
    );
    expect(error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("L2/L4: backstop P2002 en reenvío con misma clave y mismo requestHash → replay del intento ganador", async () => {
    const invoice = await makeConfirmedDraft(`Cliente L2a ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 31000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const pending = await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });
    const clientKey = `ck-${randomUUID()}`;
    // requestHash de submitInvoice sin expectedVersion: sha256([invoiceId, null]).
    const ourRequestHash = createHash("sha256")
      .update(JSON.stringify([invoice.id, null]))
      .digest("hex");
    let winnerId: string | null = null;

    // La carrera ocurre entre tx1 y la tx de reenvío: el ganador persiste su
    // intento con NUESTRA clientRequestKey y el MISMO requestHash; nuestro
    // createPendingAttempt choca con el @unique [invoiceId, clientRequestKey].
    vi.mocked(consultOperation).mockImplementationOnce(async () => {
      const winner = await prisma.externalAttempt.create({
        data: {
          invoiceId: invoice.id,
          externalIdempotencyKey: key,
          attemptNumber: 2,
          clientRequestKey: clientKey,
          requestHash: ourRequestHash,
          payloadHash: pending.payloadHash,
          status: "ACCEPTED",
          sentAt: new Date(),
        },
      });
      winnerId = winner.id;
      return null;
    });

    const result = await submitInvoice(invoice.id, { clientRequestKey: clientKey });

    expect(result.replayed).toBe(true);
    expect(result.attempt.id).toBe(winnerId);
    expect(result.attempt.status).toBe("ACCEPTED");
    // El PENDING original sigue intacto: su abandono quedó revertido con la tx.
    const original = await prisma.externalAttempt.findUniqueOrThrow({
      where: { id: pending.id },
    });
    expect(original.status).toBe("PENDING");
  });

  it("L2/L4: backstop P2002 en reenvío con misma clave y OTRO requestHash → IDEMPOTENCY_KEY_REUSED", async () => {
    const invoice = await makeConfirmedDraft(`Cliente L2b ${uniqueSuffix()}`, [
      { description: "ítem", quantity: 1, unitPriceCents: 32000 },
    ]);
    const key = externalKeyFor(invoice, 1);
    const pending = await plantPendingAttempt(invoice, { ageMs: 120_000, externalKey: key });
    const clientKey = `ck-${randomUUID()}`;

    vi.mocked(consultOperation).mockImplementationOnce(async () => {
      await prisma.externalAttempt.create({
        data: {
          invoiceId: invoice.id,
          externalIdempotencyKey: key,
          attemptNumber: 2,
          clientRequestKey: clientKey,
          requestHash: "e".repeat(64),
          payloadHash: pending.payloadHash,
          status: "ACCEPTED",
          sentAt: new Date(),
        },
      });
      return null;
    });

    const error = await expectDomainError(
      submitInvoice(invoice.id, { clientRequestKey: clientKey }),
    );
    expect(error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });
});
