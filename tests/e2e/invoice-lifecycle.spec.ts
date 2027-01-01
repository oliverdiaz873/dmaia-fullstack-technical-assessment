import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Ciclo de vida completo (confirmar, duplicados, enviar/reintentar) con la
 * red mockeada en el borde: `page.route` sustituye las respuestas del
 * servidor y captura cuerpos/claves para verificar el protocolo real.
 * El flujo contra el backend real está en invoice-lifecycle-real.spec.ts.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fixtures dinámicos de prueba (JSON del contrato)
type AnyObj = Record<string, any>;

const fulfillJson = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function lineTotal(l: AnyObj): number {
  const gross = l.quantity * l.unitPriceCents;
  return gross - Math.round((gross * (l.discountBps ?? 0)) / 10000);
}

function withComputedTotals(inv: AnyObj): AnyObj {
  const lines = (inv.lines as AnyObj[]).map((l) => ({ ...l, lineTotalCents: lineTotal(l) }));
  const subtotal = lines.reduce((a, l) => a + l.lineTotalCents, 0);
  const itbis = Math.round((subtotal * 1800) / 10000);
  return {
    ...inv,
    lines,
    subtotalCents: subtotal,
    itbisCents: itbis,
    totalCents: subtotal + itbis,
  };
}

function draftInvoice(patch: AnyObj = {}): AnyObj {
  return withComputedTotals({
    id: "inv-flow",
    orderId: "ord-flow",
    number: null,
    status: "DRAFT",
    customerNameSnapshot: "Muebles Sol",
    taxMode: "EXCLUDED",
    currency: "DOP",
    subtotalCents: 0,
    itbisCents: 0,
    totalCents: 0,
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
        sortOrder: 0,
      },
      {
        id: "ln-2",
        description: "mesa",
        quantity: 1,
        unitPriceCents: 400000,
        discountBps: 0,
        sortOrder: 1,
      },
    ],
    ...patch,
  });
}

function attempt(patch: AnyObj): AnyObj {
  return {
    id: `att-${Math.random().toString(36).slice(2, 8)}`,
    externalIdempotencyKey: "ext_0006_op1",
    attemptNumber: 1,
    status: "ACCEPTED",
    payloadHash: "hash",
    confirmationCode: "SIM-0006-op1",
    rejectionReason: null,
    responseDetail: "Aceptada por el servicio externo simulado.",
    replayedByExternalService: false,
    sentAt: "2027-01-01T10:06:00Z",
    respondedAt: "2027-01-01T10:06:01Z",
    createdAt: "2027-01-01T10:06:00Z",
    ...patch,
  };
}

interface FlowResult {
  status: number;
  body: AnyObj;
  delayMs?: number;
}

interface FlowOpts {
  initialAttempts?: AnyObj[];
  confirmResults?: FlowResult[];
  submitResults?: FlowResult[];
  abortConfirmAttempts?: number[];
}

