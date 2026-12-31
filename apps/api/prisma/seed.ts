import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Seed inicial de persistencia (Etapa 3).
 *
 * Garantiza la fila única del contador de numeración (id = 1) sin pisar un
 * contador existente: el `update` es vacío a propósito, así que re-ejecutar
 * el seed nunca reinicia la secuencia ni sobrescribe datos.
 */
async function main(): Promise<void> {
  const counter = await prisma.invoiceCounter.upsert({
    where: { id: 1 },
    create: { id: 1, nextNumber: 1 },
    update: {},
  });

  console.log(`InvoiceCounter listo (id=${counter.id}, nextNumber=${counter.nextNumber})`);
}

main()
  .catch((error: unknown) => {
    console.error("Error ejecutando el seed de InvoiceCounter:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
