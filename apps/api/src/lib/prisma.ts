import { Prisma, PrismaClient } from "@prisma/client";

/**
 * Singleton de PrismaClient para todo el proceso.
 * En desarrollo se cuelga de `globalThis` para no abrir conexiones nuevas
 * en cada recarga en caliente (tsx watch); en producción basta una instancia.
 */
const globalForPrisma = globalThis as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

/** Cliente usable dentro o fuera de una transacción interactiva. */
export type DbClient = PrismaClient | Prisma.TransactionClient;

/** True si el error es una violación de restricción única de Prisma (P2002). */
export function isPrismaUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}
