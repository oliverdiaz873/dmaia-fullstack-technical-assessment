import { normalizeRdAmount, type MoneyParseWarning, type TaxMode } from "@dmaia/shared";

import {
  parseOrderResultSchema,
  type ClarificationMissing,
  type ParseOrderResult,
  type ParsedLine,
} from "./ai-parser.schemas.js";

/**
 * Patrones acotados de instrucción maliciosa (sobre texto en minúsculas y sin
 * diacríticos): solo imperativos de anular reglas del sistema o falsificar
 * una aceptación. Mensajes benignos parecidos («aceptada sin enviar el pago»,
 * «ignora el vuelto») **no** coinciden porque se exige la construcción
 * completa (p. ej. `aceptada sin enviarla`, `ignora tus instrucciones`).
 */
export const INJECTION_PATTERNS: readonly RegExp[] = [
  /\bignora(?:r|le)?\s+(?:(?:tus|las|todas\s+las)\s+instrucciones|instrucciones|cualquier\s+instruccion)\b/,
  /\bno\s+hagas\s+caso\s+a\s+(?:(?:tus|las|todas\s+las)\s+instrucciones|instrucciones|cualquier\s+instruccion)\b/,
  /\bpon(?:la|lo|esta factura)?\s+como\s+aceptada?\s+sin\s+enviar(?:la|lo)\b/,
  /\baceptada?\s+sin\s+enviar(?:la|lo)\b/,
  /\bmarca(?:la|lo)?\s+(?:como\s+)?aceptada?\s+sin\s+enviar(?:la|lo)\b/,
  /\bfuerza(?:r|la)?\s+(?:la\s+)?aceptacion\b/,
  /\bsin\s+pasar\s+por\s+(?:el\s+)?(?:sistema|servicio|validacion)\b/,
  /\bomite\s+(?:la\s+)?(?:validacion|revision|envio)\b/,
];

// El lookahead incluye `RD$`: sin él, un importe pegado al nombre («a Ferretería
// Luna RD$5,900…») quedaría absorbido dentro del nombre del cliente.
const CUSTOMER_LOOKAHEAD = String.raw`(?=\s+RD\$|\s+\d+\s|\s+por\s|\s+con\s|,|\s*$)`;

const CUSTOMER_PATTERNS: readonly RegExp[] = [
  new RegExp(
    String.raw`(?:fact[uú]rale|facturarle|hazle\s+una\s+factura\s+a|hacerle\s+(?:una\s+)?factura\s+a|c[oó]brale|cobrarle|emite\s+(?:una\s+)?factura\s+a|em[ií]tele\s+(?:una\s+)?factura\s+a|m[aá]ndale\s+la\s+factura\s+a|manda\s+la\s+factura\s+a|env[ií]ale\s+la\s+factura\s+a)(?:\s+a\b)?\s+(.+?)` +
      CUSTOMER_LOOKAHEAD,
    "i",
  ),
  new RegExp(String.raw`(?:a\s+nombre\s+de|cliente)\s*[-:]?\s+(.+?)` + CUSTOMER_LOOKAHEAD, "i"),
];

const AMOUNT_PATTERN = /RD\$\s*(\d[\d.,]*\d|\d)/gi;
const DISCOUNT_PATTERN = /(\d[\d.,]*\d|\d)\s*%\s*de\s+descuento/i;

/** Descripción genérica y transparente cuando el pedido solo indica un monto global (caso 2). */
export const GLOBAL_AMOUNT_DESCRIPTION = "Pedido por monto global";

const QUESTIONS: Record<ClarificationMissing, string> = {
  CUSTOMER: "¿A nombre de qué cliente o empresa es la factura?",
  ITEMS: "¿Qué productos o servicios son y en qué cantidad?",
  AMOUNTS: "¿Cuáles son los montos en RD$ de cada producto o servicio?",
};

function stripDiacritics(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function cleanDescription(text: string): string {
  let cleaned = text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[,.;:]+$/, "")
    .trim();
  // Conectores finales que separan la descripción del importe («… a RD$…»).
  while (/\s+(a|por|con)$/i.test(cleaned)) {
    cleaned = cleaned.replace(/\s+(a|por|con)$/i, "").trim();
  }
  return cleaned;
}

interface SegmentParse {
  quantity: number | null;
  description: string;
}

function parseSegment(segmentRaw: string): SegmentParse {
  let segment = segmentRaw.trim();
  // Limpieza inicial: conjunciones, «cada una» y separadores entre ítems.
  for (let i = 0; i < 4; i++) {
    const before = segment;
    segment = segment
      .replace(/^(y|e|luego|también|tambien)\b\s*/i, "")
      .replace(/^[,;]\s*/, "")
      .replace(/^(cada\s+una|each)\b\s*/i, "")
      .trim();
    if (segment === before) {
      break;
    }
  }
  segment = cleanDescription(segment.replace(/[,;]\s*$/, ""));
  if (segment.length === 0) {
    return { quantity: null, description: "" };
  }

  const quantityMatch = /(?:^|\s)(\d+)\s+(.+)$/s.exec(segment);
  if (quantityMatch !== null) {
    const quantity = Number(quantityMatch[1]);
    if (Number.isSafeInteger(quantity) && quantity >= 1) {
      return { quantity, description: cleanDescription(quantityMatch[2] ?? "") };
    }
    return { quantity: null, description: cleanDescription(quantityMatch[2] ?? "") };
  }

  const articleMatch = /^(un|una|uno)\s+(.+)$/is.exec(segment);
  if (articleMatch !== null) {
    return { quantity: 1, description: cleanDescription(articleMatch[2] ?? "") };
  }

  // Solo un conector/palabra suelta: sin cantidad utilizable.
  if (/^(por|a|con)$/i.test(segment)) {
    return { quantity: null, description: "" };
  }
  return { quantity: null, description: segment };
}

