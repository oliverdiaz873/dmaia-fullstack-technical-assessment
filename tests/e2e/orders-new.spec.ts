import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Integración frontend de /orders/new con la red mockeada en el borde
 * (page.route): la aplicación ejecuta su cliente HTTP real y solo se
 * sustituyen las respuestas del servidor para ejercitar cada rama.
 * Los casos contra el backend real están en orders-real.spec.ts.
 */

interface CapturedRequest {
  idempotencyKey: string | null;
  body: unknown;
}

const ORDER_BASE = {
  id: "ord-test-1",
  warnings: [] as string[],
  clarificationNote: null,
  createdAt: "2027-01-01T10:00:00Z",
};

function draftResponse() {
  return {
    order: { ...ORDER_BASE, status: "DRAFT_CREATED" },
    invoice: {
      id: "inv-test-1",
      orderId: "ord-test-1",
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
    },
  };
}

async function mockOrders(
  page: Page,
  handler: (route: Route, attempt: number) => Promise<void>,
): Promise<CapturedRequest[]> {
  const captured: CapturedRequest[] = [];
  await page.route("**/api/v1/orders", async (route) => {
    captured.push({
      idempotencyKey: route.request().headers()["idempotency-key"] ?? null,
      body: route.request().postDataJSON(),
    });
    await handler(route, captured.length);
  });
  return captured;
}

const fulfillJson = (route: Route, body: unknown, status = 201) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

async function gotoNew(page: Page) {
  await page.goto("/orders/new");
  await expect(page.getByRole("heading", { name: "Nuevo pedido" })).toBeVisible();
}

test("respuesta con factura: muestra el resumen del servidor y enlaza al detalle", async ({
  page,
}) => {
  const captured = await mockOrders(page, async (route) => fulfillJson(route, draftResponse()));
  await gotoNew(page);

  await page
    .getByTestId("order-text")
    .fill(
      "  Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una y 1 mesa a RD$4,000, más ITBIS.  ",
    );
  await page.getByTestId("btn-interpretar").click();

  await expect(page.getByText("Muebles Sol", { exact: true })).toBeVisible();
  await expect(page.getByText("RD$7,000.00")).toBeVisible();
  await expect(page.getByText("RD$8,260.00")).toBeVisible();
  const link = page.getByRole("link", { name: /Ver detalle provisional/i });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "/invoices/inv-test-1");

  expect(captured).toHaveLength(1);
  expect(captured[0]?.idempotencyKey).toBeTruthy();
  expect(captured[0]?.body).toEqual({
    rawText: "Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una y 1 mesa a RD$4,000, más ITBIS.",
  });
});