async function mockFlow(page: Page, initial: AnyObj, opts: FlowOpts = {}) {
  const state: { invoice: AnyObj; attempts: AnyObj[] } = {
    invoice: structuredClone(initial),
    attempts: [...(opts.initialAttempts ?? [])],
  };
  const captured = {
    confirm: [] as Array<{ body: AnyObj; key: string | null }>,
    submit: [] as Array<{ body: AnyObj; key: string | null }>,
    patch: [] as AnyObj[],
  };
  const confirmQueue = [...(opts.confirmResults ?? [])];
  const submitQueue = [...(opts.submitResults ?? [])];

  await page.route(new RegExp(`/api/v1/invoices/${initial.id}(/.*)?$`), async (route) => {
    const req = route.request();
    const method = req.method();
    if (method === "PATCH") {
      const body = req.postDataJSON() as AnyObj;
      captured.patch.push(body);
      const lines = (body.lines as AnyObj[]).map((l, i) => ({
        id: state.invoice.lines[i]?.id ?? `ln-new-${i}`,
        ...l,
        sortOrder: i,
      }));
      state.invoice = withComputedTotals({
        ...state.invoice,
        customerNameSnapshot: body.customerName ?? state.invoice.customerNameSnapshot,
        taxMode: body.taxMode ?? state.invoice.taxMode,
        lines,
        version: state.invoice.version + 1,
      });
      return fulfillJson(route, { invoice: state.invoice });
    }
    if (method === "POST" && req.url().endsWith("/confirm")) {
      const callNo = captured.confirm.length + 1;
      captured.confirm.push({
        body: req.postDataJSON() as AnyObj,
        key: req.headers()["idempotency-key"] ?? null,
      });
      if (opts.abortConfirmAttempts?.includes(callNo)) return route.abort();
      const res = confirmQueue.shift();
      if (res) {
        if (res.delayMs) await sleep(res.delayMs);
        if (res.status < 300 && res.body.invoice) state.invoice = res.body.invoice;
        return fulfillJson(route, res.body, res.status);
      }
      state.invoice = {
        ...state.invoice,
        status: "CONFIRMED",
        number: 6,
        version: state.invoice.version + 1,
        confirmedAt: "2027-01-01T10:05:00Z",
      };
      return fulfillJson(route, { invoice: state.invoice });
    }
    if (method === "POST" && req.url().endsWith("/submit")) {
      captured.submit.push({
        body: req.postDataJSON() as AnyObj,
        key: req.headers()["idempotency-key"] ?? null,
      });
      const res = submitQueue.shift();
      if (!res)
        return fulfillJson(
          route,
          { error: { code: "INTERNAL_ERROR", message: "sin respuesta mock" } },
          500,
        );
      if (res.delayMs) await sleep(res.delayMs);
      if (res.status < 300) {
        const att = res.body.attempt as AnyObj;
        state.attempts = [...state.attempts, att];
        state.invoice = {
          ...state.invoice,
          status: res.body.invoiceStatus,
          version: state.invoice.version + 1,
          confirmationCode: att.confirmationCode ?? state.invoice.confirmationCode,
          lastRejectionReason:
            res.body.invoiceStatus === "ACCEPTED"
              ? null
              : (att.rejectionReason ?? state.invoice.lastRejectionReason),
        };
      }
      return fulfillJson(route, res.body, res.status);
    }
    return fulfillJson(route, {
      invoice: state.invoice,
      possibleDuplicateOf: [],
      attempts: state.attempts,
    });
  });

  await page.route(`**/api/v1/orders/${initial.orderId}`, async (route) =>
    fulfillJson(route, {
      order: {
        id: initial.orderId,
        status: "DRAFT_CREATED",
        warnings: [],
        clarificationNote: null,
        createdAt: "2027-01-01T10:00:00Z",
        rawText:
          "Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una y 1 mesa a RD$4,000, más ITBIS.",
        invoiceId: initial.id,
      },
      invoice: {
        id: initial.id,
        status: initial.status,
        number: initial.number,
        customerNameSnapshot: initial.customerNameSnapshot,
        taxMode: initial.taxMode,
        subtotalCents: initial.subtotalCents,
        itbisCents: initial.itbisCents,
        totalCents: initial.totalCents,
        version: initial.version,
      },
    }),
  );
  return { state, captured };
}

async function gotoFlow(page: Page, id = "inv-flow") {
  await page.goto(`/invoices/${id}`);
  await expect(page.getByTestId("f-customer")).toBeVisible();
}

const duplicate409 = {
  status: 409,
  body: {
    error: {
      code: "POSSIBLE_DUPLICATE",
      message: "Ya existe una factura confirmada con la misma firma en los últimos 30 días.",
      details: {
        candidates: [
          {
            id: "inv-1",
            number: 1,
            customerNameSnapshot: "Muebles Sol",
            totalCents: 826000,
            confirmedAt: "2027-01-01T09:00:00Z",
          },
        ],
      },
    },
  },
};

test("confirmar: asigna número del servidor, cierra el diálogo y ofrece enviar", async ({
  page,
}) => {
  const { captured } = await mockFlow(page, draftInvoice());
  await gotoFlow(page);

  await page.getByTestId("btn-open-confirm").click();
  const dialog = page.getByRole("dialog", { name: /Confirmar factura/ });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("RD$8,260.00");
  await page.getByTestId("btn-confirm-do").click();

  await expect(page.getByRole("heading", { name: /Factura 0006/ })).toBeVisible();
  await expect(page.getByTestId("btn-submit")).toBeVisible();
  expect(captured.confirm).toHaveLength(1);
  expect(captured.confirm[0]?.body).toEqual({ expectedVersion: 1 });
  expect(captured.confirm[0]?.key).toBeTruthy();
});

