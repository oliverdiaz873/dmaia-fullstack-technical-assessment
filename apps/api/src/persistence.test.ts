import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { findOrCreateByNormalizedName } from "./features/customers/customers.repository.js";
import {
  createDraft,
  getInvoiceById,
  patchInvoice,
  type CreateDraftResult,
} from "./features/invoices/invoices.service.js";

// Carga apps/api/.env si existe (mismo archivo que usa Prisma CLI).
try {
  process.loadEnvFile(new URL("../.env", import.meta.url));
} catch {
  // Sin .env: se usa el entorno del proceso (DATABASE_URL debe estar definido).
}

/**
 * Pruebas de persistencia (Etapa 3) y de servicios B2 (Etapa 4): relaciones,
 * restricciones únicas, onDelete, contador, transacciones/rollback, clientes,
 * borradores con cálculo en servidor, PATCH optimista y guarda por estados,
 * concurrencia, idempotencia de órdenes y CHECKs de BD.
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

// ---------------------------------------------------------------------------
// Etapa 4 · B2: servicios de persistencia (clientes, órdenes, borradores)
// ---------------------------------------------------------------------------

function trackCreated(result: CreateDraftResult): void {
  invoiceIds.push(result.invoice.id);
  orderIds.push(result.invoice.orderId);
  if (!customerIds.includes(result.invoice.customerId)) {
    customerIds.push(result.invoice.customerId);
  }
}

describe("B2: creación de borradores (servicio)", () => {
  it("crea orden+cliente+factura+líneas en una tx con totales del servidor (caso 1)", async () => {
    const result = await createDraft({
      rawText:
        "Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una y 1 mesa a RD$4,000, más ITBIS.",
      customerName: "Muebles Sol B2",
      taxMode: "EXCLUDED",
      lines: [
        { description: "sillas", quantity: 2, unitPriceCents: 150000 },
        { description: "mesa", quantity: 1, unitPriceCents: 400000 },
      ],
    });
    trackCreated(result);

    expect(result.replayed).toBe(false);
    expect(result.invoice.status).toBe("DRAFT");
    expect(result.invoice.number).toBeNull();
    expect(result.invoice.version).toBe(1);
    expect(result.invoice.subtotalCents).toBe(700000);
    expect(result.invoice.itbisCents).toBe(126000);
    expect(result.invoice.totalCents).toBe(826000);
    expect(result.invoice.customerNameSnapshot).toBe("Muebles Sol B2");
    expect(result.invoice.order.status).toBe("DRAFT_CREATED");
    expect(result.invoice.lines.map((l) => l.lineTotalCents)).toEqual([300000, 400000]);
  });

  it("reutiliza el cliente por nombre normalizado (acentos, caso y espacios)", async () => {
    const first = await createDraft({
      rawText: "Pedido B2 reutilización de cliente",
      customerName: "Ferretería Luna B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "tornillos", quantity: 1, unitPriceCents: 1000 }],
    });
    trackCreated(first);
    const second = await createDraft({
      rawText: "Otro pedido B2 reutilización de cliente",
      customerName: "  FERRETERIA   LUNA B2 ",
      taxMode: "EXCLUDED",
      lines: [{ description: "tuercas", quantity: 1, unitPriceCents: 2000 }],
    });
    trackCreated(second);

    expect(second.invoice.customerId).toBe(first.invoice.customerId);
    expect(second.invoice.customerNameSnapshot).toBe("Ferretería Luna B2");
  });

  it("rechaza sortOrder duplicados (explícitos o contra el default por índice) sin crear nada", async () => {
    await expect(
      createDraft({
        rawText: "Pedido sortOrder duplicado B2",
        customerName: "Cliente SortOrder B2",
        taxMode: "EXCLUDED",
        lines: [
          { description: "a", quantity: 1, unitPriceCents: 100, sortOrder: 0 },
          { description: "b", quantity: 1, unitPriceCents: 100, sortOrder: 0 },
        ],
      }),
    ).rejects.toThrow(/sortOrder|únicos/i);
    await expect(
      createDraft({
        rawText: "Pedido sortOrder colisión default B2",
        customerName: "Cliente SortOrder B2",
        taxMode: "EXCLUDED",
        lines: [
          { description: "a", quantity: 1, unitPriceCents: 100, sortOrder: 1 },
          { description: "b", quantity: 1, unitPriceCents: 100 },
        ],
      }),
    ).rejects.toThrow(/sortOrder|únicos/i);
    expect(await prisma.order.count({ where: { rawText: "Pedido sortOrder duplicado B2" } })).toBe(
      0,
    );
    expect(
      await prisma.order.count({ where: { rawText: "Pedido sortOrder colisión default B2" } }),
    ).toBe(0);
  });

  it("dos createDraft concurrentes con el mismo cliente nuevo: ambos exitosos, un solo cliente", async () => {
    const suffix = randomUUID().slice(0, 8);
    const results = await Promise.allSettled([
      createDraft({
        rawText: `Pedido concurrente A ${suffix}`,
        customerName: `Carrera Cliente ${suffix}`,
        taxMode: "EXCLUDED",
        lines: [{ description: "ítem A", quantity: 1, unitPriceCents: 1000 }],
      }),
      createDraft({
        rawText: `Pedido concurrente B ${suffix}`,
        customerName: `carrera cliente ${suffix}`,
        taxMode: "EXCLUDED",
        lines: [{ description: "ítem B", quantity: 2, unitPriceCents: 2000 }],
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    expect(fulfilled).toHaveLength(2);
    for (const result of fulfilled) {
      trackCreated((result as PromiseFulfilledResult<CreateDraftResult>).value);
    }
    const invoices = fulfilled.map(
      (r) => (r as PromiseFulfilledResult<CreateDraftResult>).value.invoice,
    );
    expect(invoices[0]?.id).not.toBe(invoices[1]?.id);
    expect(invoices[0]?.customerId).toBe(invoices[1]?.customerId);
    expect(
      await prisma.customer.count({
        where: { normalizedName: `carrera cliente ${suffix}` },
      }),
    ).toBe(1);
  });

  it("findOrCreate concurrente del mismo cliente: una sola fila", async () => {
    const results = await Promise.all([
      findOrCreateByNormalizedName("Cliente Concurrente B2"),
      findOrCreateByNormalizedName("CLIENTE CONCURRENTE B2"),
      findOrCreateByNormalizedName("cliente concurrente b2"),
      findOrCreateByNormalizedName("  Cliente   Concurrente   B2  "),
    ]);
    const ids = new Set(results.map((c) => c.id));
    expect(ids.size).toBe(1);
    customerIds.push(results[0]!.id);
    expect(
      await prisma.customer.count({ where: { normalizedName: "cliente concurrente b2" } }),
    ).toBe(1);
  });
});

describe("B2: PATCH de borradores", () => {
  it("aplica cambios, recalcula totales y sube la versión; cliente y snapshot consistentes", async () => {
    const created = await createDraft({
      rawText: "Pedido B2 para patch",
      customerName: "Cliente Patch B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "sillas", quantity: 2, unitPriceCents: 150000 }],
    });
    trackCreated(created);

    const patched = await patchInvoice(created.invoice.id, {
      expectedVersion: 1,
      customerName: "Cliente Cambiado B2",
      lines: [{ description: "mesa", quantity: 1, unitPriceCents: 400000 }],
    });

    expect(patched.version).toBe(2);
    expect(patched.customerNameSnapshot).toBe("Cliente Cambiado B2");
    expect(patched.customer.name).toBe("Cliente Cambiado B2");
    customerIds.push(patched.customerId);
    expect(patched.lines).toHaveLength(1);
    expect(patched.lines[0]?.description).toBe("mesa");
    expect(patched.subtotalCents).toBe(400000);
    expect(patched.itbisCents).toBe(72000);
    expect(patched.totalCents).toBe(472000);
  });

  it("cambiar taxMode a INCLUDED recalcula la base (caso 2)", async () => {
    const created = await createDraft({
      rawText: "Pedido B2 incluido",
      customerName: "Cliente Incluido B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "artículo único", quantity: 1, unitPriceCents: 590000 }],
    });
    trackCreated(created);
    expect(created.invoice.totalCents).toBe(696200);

    const patched = await patchInvoice(created.invoice.id, {
      expectedVersion: 1,
      taxMode: "INCLUDED",
    });
    expect(patched.subtotalCents).toBe(500000);
    expect(patched.itbisCents).toBe(90000);
    expect(patched.totalCents).toBe(590000);
  });

  it("PATCH con sortOrder duplicados: validación controlada y datos intactos", async () => {
    const created = await createDraft({
      rawText: "Pedido B2 sortOrder en patch",
      customerName: "Cliente SortOrder Patch B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "original", quantity: 1, unitPriceCents: 100000 }],
    });
    trackCreated(created);

    await expect(
      patchInvoice(created.invoice.id, {
        expectedVersion: 1,
        lines: [
          { description: "a", quantity: 1, unitPriceCents: 100, sortOrder: 5 },
          { description: "b", quantity: 1, unitPriceCents: 100, sortOrder: 5 },
        ],
      }),
    ).rejects.toThrow(/sortOrder|únicos/i);

    const after = await getInvoiceById(created.invoice.id);
    expect(after.version).toBe(1);
    expect(after.lines[0]?.description).toBe("original");
  });

  it("dos PATCH concurrentes hacia el mismo cliente nuevo: uno gana y el otro es VERSION_CONFLICT", async () => {
    const created = await createDraft({
      rawText: "Pedido B2 concurrencia patch cliente",
      customerName: "Cliente Base Concurrencia B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "base", quantity: 1, unitPriceCents: 100000 }],
    });
    trackCreated(created);
    const suffix = randomUUID().slice(0, 8);

    const outcomes = await Promise.allSettled([
      patchInvoice(created.invoice.id, {
        expectedVersion: 1,
        customerName: `Carrera Patch ${suffix}`,
        lines: [{ description: "ganadora A", quantity: 1, unitPriceCents: 100000 }],
      }),
      patchInvoice(created.invoice.id, {
        expectedVersion: 1,
        customerName: `carrera patch ${suffix}`,
        lines: [{ description: "ganadora B", quantity: 1, unitPriceCents: 200000 }],
      }),
    ]);
    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "VERSION_CONFLICT",
    });

    const winner = (
      fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof patchInvoice>>>
    ).value;
    customerIds.push(winner.customerId);
    expect(
      await prisma.customer.count({ where: { normalizedName: `carrera patch ${suffix}` } }),
    ).toBe(1);
    const after = await getInvoiceById(created.invoice.id);
    expect(after.version).toBe(2);
    expect(after.customerId).toBe(winner.customerId);
    expect(after.customerNameSnapshot).toBe(winner.customerNameSnapshot);
  });

  it("versión vencida: VERSION_CONFLICT y datos intactos", async () => {
    const created = await createDraft({
      rawText: "Pedido B2 versión vencida",
      customerName: "Cliente Versión B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "original", quantity: 1, unitPriceCents: 100000 }],
    });
    trackCreated(created);
    await patchInvoice(created.invoice.id, {
      expectedVersion: 1,
      lines: [{ description: "actualizada", quantity: 1, unitPriceCents: 200000 }],
    });

    await expect(
      patchInvoice(created.invoice.id, {
        expectedVersion: 1,
        lines: [{ description: "no debe aplicar", quantity: 1, unitPriceCents: 999999 }],
      }),
    ).rejects.toMatchObject({ code: "VERSION_CONFLICT" });

    const after = await getInvoiceById(created.invoice.id);
    expect(after.version).toBe(2);
    expect(after.lines[0]?.description).toBe("actualizada");
    expect(after.totalCents).toBe(236000);
  });

  it("guardas por estado y REJECTED editable conservando el número", async () => {
    const customer = await makeCustomer("Cliente Guardas B2");
    const scenarios = [
      { status: "CONFIRMED", number: 910010, code: "NOT_EDITABLE" },
      { status: "SUBMISSION_UNCERTAIN", number: 910011, code: "NOT_EDITABLE" },
      { status: "ACCEPTED", number: 910012, code: "IMMUTABLE" },
    ] as const;
    for (const scenario of scenarios) {
      const order = await makeOrder();
      const invoice = await makeInvoice(order.id, customer.id, customer.name, {
        number: scenario.number,
      });
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: {
          status: scenario.status,
          confirmationCode: scenario.status === "ACCEPTED" ? "SIM-TEST-B2" : null,
        },
      });
      await expect(
        patchInvoice(invoice.id, {
          expectedVersion: 1,
          lines: [{ description: "x", quantity: 1, unitPriceCents: 100 }],
        }),
      ).rejects.toMatchObject({ code: scenario.code });
    }

    const order = await makeOrder();
    const rejected = await makeInvoice(order.id, customer.id, customer.name, { number: 910013 });
    await prisma.invoice.update({ where: { id: rejected.id }, data: { status: "REJECTED" } });
    const patched = await patchInvoice(rejected.id, {
      expectedVersion: 1,
      lines: [{ description: "corregida", quantity: 1, unitPriceCents: 590000 }],
    });
    expect(patched.number).toBe(910013);
    expect(patched.version).toBe(2);
    expect(patched.totalCents).toBe(696200);
  });

  it("dos PATCH concurrentes con la misma versión: exactamente uno gana", async () => {
    const created = await createDraft({
      rawText: "Pedido B2 concurrencia patch",
      customerName: "Cliente Concurrencia B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "base", quantity: 1, unitPriceCents: 100000 }],
    });
    trackCreated(created);

    const outcomes = await Promise.allSettled([
      patchInvoice(created.invoice.id, {
        expectedVersion: 1,
        lines: [{ description: "ganadora A", quantity: 1, unitPriceCents: 100000 }],
      }),
      patchInvoice(created.invoice.id, {
        expectedVersion: 1,
        lines: [{ description: "ganadora B", quantity: 1, unitPriceCents: 200000 }],
      }),
    ]);
    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "VERSION_CONFLICT",
    });

    const winnerDescription = (
      fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof patchInvoice>>>
    ).value.lines[0]?.description;
    const after = await getInvoiceById(created.invoice.id);
    expect(after.version).toBe(2);
    expect(after.lines[0]?.description).toBe(winnerDescription);
  });

  it("atomicidad: un PATCH que falla no cambia cliente, líneas ni totales", async () => {
    const created = await createDraft({
      rawText: "Pedido B2 atomicidad",
      customerName: "Cliente Atomicidad B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "original", quantity: 1, unitPriceCents: 100000 }],
    });
    trackCreated(created);

    await expect(
      patchInvoice(created.invoice.id, {
        expectedVersion: 1,
        customerName: "Cliente Nuevo Atómico B2",
        lines: [{ description: "desborde", quantity: 1_000_000, unitPriceCents: 2_147_483_647 }],
      }),
    ).rejects.toThrow();

    const after = await getInvoiceById(created.invoice.id);
    expect(after.version).toBe(1);
    expect(after.customerId).toBe(created.invoice.customerId);
    expect(after.customerNameSnapshot).toBe("Cliente Atomicidad B2");
    expect(after.lines[0]?.description).toBe("original");
    expect(
      await prisma.customer.findUnique({
        where: { normalizedName: "cliente nuevo atomico b2" },
      }),
    ).toBeNull();
  });
});

describe("B2: idempotencia de órdenes", () => {
  it("misma clave y mismo contenido: replay sin duplicar", async () => {
    const key = `test-b2-${randomUUID()}`;
    const input = {
      rawText: "Pedido idempotente B2",
      idempotencyKey: key,
      customerName: "Cliente Idempotente B2",
      taxMode: "EXCLUDED" as const,
      lines: [{ description: "ítem", quantity: 1, unitPriceCents: 1000 }],
    };
    const first = await createDraft(input);
    trackCreated(first);
    const second = await createDraft(input);
    if (!second.replayed) {
      trackCreated(second);
    }

    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.invoice.id).toBe(first.invoice.id);
    expect(await prisma.order.count({ where: { idempotencyKey: key } })).toBe(1);
  });

  it("misma clave y contenido distinto: IDEMPOTENCY_KEY_REUSED", async () => {
    const key = `test-b2-${randomUUID()}`;
    const first = await createDraft({
      rawText: "Pedido idempotente conflicto B2",
      idempotencyKey: key,
      customerName: "Cliente Conflicto B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "ítem", quantity: 1, unitPriceCents: 1000 }],
    });
    trackCreated(first);

    await expect(
      createDraft({
        rawText: "Texto distinto con la misma clave",
        idempotencyKey: key,
        customerName: "Cliente Conflicto B2",
        taxMode: "EXCLUDED",
        lines: [{ description: "ítem", quantity: 1, unitPriceCents: 1000 }],
      }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await prisma.order.count({ where: { idempotencyKey: key } })).toBe(1);
  });

  it("sin clave: cada llamada crea una orden distinta", async () => {
    const a = await createDraft({
      rawText: "Pedido sin clave B2",
      customerName: "Cliente Sin Clave B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "ítem", quantity: 1, unitPriceCents: 1000 }],
    });
    trackCreated(a);
    const b = await createDraft({
      rawText: "Pedido sin clave B2",
      customerName: "Cliente Sin Clave B2",
      taxMode: "EXCLUDED",
      lines: [{ description: "ítem", quantity: 1, unitPriceCents: 1000 }],
    });
    trackCreated(b);
    expect(b.invoice.id).not.toBe(a.invoice.id);
    expect(b.invoice.orderId).not.toBe(a.invoice.orderId);
  });
});

describe("B2: CHECKs de base de datos (backstop)", () => {
  it("rechaza una factura con total inconsistente (total != subtotal + ITBIS)", async () => {
    const customer = await makeCustomer("Cliente Check B2");
    const order = await makeOrder();
    await expect(
      prisma.invoice.create({
        data: {
          orderId: order.id,
          customerId: customer.id,
          customerNameSnapshot: customer.name,
          subtotalCents: 100000,
          itbisCents: 18000,
          totalCents: 999999,
        },
      }),
    ).rejects.toThrow(/23514|check|restrict/i);
  });

  it("rechaza cantidades no positivas a nivel de BD", async () => {
    const customer = await makeCustomer("Cliente Check Cantidad B2");
    const order = await makeOrder();
    await expect(
      prisma.invoice.create({
        data: {
          orderId: order.id,
          customerId: customer.id,
          customerNameSnapshot: customer.name,
          subtotalCents: 0,
          itbisCents: 0,
          totalCents: 0,
          lines: {
            create: [
              { description: "inválida", quantity: 0, unitPriceCents: 100, lineTotalCents: 0 },
            ],
          },
        },
      }),
    ).rejects.toThrow(/23514|check|restrict/i);
  });
});
