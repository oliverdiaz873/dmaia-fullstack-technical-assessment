import { describe, expect, it } from "vitest";

import type { InvoiceStatus } from "../../lib/api/types";
import { INVOICE_STATUS_META } from "./StatusPill";

describe("INVOICE_STATUS_META (etiquetas B7.1)", () => {
  it("cubre los cinco estados de factura con etiqueta en español", () => {
    const expected: Record<InvoiceStatus, string> = {
      DRAFT: "Borrador",
      CONFIRMED: "Confirmada",
      SUBMISSION_UNCERTAIN: "Envío incierto",
      REJECTED: "Rechazada",
      ACCEPTED: "Aceptada",
    };
    for (const [status, label] of Object.entries(expected)) {
      expect(INVOICE_STATUS_META[status as InvoiceStatus].label).toBe(label);
      expect(INVOICE_STATUS_META[status as InvoiceStatus].className.length).toBeGreaterThan(0);
    }
    expect(Object.keys(INVOICE_STATUS_META)).toHaveLength(5);
  });
});
