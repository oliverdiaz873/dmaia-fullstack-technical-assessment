import { taxModeSchema } from "@dmaia/shared";
import { z } from "zod";

export const parseWarningSchema = z.enum(["AMBIGUOUS_AMOUNT", "UNSAFE_INSTRUCTION_IGNORED"]);

export type ParseWarning = z.infer<typeof parseWarningSchema>;

export const clarificationMissingSchema = z.enum(["CUSTOMER", "ITEMS", "AMOUNTS"]);

export type ClarificationMissing = z.infer<typeof clarificationMissingSchema>;

export const parsedLineSchema = z.object({
  description: z.string().min(1),
  quantity: z.number().int().min(1),
  unitPriceCents: z.number().int().min(0),
  discountBps: z.number().int().min(0).max(10_000),
});

export type ParsedLine = z.infer<typeof parsedLineSchema>;

/**
 * Resultado del parser determinista (B3.1, puro: sin persistencia).
 * - `complete`: borrador listo para que B3.2 lo persista vía B2.
 * - `needs_clarification`: faltan datos o hay importes inválidos; nunca se inventa.
 * - `blocked_unsafe`: el texto intenta modificar las reglas del sistema; se
 *   ignora como instrucción y no produce ningún efecto.
 */
export const parseOrderResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("complete"),
    customerName: z.string().min(1),
    taxMode: taxModeSchema,
    lines: z.array(parsedLineSchema).min(1),
    warnings: z.array(parseWarningSchema),
  }),
  z.object({
    status: z.literal("needs_clarification"),
    missing: z.array(clarificationMissingSchema).min(1),
    questions: z.array(z.string().min(1)).min(1),
    warnings: z.array(parseWarningSchema),
  }),
  z.object({
    status: z.literal("blocked_unsafe"),
    warnings: z.array(z.literal("UNSAFE_INSTRUCTION_IGNORED")),
  }),
]);

export type ParseOrderResult = z.infer<typeof parseOrderResultSchema>;
export type CompleteParseResult = Extract<ParseOrderResult, { status: "complete" }>;
export type ClarificationParseResult = Extract<ParseOrderResult, { status: "needs_clarification" }>;
export type BlockedParseResult = Extract<ParseOrderResult, { status: "blocked_unsafe" }>;
