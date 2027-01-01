import { describe, expect, it } from "vitest";

import type { InvoiceDetail } from "../../lib/api/types";
import {
  AMOUNT_OVERFLOW_MESSAGE,
  formErrorsFromIssues,
  formFromInvoice,
  hasInvoiceFormErrors,
  isInvoiceFormDirty,
  newLineForm,
  toPatchBody,
  validateInvoiceForm,
  type InvoiceFormState,
} from "./invoice-form";

const invoice = (patch: Partial<InvoiceDetail> = {}): InvoiceDetail => ({
  id: "inv-1",
  orderId: "ord-1",
  number: null,
  status: "DRAFT",
  customerNameSnapshot: "Muebles Sol",
  taxMode: "EXCLUDED",
  currency: "DOP",
  subtotalCents: 700000,
  itbisCents: 126000,
  totalCents: 826000,
  version: 3,
  confirmedAt: null,
  createdAt: "2027-01-01T10:00:00Z",
  confirmationCode: null,
  lastRejectionReason: null,
  duplicateAcknowledged: false,
  updatedAt: "2027-01-01T10:00:00Z",
  lines: [
    {
      id: "ln-1",
      description: "sillas",
      quantity: 2,
      unitPriceCents: 150000,
      discountBps: 0,
      lineTotalCents: 300000,
      sortOrder: 0,
    },
    {
      id: "ln-2",
      description: "mesa",
      quantity: 1,
      unitPriceCents: 400000,
      discountBps: 550,
      lineTotalCents: 378000,
      sortOrder: 1,
    },
  ],
  ...patch,
});

describe("formFromInvoice", () => {
  it("convierte el DTO del servidor a texto editable (centavos → precio, bps → %)", () => {
    const form = formFromInvoice(invoice());
    expect(form.customerName).toBe("Muebles Sol");
    expect(form.taxMode).toBe("EXCLUDED");
    expect(form.lines).toEqual([
      {
        key: "ln-1",
        description: "sillas",
        quantityText: "2",
        priceText: "1500.00",
        discountPercentText: "0",
      },
      {
        key: "ln-2",
        description: "mesa",
        quantityText: "1",
        priceText: "4000.00",
        discountPercentText: "5.5",
      },
    ]);
  });
});

describe("validateInvoiceForm (espejo del contrato de PATCH)", () => {
  const valid = (): InvoiceFormState => formFromInvoice(invoice());

  it("acepta el formulario tal como viene del servidor", () => {
    expect(hasInvoiceFormErrors(validateInvoiceForm(valid()))).toBe(false);
  });

  it("exige cliente de 1 a 200 caracteres", () => {
    const form = valid();
    form.customerName = "   ";
    expect(validateInvoiceForm(form).customer).toBeTruthy();
    form.customerName = "x".repeat(201);
    expect(validateInvoiceForm(form).customer).toBeTruthy();
  });

  it("exige al menos una línea", () => {
    const form = valid();
    form.lines = [];
    expect(validateInvoiceForm(form).lines).toBeTruthy();
  });

  it("valida descripción (1–200), cantidad entera ≥1 y precio parseable", () => {
    const form = valid();
    form.lines[0]!.description = "  ";
    form.lines[0]!.quantityText = "1.5";
    form.lines[0]!.priceText = "0500,00";
    const errors = validateInvoiceForm(form);
    expect(errors.lineErrors[0]?.description).toBeTruthy();
    expect(errors.lineErrors[0]?.quantity).toBeTruthy();
    expect(errors.lineErrors[0]?.price).toBeTruthy();

    form.lines[0]!.quantityText = "0";
    expect(validateInvoiceForm(form).lineErrors[0]?.quantity).toBeTruthy();
  });

  it("valida el descuento como porcentaje 0–100 con hasta 2 decimales", () => {
    const form = valid();
    form.lines[0]!.discountPercentText = "100.01";
    expect(validateInvoiceForm(form).lineErrors[0]?.discount).toBeTruthy();
    form.lines[0]!.discountPercentText = "5.255";
    expect(validateInvoiceForm(form).lineErrors[0]?.discount).toBeTruthy();
    form.lines[0]!.discountPercentText = "";
    expect(validateInvoiceForm(form).lineErrors[0]?.discount).toBeUndefined();
  });
});

describe("toPatchBody", () => {
  it("construye el cuerpo completo sin ids de línea ni totales, con sortOrder por índice", () => {
    const form = formFromInvoice(invoice());
    form.lines[0]!.quantityText = "3";
    form.lines[0]!.discountPercentText = "5.25";
    const body = toPatchBody(3, form);
    expect(body.expectedVersion).toBe(3);
    expect(body.customerName).toBe("Muebles Sol");
    expect(body.lines).toEqual([
      {
        description: "sillas",
        quantity: 3,
        unitPriceCents: 150000,
        discountBps: 525,
        sortOrder: 0,
      },
      { description: "mesa", quantity: 1, unitPriceCents: 400000, discountBps: 550, sortOrder: 1 },
    ]);
    for (const line of body.lines) {
      expect(line).not.toHaveProperty("id");
      expect(line).not.toHaveProperty("lineTotalCents");
    }
    expect(body).not.toHaveProperty("subtotalCents");
    expect(body).not.toHaveProperty("totalCents");
    expect(body).not.toHaveProperty("taxRateBps");
  });
});