test("aclaración: muestra las preguntas de la API y ninguna factura", async ({ page }) => {
  await mockOrders(page, async (route) =>
    fulfillJson(route, {
      order: {
        ...ORDER_BASE,
        status: "NEEDS_CLARIFICATION",
        clarificationNote:
          "¿Qué productos o servicios son y en qué cantidad? ¿Cuáles son los montos en RD$ de cada producto o servicio?",
      },
      invoice: null,
    }),
  );
  await gotoNew(page);
  await page.getByTestId("example-caso3").click();
  await page.getByTestId("btn-interpretar").click();

  await expect(page.getByText(/necesita una aclaración/i)).toBeVisible();
  await expect(page.getByText(/¿Qué productos o servicios son/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toHaveCount(0);
});

test("bloqueo por contenido no permitido (BLOCKED_UNSAFE)", async ({ page }) => {
  await mockOrders(page, async (route) =>
    fulfillJson(route, {
      order: { ...ORDER_BASE, status: "BLOCKED_UNSAFE", warnings: ["UNSAFE_INSTRUCTION_IGNORED"] },
      invoice: null,
    }),
  );
  await gotoNew(page);
  await page.getByTestId("example-caso4").click();
  await page.getByTestId("btn-interpretar").click();

  await expect(page.getByText(/pedido bloqueado/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toHaveCount(0);
});

test("error de validación del servidor (422) se presenta comprensible", async ({ page }) => {
  await mockOrders(page, async (route) =>
    fulfillJson(
      route,
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "La solicitud no superó la validación.",
          details: {
            issues: [{ path: "rawText", code: "too_big", message: "Máximo 2000 caracteres" }],
          },
        },
      },
      422,
    ),
  );
  await gotoNew(page);
  await page.getByTestId("order-text").fill("Factúrale a X 1 caja a RD$100, más ITBIS.");
  await page.getByTestId("btn-interpretar").click();

  await expect(page.getByRole("alert").filter({ hasText: "Revisa los datos" })).toBeVisible();
});

test("validación en cliente: vacío no envía ninguna solicitud", async ({ page }) => {
  const captured = await mockOrders(page, async (route) => fulfillJson(route, draftResponse()));
  await gotoNew(page);
  await page.getByTestId("order-text").fill("   ");
  await page.getByTestId("btn-interpretar").click();

  await expect(page.getByTestId("order-text")).toHaveAttribute("aria-invalid", "true");
  expect(captured).toHaveLength(0);
});

test("fallo de red: reintentar reutiliza exactamente la misma clave", async ({ page }) => {
  const captured = await mockOrders(page, async (route, attempt) => {
    if (attempt === 1) return route.abort();
    return fulfillJson(route, draftResponse());
  });
  await gotoNew(page);
  await page
    .getByTestId("order-text")
    .fill("Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una, más ITBIS.");
  await page.getByTestId("btn-interpretar").click();

  await page.getByTestId("btn-retry-same").click();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toBeVisible();

  expect(captured).toHaveLength(2);
  expect(captured[0]?.idempotencyKey).toBeTruthy();
  expect(captured[1]?.idempotencyKey).toBe(captured[0]?.idempotencyKey);
});

test("nueva solicitud intencional tras editar usa una clave nueva", async ({ page }) => {
  const captured = await mockOrders(page, async (route) => fulfillJson(route, draftResponse()));
  await gotoNew(page);
  await page
    .getByTestId("order-text")
    .fill("Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una, más ITBIS.");
  await page.getByTestId("btn-interpretar").click();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toBeVisible();

  await page
    .getByTestId("order-text")
    .fill("Factúrale a Muebles Sol 1 mesa a RD$4,000, más ITBIS.");
  await page.getByTestId("btn-interpretar").click();
  await expect(page.getByText("Muebles Sol", { exact: true })).toBeVisible();

  expect(captured).toHaveLength(2);
  expect(captured[0]?.idempotencyKey).toBeTruthy();
  expect(captured[1]?.idempotencyKey).toBeTruthy();
  expect(captured[1]?.idempotencyKey).not.toBe(captured[0]?.idempotencyKey);
});

test("protección contra doble clic: una sola solicitud en curso", async ({ page }) => {
  const captured = await mockOrders(page, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    return fulfillJson(route, draftResponse());
  });
  await gotoNew(page);
  await page
    .getByTestId("order-text")
    .fill("Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una, más ITBIS.");
  const button = page.getByTestId("btn-interpretar");
  await button.click();
  await button.dispatchEvent("click");

  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toBeVisible();
  expect(captured).toHaveLength(1);
});

test("M-01: al modificar el texto desaparece inmediatamente la interpretación anterior", async ({
  page,
}) => {
  await mockOrders(page, async (route) => fulfillJson(route, draftResponse()));
  await gotoNew(page);
  await page
    .getByTestId("order-text")
    .fill("Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una, más ITBIS.");
  await page.getByTestId("btn-interpretar").click();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toBeVisible();
  await expect(page.getByText("RD$8,260.00")).toBeVisible();

  await page.getByTestId("order-text").fill("Factúrale a Otro Cliente 1 caja a RD$100, más ITBIS.");

  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toHaveCount(0);
  await expect(page.getByText("RD$8,260.00")).toHaveCount(0);
  await expect(page.getByText("Muebles Sol", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Todavía no hay interpretación/)).toBeVisible();
});

test("M-01: durante la nueva carga y tras su error no reaparece el resultado anterior", async ({
  page,
}) => {
  await mockOrders(page, async (route, attempt) => {
    if (attempt === 1) return fulfillJson(route, draftResponse());
    await new Promise((resolve) => setTimeout(resolve, 900));
    return fulfillJson(
      route,
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "La solicitud no superó la validación.",
        },
      },
      422,
    );
  });
  await gotoNew(page);
  await page
    .getByTestId("order-text")
    .fill("Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una, más ITBIS.");
  await page.getByTestId("btn-interpretar").click();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toBeVisible();

  await page.getByTestId("order-text").fill("Factúrale a Otro Cliente 1 caja a RD$100, más ITBIS.");
  await page.getByTestId("btn-interpretar").click();

  // Mientras procesa: solo el estado de carga, nada de la factura anterior.
  await expect(page.getByText("Interpretando el pedido…")).toBeVisible();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toHaveCount(0);
  await expect(page.getByText("RD$8,260.00")).toHaveCount(0);

  // Si la nueva solicitud falla: solo el error, nunca el resultado anterior.
  await expect(page.getByRole("alert").filter({ hasText: "Revisa los datos" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toHaveCount(0);
  await expect(page.getByText("RD$8,260.00")).toHaveCount(0);
  await expect(page.getByText("Muebles Sol", { exact: true })).toHaveCount(0);
});

test("sin desbordamiento horizontal en /orders/new en los cinco tamaños", async ({ page }) => {
  await mockOrders(page, async (route) => fulfillJson(route, draftResponse()));
  for (const [width, height] of [
    [375, 812],
    [390, 844],
    [768, 1024],
    [1366, 768],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    await gotoNew(page);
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