test("duplicado: sin reconocimiento no confirma; con reconocimiento reintenta con clave nueva", async ({
  page,
}) => {
  const confirmed = draftInvoice({
    status: "CONFIRMED",
    number: 7,
    version: 2,
    confirmedAt: "2027-01-01T10:05:00Z",
  });
  const { captured } = await mockFlow(page, draftInvoice(), {
    confirmResults: [duplicate409, { status: 200, body: { invoice: confirmed } }],
  });
  await gotoFlow(page);

  await page.getByTestId("btn-open-confirm").click();
  await page.getByTestId("btn-confirm-do").click();

  const dialog = page.getByRole("dialog", { name: /Confirmar factura/ });
  await expect(dialog.getByText(/Posible duplicado/)).toBeVisible();
  await expect(dialog).toContainText("0001");
  await expect(page.getByTestId("btn-confirm-do")).toBeDisabled();
  expect(captured.confirm).toHaveLength(1);

  await page.getByTestId("ack-duplicate").check();
  await page.getByTestId("btn-confirm-do").click();
  await expect(page.getByRole("heading", { name: /Factura 0007/ })).toBeVisible();

  expect(captured.confirm).toHaveLength(2);
  expect(captured.confirm[1]?.body).toEqual({ expectedVersion: 1, acknowledgeDuplicate: true });
  expect(captured.confirm[1]?.key).toBeTruthy();
  expect(captured.confirm[1]?.key).not.toBe(captured.confirm[0]?.key);
});

test("doble clic en confirmar produce una sola solicitud", async ({ page }) => {
  const { captured } = await mockFlow(page, draftInvoice(), {
    confirmResults: [
      {
        status: 200,
        body: { invoice: draftInvoice({ status: "CONFIRMED", number: 6, version: 2 }) },
        delayMs: 900,
      },
    ],
  });
  await gotoFlow(page);

  await page.getByTestId("btn-open-confirm").click();
  const confirmBtn = page.getByTestId("btn-confirm-do");
  await confirmBtn.click();
  await confirmBtn.dispatchEvent("click");

  await expect(page.getByRole("heading", { name: /Factura 0006/ })).toBeVisible();
  expect(captured.confirm).toHaveLength(1);
});

test("error de red al confirmar: el reintento conserva exactamente la misma clave y cuerpo", async ({
  page,
}) => {
  const { captured } = await mockFlow(page, draftInvoice(), { abortConfirmAttempts: [1] });
  await gotoFlow(page);

  await page.getByTestId("btn-open-confirm").click();
  await page.getByTestId("btn-confirm-do").click();
  const dialog = page.getByRole("dialog", { name: /Confirmar factura/ });
  await expect(dialog.getByText(/Sin conexión/)).toBeVisible();

  await page.getByTestId("btn-confirm-do").click();
  await expect(page.getByRole("heading", { name: /Factura 0006/ })).toBeVisible();

  expect(captured.confirm).toHaveLength(2);
  expect(captured.confirm[0]?.key).toBeTruthy();
  expect(captured.confirm[1]?.key).toBe(captured.confirm[0]?.key);
  expect(captured.confirm[1]?.body).toEqual(captured.confirm[0]?.body);
});

test("envío aceptado: código visible, botón de envío desaparece y la clave va por header", async ({
  page,
}) => {
  const att = attempt({ status: "ACCEPTED", confirmationCode: "SIM-0006-op1" });
  const { captured } = await mockFlow(
    page,
    draftInvoice({
      status: "CONFIRMED",
      number: 6,
      version: 2,
      confirmedAt: "2027-01-01T10:05:00Z",
    }),
    { submitResults: [{ status: 201, body: { attempt: att, invoiceStatus: "ACCEPTED" } }] },
  );
  await gotoFlow(page);

  await page.getByTestId("btn-submit").click();
  await expect(page.getByText("SIM-0006-op1").first()).toBeVisible();
  await expect(page.getByTestId("btn-submit")).toHaveCount(0);

  expect(captured.submit).toHaveLength(1);
  expect(captured.submit[0]?.body).toEqual({ expectedVersion: 2 });
  expect(captured.submit[0]?.key).toBeTruthy();
});

