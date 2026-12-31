import { z } from "zod";

/**
 * Validación de parámetros de ruta B6 (B6.2/B6.3). Los ids son cuid de
 * Prisma (≤64 caracteres); se rechaza cualquier valor vacío o excesivo
 * antes de llegar a los servicios.
 */
export const resourceIdParamSchema = z.string().min(1).max(64);
