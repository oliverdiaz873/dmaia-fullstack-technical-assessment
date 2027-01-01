import { describe, expect, it } from "vitest";

import type { InvoiceDetail } from "../../lib/api/types";
import {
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
