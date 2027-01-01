import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Integración frontend del detalle/edición de factura con la red mockeada
 * en el borde (page.route). El flujo contra el backend real está en
 * invoice-detail-real.spec.ts (gated por DMAIA_REAL_API=1).
 */

const CASO_1 =
  "Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una y 1 mesa a RD$4,000, más ITBIS.";

type AnyObj = Record<string, unknown>;

function baseInvoice(patch: AnyObj): AnyObj {
  return {
    id: "inv-draft",
    orderId: "ord-1",
    number: null,
    status: "DRAFT",
    customerNameSnapshot: "Muebles Sol",
    taxMode: "EXCLUDED",
    currency: "DOP",
    subtotalCents: 700000,
    itbisCents: 126000,
    totalCents: 826000,
    version: 1,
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
        discountBps: 0,
        lineTotalCents: 400000,
        sortOrder: 1,
      },
    ],
    ...patch,
  };
}

const DRAFT = baseInvoice({});
const REJECTED = baseInvoice({
  id: "inv-rejected",
  orderId: "ord-6",
  number: 4,
  status: "REJECTED",
  customerNameSnapshot: "Taller Mota",
  subtotalCents: 360000,
  itbisCents: 64800,
  totalCents: 424800,
  version: 4,
  confirmedAt: "2027-01-01T10:05:00Z",
  lastRejectionReason: "Falta describir el servicio",
  lines: [
    {
      id: "ln-6",
      description: "horas de servicio",
      quantity: 3,
      unitPriceCents: 120000,
      discountBps: 0,
      lineTotalCents: 360000,
      sortOrder: 0,
    },
  ],
});
const CONFIRMED = baseInvoice({
  id: "inv-confirmed",
  orderId: "ord-9",
  number: 6,
  status: "CONFIRMED",
  customerNameSnapshot: "Almacén Vega",
  subtotalCents: 1800000,
  itbisCents: 324000,
  totalCents: 2124000,
  version: 2,
  confirmedAt: "2027-01-01T10:05:00Z",
  lines: [
    {
      id: "ln-9",
      description: "puerta de roble",
      quantity: 1,
      unitPriceCents: 1800000,
      discountBps: 0,
      lineTotalCents: 1800000,
      sortOrder: 0,
    },
  ],
});
const ACCEPTED = baseInvoice({
  id: "inv-accepted",
  number: 1,
  status: "ACCEPTED",
  version: 4,
  confirmedAt: "2027-01-01T10:05:00Z",
  confirmationCode: "SIM-0001-op1",
});

const REJECTED_ATTEMPT = {
  id: "att-1",
  externalIdempotencyKey: "ext_0004_op1",
  attemptNumber: 1,
  status: "REJECTED",
  payloadHash: "hash",
  confirmationCode: null,
  rejectionReason: "Falta describir el servicio",
  responseDetail: "Rechazada por el servicio externo simulado.",
  replayedByExternalService: false,
  sentAt: "2027-01-01T10:06:00Z",
  respondedAt: "2027-01-01T10:06:01Z",
  createdAt: "2027-01-01T10:06:00Z",
};

const fulfillJson = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

interface MockOpts {
  attempts?: unknown[];
  getSequence?: AnyObj[];
  onPatch?: (body: AnyObj) => { status: number; body: unknown };
  updatedInvoice?: AnyObj;
  patchDelayMs?: number;
}

async function mockInvoice(page: Page, invoice: AnyObj, opts: MockOpts = {}) {
  const patchBodies: AnyObj[] = [];
  let getCount = 0;
  await page.route(`**/api/v1/invoices/${invoice.id}`, async (route) => {
    const req = route.request();
    if (req.method() === "PATCH") {
      const body = req.postDataJSON() as AnyObj;
      patchBodies.push(body);
      if (opts.patchDelayMs) await new Promise((resolve) => setTimeout(resolve, opts.patchDelayMs));
      if (opts.onPatch) {
        const res = opts.onPatch(body);
        return fulfillJson(route, res.body, res.status);
      }
      return fulfillJson(route, { invoice: opts.updatedInvoice ?? invoice });
    }
    const current = opts.getSequence
      ? (opts.getSequence[Math.min(getCount, opts.getSequence.length - 1)] ?? invoice)
      : invoice;
    getCount++;
    return fulfillJson(route, {
      invoice: current,
      possibleDuplicateOf: [],
      attempts: opts.attempts ?? [],
    });
  });
  await page.route(`**/api/v1/orders/${invoice.orderId}`, async (route) => {
    return fulfillJson(route, {
      order: {
        id: invoice.orderId,
        status: "DRAFT_CREATED",
        warnings: [],
        clarificationNote: null,
        createdAt: "2027-01-01T10:00:00Z",
        rawText: CASO_1,
        invoiceId: invoice.id,
      },
      invoice: {
        id: invoice.id,
        status: invoice.status,
        number: invoice.number,
        customerNameSnapshot: invoice.customerNameSnapshot,
        taxMode: invoice.taxMode,
        subtotalCents: invoice.subtotalCents,
        itbisCents: invoice.itbisCents,
        totalCents: invoice.totalCents,
        version: invoice.version,
      },
    });
  });
  return { patchBodies };
}