test("sin respuesta → envío incierto congelado → reintento aceptado con replay y mismo número", async ({
  page,
}) => {
  const att1 = attempt({
    id: "att-1",
    attemptNumber: 1,
    status: "NO_RESPONSE",
    confirmationCode: null,
    responseDetail: "Sin respuesta del servicio.",
  });
  const att2 = attempt({
    id: "att-2",
    attemptNumber: 2,
    status: "ACCEPTED",
    confirmationCode: "SIM-0006-op1",
    responseDetail: "Replay del registro del servicio externo (misma clave externa)",
    replayedByExternalService: true,
  });
  const { captured } = await mockFlow(
    page,
    draftInvoice({
      status: "CONFIRMED",
      number: 6,
      version: 2,
      confirmedAt: "2027-01-01T10:05:00Z",
    }),
    {
      submitResults: [
        { status: 201, body: { attempt: att1, invoiceStatus: "SUBMISSION_UNCERTAIN" } },
        { status: 201, body: { attempt: att2, invoiceStatus: "ACCEPTED" } },
      ],
    },
  );
  await gotoFlow(page);

  await page.getByTestId("btn-submit").click();
  await expect(page.getByText(/Envío incierto: la factura está congelada/)).toBeVisible();
  await expect(page.getByTestId("btn-retry-submit")).toBeVisible();

  await page.getByTestId("btn-retry-submit").click();
  await expect(page.getByText(/Replay del servicio externo/)).toBeVisible();
  await expect(page.getByRole("heading", { name: /Factura 0006/ })).toBeVisible();

  expect(captured.submit).toHaveLength(2);
  expect(captured.submit[1]?.key).not.toBe(captured.submit[0]?.key); // clave HTTP nueva por acción deliberada
  expect(captured.submit[1]?.body).toEqual({ expectedVersion: 3 });
});

test("rechazada: reenvío sin cambios muestra NO_CORRECTION_MADE; tras corregir y guardar, acepta en op2", async ({
  page,
}) => {
  const rejected = draftInvoice({
    id: "inv-rej",
    orderId: "ord-rej",
    number: 4,
    status: "REJECTED",
    customerNameSnapshot: "Taller Mota",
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
        sortOrder: 0,
      },
    ],
  });
  const attRej = attempt({
    id: "att-rej",
    externalIdempotencyKey: "ext_0004_op1",
    status: "REJECTED",
    confirmationCode: null,
    rejectionReason: "Falta describir el servicio",
  });
  const attOk = attempt({
    id: "att-ok",
    externalIdempotencyKey: "ext_0004_op2",
    attemptNumber: 1,
    status: "ACCEPTED",
    confirmationCode: "SIM-0004-op2",
  });
  const { captured } = await mockFlow(page, rejected, {
    initialAttempts: [attRej],
    submitResults: [
      {
        status: 409,
        body: {
          error: {
            code: "NO_CORRECTION_MADE",
            message:
              "La factura fue rechazada y el contenido enviado no cambió: corrige el borrador antes de reenviar.",
          },
        },
      },
      { status: 201, body: { attempt: attOk, invoiceStatus: "ACCEPTED" } },
    ],
  });
  await gotoFlow(page, "inv-rej");

  await page.getByTestId("btn-resubmit").click();
  await expect(page.getByText(/Sin cambios por enviar/)).toBeVisible();

  await page.getByTestId("line-description-0").fill("Montaje y reparación del motor");
  await page.getByTestId("btn-save").click();
  await expect(page.getByText(/Borrador guardado/)).toBeVisible();

  await page.getByTestId("btn-resubmit").click();
  await expect(page.getByText("ext_0004_op2")).toBeVisible();
  await expect(page.getByText("SIM-0004-op2").first()).toBeVisible();
  expect(captured.patch).toHaveLength(1);
  expect(captured.submit).toHaveLength(2);
});