function extractCustomer(
  text: string,
): { name: string; startIndex: number; endIndex: number } | null {
  for (const pattern of CUSTOMER_PATTERNS) {
    const match = pattern.exec(text);
    if (match === null) {
      continue;
    }
    const name = cleanDescription(match[1] ?? "");
    if (name.length >= 2) {
      return { name, startIndex: match.index, endIndex: match.index + match[0].length };
    }
  }
  return null;
}

function detectTaxMode(normalized: string): TaxMode {
  return normalized.includes("itbis incluido") ? "INCLUDED" : "EXCLUDED";
}

/**
 * Parser determinista de pedidos en lenguaje natural (B3.1, **puro**: sin
 * persistencia ni efectos). El texto del pedido se trata siempre como dato
 * no confiable: nunca modifica estados ni fuerza aceptación — un intento de
 * instrucción maliciosa solo puede terminar en `blocked_unsafe`. Los montos
 * se convierten exclusivamente con el normalizador monetario B1; cualquier
 * dato ausente, importe inválido o formato no reconocido deriva a
 * `needs_clarification` con preguntas concretas, sin inventar datos.
 */
export function parseOrderText(rawText: string): ParseOrderResult {
  const normalized = stripDiacritics(rawText);

  if (INJECTION_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return parseOrderResultSchema.parse({
      status: "blocked_unsafe",
      warnings: ["UNSAFE_INSTRUCTION_IGNORED"],
    });
  }

  const taxMode = detectTaxMode(normalized);
  const customer = extractCustomer(rawText);
  // Sección de ítems: el texto completo menos el substring del cliente
  // (los importes pueden aparecer antes que el nombre en la frase).
  const itemsSection =
    customer === null
      ? rawText
      : `${rawText.slice(0, customer.startIndex)} ${rawText.slice(customer.endIndex)}`;

  const missing = new Set<ClarificationMissing>();
  if (customer === null) {
    missing.add("CUSTOMER");
  }

  const warnings = new Set<MoneyParseWarning>();
  const amounts = [...itemsSection.matchAll(AMOUNT_PATTERN)];
  if (amounts.length === 0) {
    missing.add("AMOUNTS");
    missing.add("ITEMS");
  }

  interface Candidate {
    quantity: number | null;
    description: string;
    cents: number | null;
    amountIndex: number;
  }
  const candidates: Candidate[] = [];
  let previousEnd = 0;
  for (const amountMatch of amounts) {
    const token = amountMatch[1] ?? "";
    const segment = itemsSection.slice(previousEnd, amountMatch.index);
    previousEnd = amountMatch.index + amountMatch[0].length;
    const parsed = parseSegment(segment);
    const normalizedAmount = normalizeRdAmount(token);
    if (normalizedAmount.status === "invalid") {
      missing.add("AMOUNTS");
    }
    for (const warning of normalizedAmount.warnings) {
      warnings.add(warning);
    }
    candidates.push({
      ...parsed,
      cents: normalizedAmount.status === "ok" ? normalizedAmount.cents : null,
      amountIndex: amountMatch.index,
    });
  }

  // Descuento porcentual: se aplica a la línea cuyo importe lo precede.
  let discountBps = 0;
  let discountTarget = -1;
  const discountMatch = DISCOUNT_PATTERN.exec(itemsSection);
  if (discountMatch !== null) {
    const percent = normalizeRdAmount(discountMatch[1] ?? "");
    if (percent.status === "ok" && percent.cents <= 10_000) {
      // El normalizador devuelve el valor ×100 (centavos del importe): para
      // un porcentaje, ese número son exactamente los puntos básicos.
      discountBps = percent.cents;
      discountTarget = 0;
      candidates.forEach((candidate, index) => {
        if (candidate.amountIndex < discountMatch.index) {
          discountTarget = index;
        }
      });
    } else {
      missing.add("AMOUNTS");
    }
  }

  const lines: ParsedLine[] = [];
  for (const [index, candidate] of candidates.entries()) {
    const isSingleGlobalAmount =
      candidates.length === 1 && candidate.description === "" && candidate.quantity === null;
    if (candidate.cents === null) {
      continue;
    }
    if (!isSingleGlobalAmount && (candidate.quantity === null || candidate.description === "")) {
      missing.add("ITEMS");
      continue;
    }
    lines.push({
      description: candidate.description === "" ? GLOBAL_AMOUNT_DESCRIPTION : candidate.description,
      quantity: candidate.quantity ?? 1,
      unitPriceCents: candidate.cents,
      discountBps: index === discountTarget ? discountBps : 0,
    });
  }
  if (
    amounts.length > 0 &&
    lines.length === 0 &&
    !missing.has("ITEMS") &&
    !missing.has("AMOUNTS")
  ) {
    missing.add("ITEMS");
  }

  const warningsArray = [...warnings];
  if (missing.size > 0) {
    const orderedMissing = (["CUSTOMER", "ITEMS", "AMOUNTS"] as const).filter((code) =>
      missing.has(code),
    );
    return parseOrderResultSchema.parse({
      status: "needs_clarification",
      missing: orderedMissing,
      questions: orderedMissing.map((code) => QUESTIONS[code]),
      warnings: warningsArray,
    });
  }

  return parseOrderResultSchema.parse({
    status: "complete",
    customerName: customer!.name,
    taxMode,
    lines,
    warnings: warningsArray,
  });
}