async function gotoDetail(page: Page, id: string) {
  await page.goto(`/invoices/${id}`);
  await expect(page.getByTestId("f-customer")).toBeVisible();
}

test("carga un borrador: datos del servidor, pedido original y Guardar deshabilitado sin cambios", async ({
  page,
}) => {
  await mockInvoice(page, DRAFT);
  await gotoDetail(page, "inv-draft");

  await expect(page.getByRole("heading", { name: /Borrador sin número/ })).toBeVisible();
  await expect(page.getByTestId("f-customer")).toHaveValue("Muebles Sol");
  await expect(page.getByTestId("line-quantity-0")).toHaveValue("2");
  await expect(page.getByText("RD$8,260.00").first()).toBeVisible();
  await expect(page.getByText(/Factúrale a Muebles Sol 2 sillas/)).toBeVisible();
  await expect(page.getByTestId("btn-save")).toBeDisabled();
});

test("editar y guardar: PATCH con versión vigente y totales que manda el servidor", async ({
  page,
}) => {
  const updated = baseInvoice({
    version: 2,
    subtotalCents: 850000,
    itbisCents: 153000,
    totalCents: 1003000,
    lines: [
      {
        id: "ln-1",
        description: "sillas",
        quantity: 3,
        unitPriceCents: 150000,
        discountBps: 0,
        lineTotalCents: 450000,
        sortOrder: 0,
      },
      {
        id: "ln-2",
        description: "mesa",
        quantity: 1,
        unitPriceCents: 400000,
        discountBps: 0,
        lineTotalCents: 400000,
        sortOrder: 1,
      },
    ],
  });
  const { patchBodies } = await mockInvoice(page, DRAFT, { updatedInvoice: updated });
  await gotoDetail(page, "inv-draft");

  await page.getByTestId("line-quantity-0").fill("3");
  await expect(page.getByTestId("sum-total")).toHaveText("RD$10,030.00"); // vista previa
  await page.getByTestId("btn-save").click();

  await expect(page.getByText(/Borrador guardado/)).toBeVisible();
  await expect(page.getByTestId("editor-version")).toHaveText("v2");
  await expect(page.getByTestId("btn-save")).toBeDisabled();

  expect(patchBodies).toHaveLength(1);
  const body = patchBodies[0]!;
  expect(body.expectedVersion).toBe(1);
  expect(body.lines).toEqual([
    { description: "sillas", quantity: 3, unitPriceCents: 150000, discountBps: 0, sortOrder: 0 },
    { description: "mesa", quantity: 1, unitPriceCents: 400000, discountBps: 0, sortOrder: 1 },
  ]);
  expect(body).not.toHaveProperty("totalCents");
});