test("REJECTED con cambios sin guardar: el reenvío exige guardar primero", async ({ page }) => {
  const rejected = draftInvoice({
    id: "inv-rej-dirty",
    orderId: "ord-rej-dirty",
    number: 4,
    status: "REJECTED",
    customerNameSnapshot: "Taller Mota",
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
        sortOrder: 0,
      },
    ],
  });
  const { captured } = await mockFlow(page, rejected, {
    submitResults: [
      {
        status: 201,
        body: { attempt: attempt({ status: "REJECTED" }), invoiceStatus: "REJECTED" },
        delayMs: 1000,
      },
    ],
  });
  await gotoFlow(page, "inv-rej-dirty");

  const resubmit = page.getByTestId("btn-resubmit");
  await expect(resubmit).toBeEnabled();

  // Dirty: no se puede reenviar contenido que el servidor aún no conoce.
  await page.getByTestId("line-description-0").fill("Montaje y reparación del motor");
  await expect(resubmit).toBeDisabled();
  await expect(page.getByText(/guarda primero para reenviar/i)).toBeVisible();

  // Guardar habilita el reenvío; el submit en curso bloquea toda la edición
  // para que la recarga del detalle no pueda pisar cambios locales.
  await page.getByTestId("btn-save").click();
  await expect(page.getByText(/Borrador guardado/)).toBeVisible();
  await expect(resubmit).toBeEnabled();

  await resubmit.click();
  await expect(page.getByTestId("f-customer")).toBeDisabled();
  await expect(page.getByTestId("tax-excluded")).toBeDisabled();
  await expect(page.getByTestId("tax-included")).toBeDisabled();
  await expect(page.getByTestId("line-description-0")).toBeDisabled();
  await expect(page.getByTestId("line-quantity-0")).toBeDisabled();
  await expect(page.getByTestId("line-price-0")).toBeDisabled();
  await expect(page.getByTestId("line-discount-0")).toBeDisabled();
  await expect(page.getByTestId("btn-add-line")).toBeDisabled();
  await expect(page.getByTestId("btn-delete-line-0")).toBeDisabled();

  // El intento rechazado vuelve a dejar el formulario editable con los
  // datos del servidor (sin cambios locales que perder).
  await expect(page.getByTestId("f-customer")).toBeEnabled();
  await expect(page.getByTestId("line-description-0")).toBeEnabled();
  await expect(page.getByTestId("line-description-0")).toHaveValue(
    "Montaje y reparación del motor",
  );
  expect(captured.submit).toHaveLength(1);
});

test("diálogo de confirmación: captura el opener y restaura el foco al cerrar", async ({
  page,
}) => {
  await mockFlow(page, draftInvoice());
  await gotoFlow(page);

  const opener = page.getByTestId("btn-open-confirm");
  await opener.click();
  const dialog = page.getByRole("dialog", { name: /Confirmar factura/ });
  await expect(dialog).toBeVisible();

  // El foco arranca dentro del diálogo (tabindex trap + autofocus).
  await expect(dialog.getByRole("button", { name: "Cancelar" })).toBeFocused();

  // Escape cierra (sin confirmar) y devuelve el foco al botón que abrió.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();

  // Reabrir y cancelar con el botón hace lo mismo.
  await opener.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("confirmar con éxito: el foco termina en el encabezado de la factura", async ({ page }) => {
  await mockFlow(page, draftInvoice());
  await gotoFlow(page);

  // El botón que abre el diálogo se desmonta al confirmar (DRAFT→CONFIRMED):
  // el foco no puede quedar sobre un elemento inexistente y debe terminar
  // en un destino estable y accesible (el encabezado de la factura).
  await page.getByTestId("btn-open-confirm").click();
  await page.getByTestId("btn-confirm-do").click();

  const heading = page.getByRole("heading", { name: /Factura 0006/ });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
});

test("SUBMISSION_IN_PROGRESS: aviso claro y recarga manual disponible", async ({ page }) => {
  const { captured } = await mockFlow(
    page,
    draftInvoice({
      status: "CONFIRMED",
      number: 6,
      version: 2,
      confirmedAt: "2027-01-01T10:05:00Z",
    }),
    {
      submitResults: [
        {
          status: 409,
          body: {
            error: {
              code: "SUBMISSION_IN_PROGRESS",
              message: "Ya hay un envío en curso para esta factura.",
            },
          },
        },
      ],
    },
  );
  await gotoFlow(page);

  await page.getByTestId("btn-submit").click();
  await expect(page.getByText(/Envío en curso/)).toBeVisible();
  await page.getByTestId("btn-reload-detail").click();

  await expect(page.getByTestId("btn-submit")).toBeVisible();
  expect(captured.submit).toHaveLength(1);
});
