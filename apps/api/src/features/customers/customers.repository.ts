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
 * True solo si el error es la violación de unicidad **del cliente**
 * (`normalizedName`): identifica el conflicto por el target/modelo de Prisma
 * (o por el nombre del índice único), sin tratar cualquier `P2002` como
 * reintentable.
 */
export function isCustomerUniqueViolation(error: unknown): boolean {
  if (!isPrismaUniqueViolation(error)) {
    return false;
  }
  const meta = (error as { meta?: { modelName?: unknown; target?: unknown } }).meta;
  if (meta?.modelName === "Customer") {
    return true;
  }
  const target = Array.isArray(meta?.target) ? meta.target.join(",") : String(meta?.target ?? "");
  if (target.includes("normalizedName")) {
    return true;
  }
  return error instanceof Error && error.message.includes("customers_normalizedName_key");
}

/**
 * Busca un cliente por nombre normalizado o lo crea si no existe.
 * El `upsert` es atómico en PostgreSQL (inserción con espera ante una fila
 * concurrente sin confirmar), así que la carrera normal se resuelve sin
 * error; si aun así emergiera un `P2002` (p. ej. una estrategia de upsert no
 * atómica), fuera de una transacción abortada se relee la fila ganadora, y
 * dentro de una tx se relanza el error **original** para que el servicio
 * reintente la transacción completa. Garantiza una sola fila por nombre
 * normalizado y devuelve siempre el nombre visible canónico persistido.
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
    try {
      const existing = await db.customer.findUnique({ where: { normalizedName } });
      if (existing !== null) {
        return existing;
      }
    } catch {
      // Tx abortada: releer dentro de ella fallaría; se relanza el error
      // original de unicidad para que el servicio reintente la tx completa.
    }
    throw error;
  }
}

export async function findCustomerById(
  id: string,
  db: DbClient = prisma,
): Promise<Customer | null> {
  return db.customer.findUnique({ where: { id } });
}
