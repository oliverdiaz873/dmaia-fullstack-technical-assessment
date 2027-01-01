import { MAX_CENTS } from "./schemas.js";

export type MoneyParseWarning = "AMBIGUOUS_AMOUNT";

export type MoneyParseInvalidReason = "EMPTY" | "NEGATIVE" | "INVALID_FORMAT" | "OVERFLOW";

export type NormalizeRdAmountResult =
  | { status: "ok"; cents: number; warnings: MoneyParseWarning[] }
  | { status: "invalid"; reason: MoneyParseInvalidReason; warnings: [] };

const MAX_CENTS_BIGINT = BigInt(MAX_CENTS);

function invalid(reason: MoneyParseInvalidReason): NormalizeRdAmountResult {
  return { status: "invalid", reason, warnings: [] };
}

function hasLeadingZero(digits: string): boolean {
  return digits.length > 1 && digits.startsWith("0");
}

/** Valida grupos de miles: primero de 1–3 dígitos, el resto de exactamente 3. */
function isValidThousandsGroups(groups: string[]): boolean {
  if (groups.length === 0) {
    return false;
  }
  const [first, ...rest] = groups;
  if (first === undefined || first.length < 1 || first.length > 3 || !/^\d+$/.test(first)) {
    return false;
  }
  return rest.every((group) => group.length === 3 && /^\d+$/.test(group));
}

/**
 * Normaliza un importe RD$ escrito en texto a centavos enteros, por
 * manipulación de strings (sin `parseFloat` ni aritmética decimal binaria).
 *
 * Reglas (diseño §8): ambos separadores ⇒ el último es el decimal; un solo
 * separador con 1–2 dígitos finales ⇒ decimal; un solo separador con 3
 * dígitos finales y parte entera de 1–3 dígitos ⇒ miles (convención RD$/en-US);
 * la advertencia `AMBIGUOUS_AMOUNT` aplica solo si el separador es el punto
 * (RD$1.500), porque el punto también marca decimales — la coma (RD$1,500) es
 * el separador de miles convencional y no avisa; grupos mal formados, ceros a la
 * izquierda, negativos, vacíos o desbordados ⇒ inválido (nunca se adivina en
 * silencio). Acepta un prefijo opcional `RD$`.
 */
export function normalizeRdAmount(raw: string): NormalizeRdAmountResult {
  let text = raw.trim();

  const prefixMatch = /^RD\$\s*/i.exec(text);
  if (prefixMatch !== null) {
    text = text.slice(prefixMatch[0].length);
  }

  if (text.length === 0) {
    return invalid("EMPTY");
  }
  if (text.startsWith("-")) {
    return invalid("NEGATIVE");
  }
  if (!/^[\d.,]+$/.test(text) || !/^\d/.test(text) || !/\d$/.test(text)) {
    return invalid("INVALID_FORMAT");
  }

  const warnings: MoneyParseWarning[] = [];
  let integerDigits: string;
  let decimalDigits = "";

  const hasDot = text.includes(".");
  const hasComma = text.includes(",");

  if (hasDot && hasComma) {
    const lastDot = text.lastIndexOf(".");
    const lastComma = text.lastIndexOf(",");
    const decimalIndex = Math.max(lastDot, lastComma);
    const thousandsSeparator = text[decimalIndex] === "." ? "," : ".";
    const integerPart = text.slice(0, decimalIndex);
    const fractionPart = text.slice(decimalIndex + 1);
    if (fractionPart.length < 1 || fractionPart.length > 2) {
      return invalid("INVALID_FORMAT");
    }
    const groups = integerPart.split(thousandsSeparator);
    if (!isValidThousandsGroups(groups)) {
      return invalid("INVALID_FORMAT");
    }
    integerDigits = groups.join("");
    decimalDigits = fractionPart;
  } else if (hasDot || hasComma) {
    const separator = hasDot ? "." : ",";
    const parts = text.split(separator);
    if (parts.length > 2) {
      // Separador repetido: solo válido como miles (sin decimales).
      if (!isValidThousandsGroups(parts)) {
        return invalid("INVALID_FORMAT");
      }
      integerDigits = parts.join("");
    } else {
      const [integerPart, fractionPart] = parts as [string, string];
      if (fractionPart.length === 1 || fractionPart.length === 2) {
        integerDigits = integerPart;
        decimalDigits = fractionPart;
      } else if (fractionPart.length === 3 && integerPart.length >= 1 && integerPart.length <= 3) {
        // Un separador + 3 dígitos: una fracción monetaria válida tiene
        // <= 2 decimales, así que se interpreta como miles. Solo el punto es
        // ambiguo (también marca decimales: RD$1.500); la coma (RD$1,500) es
        // la convención de miles RD$/en-US y no genera advertencia (B7.2).
        integerDigits = integerPart + fractionPart;
        if (separator === ".") {
          warnings.push("AMBIGUOUS_AMOUNT");
        }
      } else {
        return invalid("INVALID_FORMAT");
      }
    }
  } else {
    integerDigits = text;
  }

  if (integerDigits.length === 0 || hasLeadingZero(integerDigits)) {
    return invalid("INVALID_FORMAT");
  }

  const paddedDecimal = decimalDigits === "" ? "00" : decimalDigits.padEnd(2, "0");
  const cents = BigInt(integerDigits) * 100n + BigInt(paddedDecimal);
  if (cents > MAX_CENTS_BIGINT) {
    return invalid("OVERFLOW");
  }
  return { status: "ok", cents: Number(cents), warnings };
}