describe("isInvoiceFormDirty (comparación semántica contra el último DTO)", () => {
  it("sin tocar nada no hay cambios", () => {
    expect(isInvoiceFormDirty(invoice(), formFromInvoice(invoice()))).toBe(false);
  });

  it("reformatear el precio sin cambiar el monto no cuenta como cambio", () => {
    const form = formFromInvoice(invoice());
    form.lines[0]!.priceText = "1,500";
    expect(isInvoiceFormDirty(invoice(), form)).toBe(false);
  });

  it("cambiar cantidad, precio, descuento, cliente o taxMode sí cuenta", () => {
    const base = formFromInvoice(invoice());
    const byQty = structuredClone(base);
    byQty.lines[0]!.quantityText = "3";
    expect(isInvoiceFormDirty(invoice(), byQty)).toBe(true);

    const byTax = structuredClone(base);
    byTax.taxMode = "INCLUDED";
    expect(isInvoiceFormDirty(invoice(), byTax)).toBe(true);

    const byPrice = structuredClone(base);
    byPrice.lines[1]!.priceText = "4000.01";
    expect(isInvoiceFormDirty(invoice(), byPrice)).toBe(true);
  });

  it("un campo inválido cuenta como cambio (para poder mostrar el error al guardar)", () => {
    const form = formFromInvoice(invoice());
    form.lines[0]!.quantityText = "";
    expect(isInvoiceFormDirty(invoice(), form)).toBe(true);
  });
});

describe("formErrorsFromIssues (422 del servidor → errores visibles)", () => {
  it("mapea campos conocidos a su error de campo", () => {
    const errors = formErrorsFromIssues(
      [
        { path: "customerName", code: "custom", message: "Cliente inválido" },
        { path: "lines.1.quantity", code: "too_small", message: "Cantidad inválida" },
      ],
      2,
    );
    expect(errors.customer).toBe("Cliente inválido");
    expect(errors.lineErrors[1]?.quantity).toBe("Cantidad inválida");
    expect(hasInvoiceFormErrors(errors)).toBe(true);
  });

  it("desbordamiento de cálculo (lineTotalCents) no se descarta: error visible en la línea", () => {
    const errors = formErrorsFromIssues(
      [
        {
          path: "lines.0.lineTotalCents",
          code: "too_big",
          message: "Number must be less than or equal to 2147483647",
        },
      ],
      2,
    );
    expect(errors.lineErrors[0]?.price).toBe(AMOUNT_OVERFLOW_MESSAGE);
    expect(hasInvoiceFormErrors(errors)).toBe(true);
  });

  it.each(["subtotalCents", "itbisCents", "totalCents"])(
    "desbordamiento en %s se muestra como error general comprensible",
    (path) => {
      const errors = formErrorsFromIssues([{ path, code: "too_big", message: "too big" }], 2);
      expect(errors.lines).toBe(AMOUNT_OVERFLOW_MESSAGE);
      expect(hasInvoiceFormErrors(errors)).toBe(true);
    },
  );

  it("una ruta desconocida nunca deja el formulario sin error visible", () => {
    const errors = formErrorsFromIssues(
      [{ path: "algoRaro", code: "custom", message: "Problema inesperado" }],
      2,
    );
    expect(errors.lines).toBe("Problema inesperado");
    expect(hasInvoiceFormErrors(errors)).toBe(true);
  });

  it("sin issues no inventa errores", () => {
    const errors = formErrorsFromIssues([], 2);
    expect(hasInvoiceFormErrors(errors)).toBe(false);
  });
});

describe("límite contractual de 100 líneas", () => {
  it("100 líneas son válidas y 101 no", () => {
    const line = {
      key: "k",
      description: "x",
      quantityText: "1",
      priceText: "1.00",
      discountPercentText: "0",
    };
    const at100: InvoiceFormState = {
      customerName: "Cliente",
      taxMode: "EXCLUDED",
      lines: Array.from({ length: 100 }, (_, i) => ({ ...line, key: `k-${i}` })),
    };
    expect(validateInvoiceForm(at100).lines).toBeUndefined();
    const at101: InvoiceFormState = {
      ...at100,
      lines: [...at100.lines, { ...line, key: "k-100" }],
    };
    expect(validateInvoiceForm(at101).lines).toMatch(/100/);
  });
});

describe("newLineForm", () => {
  it("crea una línea vacía válida en cantidad y descuento", () => {
    expect(newLineForm("new-1")).toEqual({
      key: "new-1",
      description: "",
      quantityText: "1",
      priceText: "0.00",
      discountPercentText: "0",
    });
  });
});