test("borrador con cambios sin guardar: no se puede confirmar hasta guardar", async ({ page }) => {
  const updated = baseInvoice({ version: 2 });
  await mockInvoice(page, DRAFT, { updatedInvoice: updated });
  await gotoDetail(page, "inv-draft");

  const openConfirm = page.getByTestId("btn-open-confirm");
  await expect(openConfirm).toBeEnabled();

  // Dirty: el botón se deshabilita y se explica que hay que guardar primero.
  await page.getByTestId("line-quantity-0").fill("3");
  await expect(openConfirm).toBeDisabled();
  await expect(page.getByText(/guarda primero para confirmar/i)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Tras guardar, la confirmación vuelve a estar disponible.
  await page.getByTestId("btn-save").click();
  await expect(page.getByText(/Borrador guardado/)).toBeVisible();
  await expect(openConfirm).toBeEnabled();
  await expect(page.getByText(/guarda primero para confirmar/i)).toHaveCount(0);
});

test("validación en cliente: descripción vacía no envía PATCH", async ({ page }) => {
  const { patchBodies } = await mockInvoice(page, DRAFT);
  await gotoDetail(page, "inv-draft");

  await page.getByTestId("line-description-0").fill("");
  await page.getByTestId("btn-save").click();

  await expect(page.getByTestId("line-description-0")).toHaveAttribute("aria-invalid", "true");
  expect(patchBodies).toHaveLength(0);
});

test("REJECTED: editable, con motivo e intento visible, conservando el número", async ({
  page,
}) => {
  await mockInvoice(page, REJECTED, { attempts: [REJECTED_ATTEMPT] });
  await gotoDetail(page, "inv-rejected");

  await expect(page.getByRole("heading", { name: /Factura 0004/ })).toBeVisible();
  await expect(page.getByText(/Falta describir el servicio/).first()).toBeVisible();
  await expect(page.getByTestId("f-customer")).not.toBeDisabled();
  await expect(page.getByTestId("line-description-0")).toHaveValue("horas de servicio");
  await expect(page.getByText("ext_0004_op1")).toBeVisible();
});

test("CONFIRMED: sellada, campos deshabilitados y sin botón Guardar", async ({ page }) => {
  await mockInvoice(page, CONFIRMED);
  await gotoDetail(page, "inv-confirmed");

  await expect(page.getByRole("heading", { name: /Factura 0006/ })).toBeVisible();
  await expect(page.getByTestId("f-customer")).toBeDisabled();
  await expect(page.getByTestId("line-quantity-0")).toBeDisabled();
  await expect(page.getByTestId("btn-save")).toHaveCount(0);
});

test("ACCEPTED: inmutable con código de confirmación visible", async ({ page }) => {
  await mockInvoice(page, ACCEPTED);
  await gotoDetail(page, "inv-accepted");

  await expect(page.getByText("SIM-0001-op1").first()).toBeVisible();
  await expect(page.getByTestId("f-customer")).toBeDisabled();
  await expect(page.getByTestId("btn-save")).toHaveCount(0);
});

test("VERSION_CONFLICT: ofrece recargar y la recarga adopta la versión del servidor", async ({
  page,
}) => {
  const serverV2 = baseInvoice({ version: 2, customerNameSnapshot: "Muebles Sol RD" });
  const { patchBodies } = await mockInvoice(page, DRAFT, {
    getSequence: [DRAFT, serverV2],
    onPatch: () => ({
      status: 409,
      body: {
        error: {
          code: "VERSION_CONFLICT",
          message: "La versión esperada no coincide con la versión actual.",
        },
      },
    }),
  });
  await gotoDetail(page, "inv-draft");

  await page.getByTestId("line-quantity-0").fill("3");
  await page.getByTestId("btn-save").click();
  await expect(page.getByText(/La factura cambió/)).toBeVisible();
  expect(patchBodies).toHaveLength(1);

  await page.getByTestId("btn-reload-invoice").click();
  await expect(page.getByTestId("f-customer")).toHaveValue("Muebles Sol RD");
  await expect(page.getByTestId("editor-version")).toHaveText("v2");
});

test("PATCH en curso: toda la edición queda deshabilitada hasta que responde", async ({ page }) => {
  const updated = baseInvoice({ version: 2 });
  await mockInvoice(page, DRAFT, { patchDelayMs: 1200, updatedInvoice: updated });
  await gotoDetail(page, "inv-draft");

  await page.getByTestId("line-quantity-0").fill("3");
  await page.getByTestId("btn-save").click();

  await expect(page.getByTestId("f-customer")).toBeDisabled();
  await expect(page.getByTestId("tax-excluded")).toBeDisabled();
  await expect(page.getByTestId("tax-included")).toBeDisabled();
  await expect(page.getByTestId("line-description-0")).toBeDisabled();
  await expect(page.getByTestId("line-quantity-0")).toBeDisabled();
  await expect(page.getByTestId("line-price-0")).toBeDisabled();
  await expect(page.getByTestId("btn-add-line")).toBeDisabled();
  await expect(page.getByTestId("btn-delete-line-0")).toBeDisabled();
  await expect(page.getByTestId("btn-save")).toBeDisabled();

  await expect(page.getByText(/Borrador guardado/)).toBeVisible();
  await expect(page.getByTestId("f-customer")).not.toBeDisabled();
  await expect(page.getByTestId("line-quantity-0")).not.toBeDisabled();
});

test("cambio de factura durante una carga: no aparece la anterior ni se guarda el recurso equivocado", async ({
  page,
}) => {
  const patchUrls: string[] = [];
  const invoiceA = baseInvoice({
    id: "inv-a",
    orderId: "ord-a",
    customerNameSnapshot: "Cliente A",
  });
  const invoiceB = baseInvoice({
    id: "inv-b",
    orderId: "ord-b",
    customerNameSnapshot: "Cliente B",
  });
  const orderFor = (invoice: AnyObj, rawText: string) => ({
    order: {
      id: invoice.orderId,
      status: "DRAFT_CREATED",
      warnings: [],
      clarificationNote: null,
      createdAt: "2027-01-01T10:00:00Z",
      rawText,
      invoiceId: invoice.id,
    },
    invoice: {
      id: invoice.id,
      status: invoice.status,
      number: invoice.number,
      customerNameSnapshot: invoice.customerNameSnapshot,
      taxMode: invoice.taxMode,
      subtotalCents: invoice.subtotalCents,
      itbisCents: invoice.itbisCents,
      totalCents: invoice.totalCents,
      version: invoice.version,
    },
  });
  await page.route("**/api/v1/invoices/inv-a", async (route) => {
    if (route.request().method() === "PATCH") {
      patchUrls.push(route.request().url());
      return fulfillJson(route, { invoice: { ...invoiceA, version: 2 } });
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return fulfillJson(route, { invoice: invoiceA, possibleDuplicateOf: [], attempts: [] });
  });
  await page.route("**/api/v1/invoices/inv-b", async (route) => {
    if (route.request().method() === "PATCH") {
      patchUrls.push(route.request().url());
      return fulfillJson(route, { invoice: { ...invoiceB, version: 2 } });
    }
    return fulfillJson(route, { invoice: invoiceB, possibleDuplicateOf: [], attempts: [] });
  });
  await page.route("**/api/v1/orders/ord-a", async (route) =>
    fulfillJson(route, orderFor(invoiceA, "Pedido original A")),
  );
  await page.route("**/api/v1/orders/ord-b", async (route) =>
    fulfillJson(route, orderFor(invoiceB, "Pedido original B")),
  );

  const navigateSpa = (path: string) =>
    page.evaluate((target: string) => {
      type WinLike = {
        history: { pushState: (state: unknown, title: string, url: string) => void };
        dispatchEvent: (event: unknown) => boolean;
        PopStateEvent: new (type: string) => unknown;
      };
      const w = (globalThis as unknown as { window: WinLike }).window;
      w.history.pushState({}, "", target);
      w.dispatchEvent(new w.PopStateEvent("popstate"));
    }, path);

  await page.goto("/invoices/inv-b");
  await expect(page.getByTestId("f-customer")).toHaveValue("Cliente B");

  // Navegar a A (lenta) aísla el estado: nada de B visible ni editable.
  await navigateSpa("/invoices/inv-a");
  await expect(page.getByTestId("f-customer")).toHaveCount(0);
  await expect(page.getByText("Pedido original B")).toHaveCount(0);

  // Volver a B antes de que A responda: la respuesta tardía de A no debe imponerse.
  await navigateSpa("/invoices/inv-b");
  await expect(page.getByTestId("f-customer")).toHaveValue("Cliente B");
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("f-customer")).toHaveValue("Cliente B");
  expect(page.url()).toContain("/invoices/inv-b");

  // Guardar desde la URL vigente modifica B, nunca A.
  await page.getByTestId("line-quantity-0").fill("5");
  await page.getByTestId("btn-save").click();
  await expect(page.getByText(/Borrador guardado/)).toBeVisible();
  expect(patchUrls).toHaveLength(1);
  expect(patchUrls[0]).toContain("/api/v1/invoices/inv-b");
});

test("422 por desbordamiento: el error se muestra y no desaparece en silencio", async ({
  page,
}) => {
  const { patchBodies } = await mockInvoice(page, DRAFT, {
    onPatch: () => ({
      status: 422,
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "La solicitud no superó la validación.",
          details: {
            issues: [
              {
                path: "lines.0.lineTotalCents",
                code: "too_big",
                message: "Number must be less than or equal to 2147483647",
              },
              {
                path: "totalCents",
                code: "too_big",
                message: "Number must be less than or equal to 2147483647",
              },
            ],
          },
        },
      },
    }),
  });
  await gotoDetail(page, "inv-draft");

  await page.getByTestId("line-quantity-0").fill("1000000");
  await page.getByTestId("btn-save").click();

  await expect(page.getByText(/superan el límite permitido/).first()).toBeVisible();
  expect(patchBodies).toHaveLength(1);
  await expect(page.getByTestId("btn-save")).not.toBeDisabled();
  await expect(page.getByText(/Borrador guardado/)).toHaveCount(0);
});

test("sin desbordamiento horizontal en el detalle en los cinco tamaños", async ({ page }) => {
  await mockInvoice(page, DRAFT);
  for (const [width, height] of [
    [375, 812],
    [390, 844],
    [768, 1024],
    [1366, 768],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    await gotoDetail(page, "inv-draft");
    type DocLike = { documentElement: { scrollWidth: number; clientWidth: number } };
    const metrics = await page.evaluate(() => {
      const doc = (globalThis as unknown as { document: DocLike }).document;
      return {
        scrollWidth: doc.documentElement.scrollWidth,
        clientWidth: doc.documentElement.clientWidth,
      };
    });
    expect(metrics.scrollWidth, `ancho ${width}x${height}`).toBeLessThanOrEqual(
      metrics.clientWidth + 1,
    );
  }
});
