import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Carga apps/api/.env si existe (mismo archivo que usa Prisma CLI).
try {
  process.loadEnvFile(new URL("../.env", import.meta.url));
} catch {
  // Sin .env: se usa el entorno del proceso (DATABASE_URL debe estar definido).
}

/**
 * Pruebas de persistencia (Etapa 3): relaciones, restricciones únicas,
 * onDelete, comportamiento del contador y transacciones/rollback.
 *
 * Requieren una PostgreSQL creada por la Etapa 3 (DATABASE_URL en
 * apps/api/.env). Todo lo que crean estas pruebas se elimina en afterAll;
 * el contador vuelve a su valor previo (o la fila se retira si no existía).
 * No implementan ni ejercitan lógica de negocio de endpoints.
 */
const prisma = new PrismaClient();

const invoiceIds: string[] = [];
const orderIds: string[] = [];
const customerIds: string[] = [];
let counterExistedBefore = false;
let counterNextBefore = 1;
let connected = false;

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ").normalize("NFD").replace(/\p{M}/gu, "");
}

async function makeCustomer(name: string) {
  const customer = await prisma.customer.create({
    data: { name, normalizedName: normalizeName(name) },
  });
  customerIds.push(customer.id);
  return customer;
}

async function makeOrder(rawText = "Pedido de prueba de persistencia") {
  const order = await prisma.order.create({
    data: {
      rawText,
      textHash: `test-${randomUUID()}`,
      status: "DRAFT_CREATED",
    },
  });
  orderIds.push(order.id);
  return order;
}

async function makeInvoice(
  orderId: string,
  customerId: string,
  customerNameSnapshot: string,
  extra: { number?: number; confirmationCode?: string } = {},
) {
  const invoice = await prisma.invoice.create({
    data: {
      orderId,
      customerId,
      customerNameSnapshot,
      number: extra.number ?? null,
      confirmationCode: extra.confirmationCode ?? null,
      subtotalCents: 150000,
      itbisCents: 27000,
      totalCents: 177000,
      lines: {
        create: [
          {
            description: "silla",
            quantity: 2,
            unitPriceCents: 75000,
            lineTotalCents: 150000,
            sortOrder: 0,
          },
          { description: "envío", quantity: 1, unitPriceCents: 0, lineTotalCents: 0, sortOrder: 1 },
        ],
      },
    },
  });
  invoiceIds.push(invoice.id);
  return invoice;
}

async function makeAttempt(
  invoiceId: string,
  data: {
    externalIdempotencyKey: string;
    attemptNumber: number;
    clientRequestKey?: string;
    payloadHash?: string;
  },
) {
  return prisma.externalAttempt.create({
    data: {
      invoiceId,
      externalIdempotencyKey: data.externalIdempotencyKey,
      attemptNumber: data.attemptNumber,
      clientRequestKey: data.clientRequestKey ?? null,
      payloadHash: data.payloadHash ?? `hash-${randomUUID()}`,
    },
  });
}

/**
 * Exige que la operación haya sido rechazada por una FK: código P2003 de
 * Prisma o, en algunos entornos, el error nativo 23001/RESTRICT de
 * PostgreSQL envuelto en PrismaClientUnknownRequestError. Cualquier otro
 * error (o éxito de la operación) hace fallar la aserción.
 */
async function expectForeignKeyRejection(promise: Promise<unknown>): Promise<void> {
  const error: unknown = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).not.toBeNull();
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message : String(error);
  expect(code === "P2003" || /23001|RESTRICT|foreign key/i.test(message)).toBe(true);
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
    // Nunca hubo conexión (p. ej. DATABASE_URL inválida): no intentar limpieza.
    await prisma.$disconnect();
    return;
  }
  // Limpieza en orden seguro (Restrict): intentos -> facturas (Cascade líneas) -> órdenes -> clientes.
  if (invoiceIds.length > 0) {
    await prisma.externalAttempt.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }
  if (orderIds.length > 0) {
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }
  if (customerIds.length > 0) {
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
  }
  // Contador: restaurar el estado previo exacto.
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

describe("persistencia: relaciones y navegación", () => {
  it("crea cliente+orden+factura+líneas+intento y los recupera relacionados", async () => {
    const customer = await makeCustomer("Cliente Persistencia Uno");
    const order = await makeOrder();
    const invoice = await makeInvoice(order.id, customer.id, customer.name);
    await makeAttempt(invoice.id, {
      externalIdempotencyKey: `ext-test-${invoice.id}-op1`,
      attemptNumber: 1,
    });

    const found = await prisma.invoice.findUnique({
      where: { id: invoice.id },
      include: {
        customer: true,
        order: true,
        lines: { orderBy: { sortOrder: "asc" } },
        attempts: true,
      },
    });

    expect(found?.customer.id).toBe(customer.id);
    expect(found?.order.id).toBe(order.id);
    expect(found?.customerNameSnapshot).toBe(customer.name);
    expect(found?.lines).toHaveLength(2);
    expect(found?.attempts).toHaveLength(1);
    expect(found?.attempts[0]?.status).toBe("PENDING");
  });

  it("onDelete Cascade: borrar la factura elimina sus líneas", async () => {
    const customer = await makeCustomer("Cliente Persistencia Cascade");
    const order = await makeOrder();
    const invoice = await makeInvoice(order.id, customer.id, customer.name);

    await prisma.invoice.delete({ where: { id: invoice.id } });
    invoiceIds.splice(invoiceIds.indexOf(invoice.id), 1);

    expect(await prisma.invoiceLine.findFirst({ where: { invoiceId: invoice.id } })).toBeNull();
  });

  it("onDelete Restrict: no se puede borrar una factura con intentos ni un cliente con facturas", async () => {
    const customer = await makeCustomer("Cliente Persistencia Restrict");
    const order = await makeOrder();
    const invoice = await makeInvoice(order.id, customer.id, customer.name);
    await makeAttempt(invoice.id, {
      externalIdempotencyKey: `ext-test-${invoice.id}-op1`,
      attemptNumber: 1,
    });

    await expectForeignKeyRejection(prisma.invoice.delete({ where: { id: invoice.id } }));
    await expectForeignKeyRejection(prisma.customer.delete({ where: { id: customer.id } }));
  });
});

