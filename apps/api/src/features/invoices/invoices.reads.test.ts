import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { confirmInvoice } from "./confirm.service.js";
import { createDraft } from "./invoices.service.js";
import { getInvoiceDetail, listInvoices } from "./invoices.service.js";
import { computeSubmissionPayloadHash } from "./invoice-payload.js";

// Carga apps/api/.env si existe (mismo archivo que usa Prisma CLI).
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Sin .env: se usa el entorno del proceso (DATABASE_URL debe estar definido).
}

/**
 * Pruebas de integración de las lecturas HTTP de facturas (B6.1):
 * `listInvoices` (filtro por estado + paginación), `getInvoiceDetail`
 * (líneas, `possibleDuplicateOf` informativo e historial de intentos) y
 * `listAttemptsByInvoice`. Requiere la PostgreSQL de la Etapa 3; todo lo
 * creado se elimina en afterAll y el contador se restaura.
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

async function trackDraft(
  customerName: string,
  lines: { description: string; quantity: number; unitPriceCents: number }[] = [
    { description: "ítem de lectura", quantity: 1, unitPriceCents: 100000 },
  ],
) {
  const result = await createDraft({
    rawText: `B6.1 reads ${uniqueSuffix()}`,
    idempotencyKey: `k-${randomUUID()}`,
    customerName,
    taxMode: "EXCLUDED",
    lines,
  });
  invoiceIds.push(result.invoice.id);
  orderIds.push(result.invoice.order.id);
  const normalized = result.invoice.customer?.normalizedName;
  if (normalized !== undefined && !customerNormalizedNames.includes(normalized)) {
    customerNormalizedNames.push(normalized);
  }
  return result.invoice;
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

describe("B6.1: listInvoices — filtro y paginación", () => {
  it("filtra por status y devuelve solo el resumen (sin líneas)", async () => {
    const draft = await trackDraft(`Cliente Lista ${uniqueSuffix()}`);
    const confirmed = await confirmInvoice(draft.id, { expectedVersion: draft.version });
    invoiceIds.push(confirmed.invoice.id);

    const draftPage = await listInvoices({ status: "DRAFT", limit: 100, offset: 0 });
    expect(draftPage.some((i) => i.id === draft.id)).toBe(false);

    const confirmedPage = await listInvoices({ status: "CONFIRMED", limit: 100, offset: 0 });
    const row = confirmedPage.find((i) => i.id === draft.id);
    expect(row).toBeDefined();
    expect(row).toMatchObject({
      id: draft.id,
      status: "CONFIRMED",
      number: confirmed.invoice.number,
      customerNameSnapshot: draft.customerNameSnapshot,
    });
    // Resumen: sin líneas ni campos internos.
    expect(row).not.toHaveProperty("lines");
    expect(row).not.toHaveProperty("taxRateBps");
    expect(row).not.toHaveProperty("signatureHash");

    const firstPage = await listInvoices({ limit: 1, offset: 0 });
    expect(firstPage).toHaveLength(1);
    const emptyPage = await listInvoices({ limit: 50, offset: 1_000_000 });
    expect(emptyPage).toHaveLength(0);
  });
});

describe("B6.1: getInvoiceDetail — líneas, duplicados e intentos", () => {
  it("borrador: líneas incluidas, sin duplicados ni intentos", async () => {
    const draft = await trackDraft(`Cliente DetInv ${uniqueSuffix()}`);

    const detail = await getInvoiceDetail(draft.id);

    expect(detail.invoice.id).toBe(draft.id);
    expect(detail.invoice.lines).toHaveLength(1);
    expect(detail.possibleDuplicateOf).toEqual([]);
    expect(detail.attempts).toEqual([]);
  });

  it("possibleDuplicateOf lista la factura confirmada gemela (informativo)", async () => {
    const customerName = `Cliente Gemelo ${uniqueSuffix()}`;
    const lines = [{ description: "producto idéntico", quantity: 2, unitPriceCents: 50000 }];
    const first = await trackDraft(customerName, lines);
    const second = await trackDraft(customerName, lines);

    const c1 = await confirmInvoice(first.id, { expectedVersion: first.version });
    const c2 = await confirmInvoice(second.id, {
      expectedVersion: second.version,
      acknowledgeDuplicate: true,
    });
    invoiceIds.push(c1.invoice.id, c2.invoice.id);

    const detail = await getInvoiceDetail(second.id);
    expect(detail.possibleDuplicateOf.map((c) => c.id)).toContain(first.id);
    const dup = detail.possibleDuplicateOf.find((c) => c.id === first.id);
    expect(dup?.number).toBe(c1.invoice.number);
    expect(dup?.confirmedAt).not.toBeNull();
  });

  it("attempts devuelve el historial en orden cronológico", async () => {
    const draft = await trackDraft(`Cliente Intentos ${uniqueSuffix()}`);
    const confirmed = await confirmInvoice(draft.id, { expectedVersion: draft.version });
    invoiceIds.push(confirmed.invoice.id);

    const older = await prisma.externalAttempt.create({
      data: {
        invoiceId: draft.id,
        externalIdempotencyKey: `ext_test_${uniqueSuffix()}`,
        attemptNumber: 1,
        status: "REJECTED",
        payloadHash: computeSubmissionPayloadHash(confirmed.invoice),
        rejectionReason: "motivo",
        sentAt: new Date("2026-01-01T00:00:00Z"),
      },
    });
    const newer = await prisma.externalAttempt.create({
      data: {
        invoiceId: draft.id,
        externalIdempotencyKey: `ext_test_${uniqueSuffix()}`,
        attemptNumber: 1,
        status: "ACCEPTED",
        payloadHash: computeSubmissionPayloadHash(confirmed.invoice),
        sentAt: new Date("2026-01-02T00:00:00Z"),
      },
    });

    const detail = await getInvoiceDetail(draft.id);
    expect(detail.attempts.map((a) => a.id)).toEqual([older.id, newer.id]);
  });

  it("getInvoiceDetail de inexistente → NOT_FOUND", async () => {
    await expect(getInvoiceDetail("no-existe")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
