import { describe, expect, it } from "vitest";

import type { SubmissionPayload } from "../invoices/invoice-payload.js";
import { deriveConfirmationCode, evaluateScenario } from "./simulator.js";

function payloadWith(
  lines: SubmissionPayload["lines"],
  customer = "Cliente Cualquiera",
): SubmissionPayload {
  return {
    number: 1,
    customerNameSnapshot: customer,
    taxMode: "EXCLUDED",
    taxRateBps: 1800,
    currency: "DOP",
    lines,
    subtotalCents: 100000,
    itbisCents: 18000,
    totalCents: 118000,
  };
}

const line = (description: string) => ({
  description,
  quantity: 1,
  unitPriceCents: 100000,
  discountBps: 0,
  lineTotalCents: 100000,
});

describe("simulador externo: evaluateScenario (reglas deterministas)", () => {
  it("contenido normal → ACCEPTED sin motivo", () => {
    const verdict = evaluateScenario(payloadWith([line("cajas de vasos")]));
    expect(verdict).toEqual({ outcome: "ACCEPTED", rejectionReason: null });
  });

  it("descripción genérica de servicio → REJECTED 'Falta describir el servicio' (caso 6)", () => {
    for (const description of [
      "horas de servicio",
      "horas",
      "servicio",
      "Servicios.",
      "mano de obra",
    ]) {
      const verdict = evaluateScenario(payloadWith([line(description)]));
      expect(verdict.outcome).toBe("REJECTED");
      expect(verdict.rejectionReason).toBe("Falta describir el servicio");
    }
  });

  it("descripción detallada de servicio → ACCEPTED (corrección del caso 6)", () => {
    const verdict = evaluateScenario(payloadWith([line("reparación de motor del vehículo")]));
    expect(verdict.outcome).toBe("ACCEPTED");
  });

  it("'horas de diseño' NO es genérica → ACCEPTED", () => {
    const verdict = evaluateScenario(payloadWith([line("horas de diseño")], "Estudio Creativo"));
    expect(verdict.outcome).toBe("ACCEPTED");
  });

  it("una sola línea genérica entre varias → REJECTED", () => {
    const verdict = evaluateScenario(payloadWith([line("cajas de papel"), line("servicio")]));
    expect(verdict.outcome).toBe("REJECTED");
  });
});

describe("simulador externo: deriveConfirmationCode", () => {
  it("ext_0003_op1 → SIM-0003-op1", () => {
    expect(deriveConfirmationCode("ext_0003_op1")).toBe("SIM-0003-op1");
    expect(deriveConfirmationCode("ext_0042_op12")).toBe("SIM-0042-op12");
  });

  it("formato inesperado → error explícito", () => {
    expect(() => deriveConfirmationCode("clave-rara")).toThrow();
  });
});