describe("persistencia: restricciones únicas", () => {
  it("rechaza normalizedName duplicado, number duplicado y orderId duplicado", async () => {
    const customer = await makeCustomer("José Ñoño Único");
    await expect(
      prisma.customer.create({
        data: { name: "Jose Nono Único", normalizedName: normalizeName("JOSE NONO ÚNICO") },
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    const order = await makeOrder();
    const first = await makeInvoice(order.id, customer.id, customer.name, { number: 900001 });
    expect(first.number).toBe(900001);

    const order2 = await makeOrder();
    await expect(
      makeInvoice(order2.id, customer.id, customer.name, { number: 900001 }),
    ).rejects.toMatchObject({ code: "P2002" });

    await expect(
      prisma.invoice.create({
        data: {
          orderId: order.id,
          customerId: customer.id,
          customerNameSnapshot: customer.name,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("rechaza (externalKey, attemptNumber) duplicado y clientRequestKey duplicado por factura; permite la misma clientRequestKey en otra factura", async () => {
    const customer = await makeCustomer("Cliente Persistencia Idempotencia");
    const order = await makeOrder();
    const invoice = await makeInvoice(order.id, customer.id, customer.name);
    const externalKey = `ext-test-${invoice.id}-op1`;

    await makeAttempt(invoice.id, {
      externalIdempotencyKey: externalKey,
      attemptNumber: 1,
      clientRequestKey: "req-test-1",
    });

    await expect(
      makeAttempt(invoice.id, { externalIdempotencyKey: externalKey, attemptNumber: 1 }),
    ).rejects.toMatchObject({ code: "P2002" });

    await expect(
      makeAttempt(invoice.id, {
        externalIdempotencyKey: `${externalKey}-op2`,
        attemptNumber: 1,
        clientRequestKey: "req-test-1",
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    const order2 = await makeOrder();
    const invoice2 = await makeInvoice(order2.id, customer.id, customer.name);
    const ok = await makeAttempt(invoice2.id, {
      externalIdempotencyKey: `ext-test-${invoice2.id}-op1`,
      attemptNumber: 1,
      clientRequestKey: "req-test-1",
    });
    expect(ok.clientRequestKey).toBe("req-test-1");
  });

  it("rechaza confirmationCode duplicado", async () => {
    const customer = await makeCustomer("Cliente Persistencia Código");
    const order = await makeOrder();
    await makeInvoice(order.id, customer.id, customer.name, { confirmationCode: "SIM-TEST-1" });

    const order2 = await makeOrder();
    await expect(
      makeInvoice(order2.id, customer.id, customer.name, { confirmationCode: "SIM-TEST-1" }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("persistencia: contador y transacciones", () => {
  it("el upsert del seed (update vacío) crea la fila una vez y nunca reinicia la secuencia", async () => {
    const created = await prisma.invoiceCounter.upsert({
      where: { id: 1 },
      create: { id: 1, nextNumber: 1 },
      update: {},
    });
    expect(created.id).toBe(1);

    await prisma.invoiceCounter.update({ where: { id: 1 }, data: { nextNumber: 777 } });
    const again = await prisma.invoiceCounter.upsert({
      where: { id: 1 },
      create: { id: 1, nextNumber: 1 },
      update: {},
    });
    expect(again.nextNumber).toBe(777);
  });

  it("rollback: un error dentro de la tx no persiste la orden creada", async () => {
    let createdId: string | undefined;
    await expect(
      prisma.$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            rawText: "Rollback de prueba",
            textHash: `test-${randomUUID()}`,
            status: "DRAFT_CREATED",
          },
        });
        createdId = order.id;
        throw new Error("rollback-test");
      }),
    ).rejects.toThrow("rollback-test");

    expect(createdId).toBeDefined();
    expect(await prisma.order.findUnique({ where: { id: createdId } })).toBeNull();
  });

  it("rollback del contador: incrementar y fallar deja nextNumber intacto (sin huecos)", async () => {
    await prisma.invoiceCounter.upsert({
      where: { id: 1 },
      create: { id: 1, nextNumber: 1 },
      update: {},
    });
    const before = (await prisma.invoiceCounter.findUniqueOrThrow({ where: { id: 1 } })).nextNumber;

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.invoiceCounter.update({
          where: { id: 1 },
          data: { nextNumber: { increment: 1 } },
        });
        throw new Error("rollback-contador");
      }),
    ).rejects.toThrow("rollback-contador");

    const after = (await prisma.invoiceCounter.findUniqueOrThrow({ where: { id: 1 } })).nextNumber;
    expect(after).toBe(before);
  });

  it("commit: incrementar el contador dentro de una tx persiste el avance", async () => {
    await prisma.invoiceCounter.upsert({
      where: { id: 1 },
      create: { id: 1, nextNumber: 1 },
      update: {},
    });
    const before = (await prisma.invoiceCounter.findUniqueOrThrow({ where: { id: 1 } })).nextNumber;

    const result = await prisma.$transaction(async (tx) => {
      return tx.invoiceCounter.update({
        where: { id: 1 },
        data: { nextNumber: { increment: 1 } },
      });
    });

    expect(result.nextNumber).toBe(before + 1);
  });
});
