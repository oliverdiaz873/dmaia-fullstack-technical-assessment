import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PossibleDuplicateError } from "../errors.js";
import { createDraft } from "./invoices.service.js";
import { confirmInvoice } from "./confirm.service.js";
import { patchInvoice } from "./invoices.service.js";

// Carga apps/api/.env si existe (mismo archivo que usa Prisma CLI).
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Sin .env: se usa el entorno del proceso (DATABASE_URL debe estar definido).
}

/**
 * Pruebas de integración de la confirmación y numeración (B4): asignación
 * transaccional del número vía InvoiceCounter (sin huecos por rollback),
 * replay por clave HTTP, conflicto de clave entre facturas, INVALID_STATE /
 * VERSION_CONFLICT / VALIDATION_ERROR, detección de duplicados por
 * signatureHash con ventana de 30 días, reintento con acknowledgeDuplicate,
 * concurrencia (misma factura, facturas distintas, duplicados idénticos) y
 * recálculo de signatureHash en PATCH de factura numerada.
 *
 * Requieren la PostgreSQL de la Etapa 3; todo lo creado se elimina en
 * afterAll y el contador vuelve a su valor previo. Las suites de
 * integración corren en serie (fileParallelism: false) porque comparten la
 * misma BD y el contador global.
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

async function trackDraft(rawText: string, customerName: string) {
  const result = await createDraft({
    rawText,
    idempotencyKey: `k-${randomUUID()}`,
    customerName,
    taxMode: "EXCLUDED",
    lines: [{ description: "ítem de prueba", quantity: 1, unitPriceCents: 100000 }],
  });
  invoiceIds.push(result.invoice.id);
  orderIds.push(result.invoice.order.id);
  const normalized = result.invoice.customer?.normalizedName;
  if (normalized !== undefined && !customerNormalizedNames.includes(normalized)) {
    customerNormalizedNames.push(normalized);
  }
  return result.invoice;
}

async function nextNumber(): Promise<number> {
  const counter = await prisma.invoiceCounter.findUniqueOrThrow({ where: { id: 1 } });
  return counter.nextNumber;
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

describe("B4: confirmInvoice — asignación de número y estados", () => {
  it("confirma un DRAFT: número consecutivo, CONFIRMED, confirmedAt, signatureHash y version++", async () => {
    const invoice = await trackDraft(`B4 alta ${uniqueSuffix()}`, `Cliente Conf ${uniqueSuffix()}`);
    expect(invoice.status).toBe("DRAFT");
    expect(invoice.number).toBeNull();

    const before = await nextNumber();
    const result = await confirmInvoice(invoice.id, { expectedVersion: invoice.version });

    expect(result.replayed).toBe(false);
    expect(result.invoice.status).toBe("CONFIRMED");
    expect(result.invoice.number).toBe(before);
    expect(result.invoice.confirmedAt).not.toBeNull();
    expect(result.invoice.signatureHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.invoice.version).toBe(invoice.version + 1);
    expect(result.invoice.duplicateAcknowledged).toBe(false);
    expect(await nextNumber()).toBe(before + 1);
  });

  it("dos confirmaciones seguidas asignan números consecutivos", async () => {
    const a = await trackDraft(`B4 seq a ${uniqueSuffix()}`, `Cliente SeqA ${uniqueSuffix()}`);
    const b = await trackDraft(`B4 seq b ${uniqueSuffix()}`, `Cliente SeqB ${uniqueSuffix()}`);

    const ra = await confirmInvoice(a.id, { expectedVersion: a.version });
    const rb = await confirmInvoice(b.id, { expectedVersion: b.version });

    expect(ra.invoice.number).not.toBeNull();
    expect(rb.invoice.number).toBe((ra.invoice.number ?? 0) + 1);
  });

  it("INVALID_STATE al confirmar una factura ya CONFIRMED sin replay", async () => {
    const invoice = await trackDraft(
      `B4 estado ${uniqueSuffix()}`,
      `Cliente Est ${uniqueSuffix()}`,
    );
    await confirmInvoice(invoice.id, { expectedVersion: invoice.version });

    const error = await expectDomainError(
      confirmInvoice(invoice.id, { expectedVersion: invoice.version + 1 }),
    );
    expect(error.code).toBe("INVALID_STATE");
  });

  it("VERSION_CONFLICT con expectedVersion vencida, sin consumir número", async () => {
    const invoice = await trackDraft(
      `B4 conflicto ${uniqueSuffix()}`,
      `Cliente Cv ${uniqueSuffix()}`,
    );
    const before = await nextNumber();

    const error = await expectDomainError(
      confirmInvoice(invoice.id, { expectedVersion: invoice.version + 5 }),
    );
    expect(error.code).toBe("VERSION_CONFLICT");
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(after.status).toBe("DRAFT");
    expect(after.number).toBeNull();
    expect(await nextNumber()).toBe(before);
  });

  it("VALIDATION_ERROR en borrador con total 0, sin consumir número", async () => {
    const result = await createDraft({
      rawText: `B4 cero ${uniqueSuffix()}`,
      idempotencyKey: `k-${randomUUID()}`,
      customerName: `Cliente Cero ${uniqueSuffix()}`,
      taxMode: "EXCLUDED",
      lines: [{ description: "cortesía", quantity: 1, unitPriceCents: 0 }],
    });
    invoiceIds.push(result.invoice.id);
    orderIds.push(result.invoice.order.id);
    const normalized = result.invoice.customer?.normalizedName;
    if (normalized !== undefined) {
      customerNormalizedNames.push(normalized);
    }

    const before = await nextNumber();
    const error = await expectDomainError(
      confirmInvoice(result.invoice.id, { expectedVersion: result.invoice.version }),
    );
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(await nextNumber()).toBe(before);
  });
});

describe("B4: confirmInvoice — replay e idempotencia", () => {
  it("replay con misma clave y mismo payload devuelve la factura sin nuevo número", async () => {
    const invoice = await trackDraft(
      `B4 replay ${uniqueSuffix()}`,
      `Cliente Rep ${uniqueSuffix()}`,
    );
    const key = `conf-${randomUUID()}`;
    const input = { expectedVersion: invoice.version, idempotencyKey: key };

    const first = await confirmInvoice(invoice.id, input);
    const before = await nextNumber();
    const second = await confirmInvoice(invoice.id, input);

    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.invoice.id).toBe(first.invoice.id);
    expect(second.invoice.number).toBe(first.invoice.number);
    expect(await nextNumber()).toBe(before);
  });

  it("misma clave con payload distinto: IDEMPOTENCY_KEY_REUSED", async () => {
    const invoice = await trackDraft(`B4 hash ${uniqueSuffix()}`, `Cliente Hash ${uniqueSuffix()}`);
    const key = `conf-${randomUUID()}`;
    await confirmInvoice(invoice.id, {
      expectedVersion: invoice.version,
      idempotencyKey: key,
    });

    const error = await expectDomainError(
      confirmInvoice(invoice.id, {
        expectedVersion: invoice.version,
        acknowledgeDuplicate: true,
        idempotencyKey: key,
      }),
    );
    expect(error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("la misma clave en otra factura: IDEMPOTENCY_KEY_REUSED y la segunda queda DRAFT", async () => {
    const a = await trackDraft(`B4 keyA ${uniqueSuffix()}`, `Cliente KeyA ${uniqueSuffix()}`);
    const b = await trackDraft(`B4 keyB ${uniqueSuffix()}`, `Cliente KeyB ${uniqueSuffix()}`);
    const key = `conf-${randomUUID()}`;
    const before = await nextNumber();

    await confirmInvoice(a.id, { expectedVersion: a.version, idempotencyKey: key });
    const error = await expectDomainError(
      confirmInvoice(b.id, { expectedVersion: b.version, idempotencyKey: key }),
    );
    expect(error.code).toBe("IDEMPOTENCY_KEY_REUSED");

    const bAfter = await prisma.invoice.findUniqueOrThrow({ where: { id: b.id } });
    expect(bAfter.status).toBe("DRAFT");
    expect(bAfter.number).toBeNull();
    expect(await nextNumber()).toBe(before + 1); // solo la de A consumió número
  });
});

describe("B4: confirmInvoice — duplicados por signatureHash", () => {
  async function makeIdenticalPair() {
    const customer = `Cliente Dup ${uniqueSuffix()}`;
    const lines = [{ description: "producto idéntico", quantity: 2, unitPriceCents: 50000 }];
    const mk = async (tag: string) => {
      const result = await createDraft({
        rawText: `B4 dup ${tag} ${uniqueSuffix()}`,
        idempotencyKey: `k-${randomUUID()}`,
        customerName: customer,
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
    };
    return { first: await mk("a"), second: await mk("b") };
  }

  it("segunda factura idéntica ⇒ POSSIBLE_DUPLICATE sin consumir número; reintento con acknowledgeDuplicate confirma", async () => {
    const { first, second } = await makeIdenticalPair();
    await confirmInvoice(first.id, { expectedVersion: first.version });

    const before = await nextNumber();
    const key = `conf-${randomUUID()}`;
    const error = await expectDomainError(
      confirmInvoice(second.id, {
        expectedVersion: second.version,
        idempotencyKey: key,
      }),
    );
    expect(error.code).toBe("POSSIBLE_DUPLICATE");
    const details = (error as unknown as PossibleDuplicateError).details as {
      candidates: { id: string }[];
    };
    expect(details.candidates.map((c) => c.id)).toContain(first.id);

    // Rollback completo: sigue DRAFT, misma versión y el contador intacto.
    const secondAfter = await prisma.invoice.findUniqueOrThrow({ where: { id: second.id } });
    expect(secondAfter.status).toBe("DRAFT");
    expect(secondAfter.version).toBe(second.version);
    expect(await nextNumber()).toBe(before);

    // Reintento con la MISMA clave + acknowledgeDuplicate: el intento fallido
    // no persistió clave alguna, así que la clave sigue disponible.
    const retried = await confirmInvoice(second.id, {
      expectedVersion: second.version,
      acknowledgeDuplicate: true,
      idempotencyKey: key,
    });
    expect(retried.replayed).toBe(false);
    expect(retried.invoice.status).toBe("CONFIRMED");
    expect(retried.invoice.duplicateAcknowledged).toBe(true);
    expect(retried.invoice.number).toBe(before);
    expect(await nextNumber()).toBe(before + 1);
  });

  it("contenido distinto con mismo cliente NO es duplicado", async () => {
    const customer = `Cliente NoDup ${uniqueSuffix()}`;
    const mk = async (tag: string, cents: number) => {
      const result = await createDraft({
        rawText: `B4 nodup ${tag} ${uniqueSuffix()}`,
        idempotencyKey: `k-${randomUUID()}`,
        customerName: customer,
        taxMode: "EXCLUDED",
        lines: [{ description: "ítem distinto", quantity: 1, unitPriceCents: cents }],
      });
      invoiceIds.push(result.invoice.id);
      orderIds.push(result.invoice.order.id);
      const normalized = result.invoice.customer?.normalizedName;
      if (normalized !== undefined && !customerNormalizedNames.includes(normalized)) {
        customerNormalizedNames.push(normalized);
      }
      return result.invoice;
    };
    const a = await mk("a", 100000);
    const b = await mk("b", 200000);
    await confirmInvoice(a.id, { expectedVersion: a.version });
    const rb = await confirmInvoice(b.id, { expectedVersion: b.version });
    expect(rb.invoice.status).toBe("CONFIRMED");
    expect(rb.invoice.duplicateAcknowledged).toBe(false);
  });
});

describe("B4: confirmInvoice — concurrencia", () => {
  it("dos confirms de la MISMA factura con la misma clave: una sola confirmación y un replay", async () => {
    const invoice = await trackDraft(`B4 conc1 ${uniqueSuffix()}`, `Cliente C1 ${uniqueSuffix()}`);
    const key = `conf-${randomUUID()}`;
    const input = { expectedVersion: invoice.version, idempotencyKey: key };
    const before = await nextNumber();

    const [a, b] = await Promise.all([
      confirmInvoice(invoice.id, input),
      confirmInvoice(invoice.id, input),
    ]);

    expect(a.invoice.id).toBe(b.invoice.id);
    expect(a.invoice.number).toBe(b.invoice.number);
    expect([a.replayed, b.replayed].filter(Boolean)).toHaveLength(1);
    expect(await nextNumber()).toBe(before + 1);
  });

  it("dos confirms de facturas DISTINTAS concurrentes: números únicos y consecutivos", async () => {
    const a = await trackDraft(`B4 conc2a ${uniqueSuffix()}`, `Cliente C2A ${uniqueSuffix()}`);
    const b = await trackDraft(`B4 conc2b ${uniqueSuffix()}`, `Cliente C2B ${uniqueSuffix()}`);
    const before = await nextNumber();

    const [ra, rb] = await Promise.all([
      confirmInvoice(a.id, { expectedVersion: a.version, idempotencyKey: `conf-${randomUUID()}` }),
      confirmInvoice(b.id, { expectedVersion: b.version, idempotencyKey: `conf-${randomUUID()}` }),
    ]);

    const numbers = [ra.invoice.number, rb.invoice.number].sort((x, y) => (x ?? 0) - (y ?? 0));
    expect(numbers[0]).not.toBeNull();
    expect(numbers[1]).toBe((numbers[0] ?? 0) + 1);
    expect(await nextNumber()).toBe(before + 2);
  });

  it("dos facturas IDÉNTICAS concurrentes: una confirma, la otra recibe POSSIBLE_DUPLICATE", async () => {
    const customer = `Cliente ConcDup ${uniqueSuffix()}`;
    const lines = [{ description: "idéntico concurrente", quantity: 1, unitPriceCents: 75000 }];
    const mk = async (tag: string) => {
      const result = await createDraft({
        rawText: `B4 concdup ${tag} ${uniqueSuffix()}`,
        idempotencyKey: `k-${randomUUID()}`,
        customerName: customer,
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
    };
    const a = await mk("a");
    const b = await mk("b");
    const before = await nextNumber();

    const settled = await Promise.allSettled([
      confirmInvoice(a.id, { expectedVersion: a.version }),
      confirmInvoice(b.id, { expectedVersion: b.version }),
    ]);

    const fulfilled = settled.filter((s) => s.status === "fulfilled");
    const rejected = settled.filter((s) => s.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const winner = (fulfilled[0] as PromiseFulfilledResult<{ invoice: { status: string } }>).value;
    expect(winner.invoice.status).toBe("CONFIRMED");
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "POSSIBLE_DUPLICATE",
    });
    // Solo el ganador consumió número: el perdedor revirtió su incremento.
    expect(await nextNumber()).toBe(before + 1);

    const loser = rejected[0] === settled[0] ? a : b;
    const retried = await confirmInvoice(loser.id, {
      expectedVersion: loser.version,
      acknowledgeDuplicate: true,
    });
    expect(retried.invoice.status).toBe("CONFIRMED");
    expect(retried.invoice.number).toBe(before + 1);
  });
});

describe("B4: signatureHash en PATCH de factura numerada", () => {
  it("conservar el número tras simular REJECTED y recalcular la firma con el contenido corregido", async () => {
    const invoice = await trackDraft(
      `B4 patch ${uniqueSuffix()}`,
      `Cliente Patch ${uniqueSuffix()}`,
    );
    const confirmed = await confirmInvoice(invoice.id, { expectedVersion: invoice.version });
    expect(confirmed.invoice.signatureHash).not.toBeNull();
    const signatureBefore = confirmed.invoice.signatureHash;
    const numberBefore = confirmed.invoice.number;

    // Simulación del veredicto rechazado (el flujo real llega en B5).
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: "REJECTED", lastRejectionReason: "prueba" },
    });

    const patched = await patchInvoice(invoice.id, {
      expectedVersion: confirmed.invoice.version,
      lines: [
        { description: "ítem corregido", quantity: 3, unitPriceCents: 40000 },
        { description: "segundo ítem", quantity: 1, unitPriceCents: 10000 },
      ],
    });

    expect(patched.number).toBe(numberBefore);
    expect(patched.status).toBe("REJECTED");
    expect(patched.signatureHash).not.toBe(signatureBefore);
    expect(patched.signatureHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("B4 · correcciones: ventana de duplicados, firma tras corrección y contador", () => {
  async function makeContentDraft(
    customerName: string,
    lines: {
      description: string;
      quantity: number;
      unitPriceCents: number;
      discountBps?: number;
    }[],
  ) {
    const result = await createDraft({
      rawText: `B4 fix ${uniqueSuffix()}`,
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

  it("ventana de 30 días: una firma confirmada hace más de 30 días NO es candidata", async () => {
    const customer = `Cliente Win ${uniqueSuffix()}`;
    const lines = [{ description: "ítem ventana", quantity: 1, unitPriceCents: 100000 }];
    const old = await makeContentDraft(customer, lines);
    await confirmInvoice(old.id, { expectedVersion: old.version });
    // Envejecer la confirmación fuera de la ventana (sin tocar la firma).
    await prisma.invoice.update({
      where: { id: old.id },
      data: { confirmedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });

    const recent = await makeContentDraft(customer, lines);
    const result = await confirmInvoice(recent.id, { expectedVersion: recent.version });
    expect(result.invoice.status).toBe("CONFIRMED");
    expect(result.invoice.duplicateAcknowledged).toBe(false);
  });

  it("la firma recalculada de un REJECTED corregido SÍ participa en la detección de duplicados", async () => {
    const customer = `Cliente Corr ${uniqueSuffix()}`;
    const contentX = [{ description: "servicio detallado", quantity: 1, unitPriceCents: 80000 }];
    const contentY = [{ description: "borrador original", quantity: 2, unitPriceCents: 50000 }];

    // A: se confirma con contenido Y, se simula rechazo y se corrige a X.
    const a = await makeContentDraft(customer, contentY);
    const confirmedA = await confirmInvoice(a.id, { expectedVersion: a.version });
    await prisma.invoice.update({
      where: { id: a.id },
      data: { status: "REJECTED", lastRejectionReason: "prueba" },
    });
    // C: ya confirmada con el contenido X ANTES de corregir A (si A ya
    // tuviera la firma de X, la confirmación de C sería POSSIBLE_DUPLICATE).
    const c = await makeContentDraft(customer, contentX);
    await confirmInvoice(c.id, { expectedVersion: c.version });

    // Ahora A se corrige a X: su firma recalculada coincide con la de C.
    await patchInvoice(a.id, {
      expectedVersion: confirmedA.invoice.version,
      lines: contentX,
    });

    // B: nuevo borrador con el mismo contenido X → ambas (A corregida y C) candidatas.
    const b = await makeContentDraft(customer, contentX);
    const error = await expectDomainError(confirmInvoice(b.id, { expectedVersion: b.version }));
    expect(error.code).toBe("POSSIBLE_DUPLICATE");
    const details = (error as unknown as PossibleDuplicateError).details as {
      candidates: { id: string }[];
    };
    expect(details.candidates.map((cnd) => cnd.id)).toEqual(expect.arrayContaining([a.id, c.id]));
  });

  it("misma clave de confirmación en facturas DISTINTAS concurrentes: una confirma, la otra IDEMPOTENCY_KEY_REUSED", async () => {
    const a = await makeContentDraft(`Cliente CK1 ${uniqueSuffix()}`, [
      { description: "ítem a", quantity: 1, unitPriceCents: 60000 },
    ]);
    const b = await makeContentDraft(`Cliente CK2 ${uniqueSuffix()}`, [
      { description: "ítem b", quantity: 1, unitPriceCents: 70000 },
    ]);
    const key = `conf-${randomUUID()}`;
    const before = await nextNumber();

    const settled = await Promise.allSettled([
      confirmInvoice(a.id, { expectedVersion: a.version, idempotencyKey: key }),
      confirmInvoice(b.id, { expectedVersion: b.version, idempotencyKey: key }),
    ]);

    const fulfilled = settled.filter((s) => s.status === "fulfilled");
    const rejected = settled.filter((s) => s.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(
      (fulfilled[0] as PromiseFulfilledResult<{ invoice: { status: string } }>).value.invoice
        .status,
    ).toBe("CONFIRMED");
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "IDEMPOTENCY_KEY_REUSED",
    });
    expect(await nextNumber()).toBe(before + 1);
  });

  it("acknowledgeDuplicate sin candidatos reales: confirma y marca duplicateAcknowledged", async () => {
    const invoice = await makeContentDraft(`Cliente Ack ${uniqueSuffix()}`, [
      { description: "ítem único", quantity: 1, unitPriceCents: 45000 },
    ]);
    const result = await confirmInvoice(invoice.id, {
      expectedVersion: invoice.version,
      acknowledgeDuplicate: true,
    });
    expect(result.invoice.status).toBe("CONFIRMED");
    expect(result.invoice.duplicateAcknowledged).toBe(true);
  });

  it("INTERNAL_ERROR tipado si falta la fila InvoiceCounter id=1 (y el contador se restaura)", async () => {
    const invoice = await makeContentDraft(`Cliente Cnt ${uniqueSuffix()}`, [
      { description: "ítem contador", quantity: 1, unitPriceCents: 30000 },
    ]);
    const counter = await prisma.invoiceCounter.findUniqueOrThrow({ where: { id: 1 } });
    await prisma.invoiceCounter.delete({ where: { id: 1 } });
    try {
      const error = await expectDomainError(
        confirmInvoice(invoice.id, { expectedVersion: invoice.version }),
      );
      expect(error.code).toBe("INTERNAL_ERROR");
      const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
      expect(after.status).toBe("DRAFT");
      expect(after.number).toBeNull();
    } finally {
      await prisma.invoiceCounter.upsert({
        where: { id: 1 },
        create: { id: 1, nextNumber: counter.nextNumber },
        update: { nextNumber: counter.nextNumber },
      });
    }
  });
});
