import type { Customer } from "@prisma/client";

import { isPrismaUniqueViolation, prisma, type DbClient } from "../../lib/prisma.js";

/** Nombre visible: recorta extremos y colapsa espacios internos (conserva acentos/caso). */
export function toDisplayName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/**
 * Nombre normalizado (clave de identidad del cliente): minúsculas, espacios
 * colapsados y diacríticos eliminados (NFD), para que «Ferretería Luna»,
 * «FERRETERIA LUNA» y « ferreteria luna » sean el mismo cliente.
 */
export function normalizeCustomerName(name: string): string {
  return toDisplayName(name).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

/**
 * Busca un cliente por nombre normalizado o lo crea si no existe.
 * Ante una carrera concurrente (dos altas simultáneas del mismo nombre), el
 * `@unique` de `normalizedName` hace fallar a una con `P2002`; en ese caso se
 * relee la fila ganadora. Garantiza una sola fila por nombre normalizado y
 * devuelve siempre el nombre visible canónico de la fila persistida.
 */
export async function findOrCreateByNormalizedName(
  name: string,
  db: DbClient = prisma,
): Promise<Customer> {
  const normalizedName = normalizeCustomerName(name);
  try {
    return await db.customer.upsert({
      where: { normalizedName },
      create: { name: toDisplayName(name), normalizedName },
      update: {},
    });
  } catch (error) {
    if (!isPrismaUniqueViolation(error)) {
      throw error;
    }
    const existing = await db.customer.findUnique({ where: { normalizedName } });
    if (existing === null) {
      throw error;
    }
    return existing;
  }
}

export async function findCustomerById(
  id: string,
  db: DbClient = prisma,
): Promise<Customer | null> {
  return db.customer.findUnique({ where: { id } });
}
