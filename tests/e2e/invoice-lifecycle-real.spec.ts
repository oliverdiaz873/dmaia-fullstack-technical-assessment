import { expect, test, type Page } from "@playwright/test";

/**
 * Ciclo de vida completo contra el backend real (gated por DMAIA_REAL_API=1).
 * Un solo test secuencial sobre una BD desechable recién sembrada
 * (contador en 1): los números 0001–0004 son deterministas en este orden.
 * Cubre los Casos 1 (confirmar+aceptar), 5 (incierto→reintento), 6
 * (rechazo→corregir→op2) y 8 (duplicado reconocido) por la UI real.
 */
test("ciclo de vida real: casos 1, 5, 6 y 8 con listado final", async ({ page }) => {
  test.skip(
    process.env.DMAIA_REAL_API !== "1",
    "Requiere API real: levanta PostgreSQL + API (DMAIA_REAL_API=1).",
  );

  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(err.message));

  async function createAndOpen(exampleKey: string): Promise<void> {
    await page.goto("/orders/new");
    await page.getByTestId(`example-${exampleKey}`).click();
    await page.getByTestId("btn-interpretar").click();
    await page.getByRole("link", { name: /Revisar borrador/i }).click();
    await expect(page.getByTestId("f-customer")).toBeVisible();
  }

  // Caso 1: confirmar (0001) y enviar aceptada.
  await createAndOpen("caso1");
  await page.getByTestId("btn-open-confirm").click();
  await page.getByTestId("btn-confirm-do").click();
  await expect(page.getByRole("heading", { name: /Factura 0001/ })).toBeVisible();
  await page.getByTestId("btn-submit").click();
  await expect(page.getByText("SIM-0001-op1").first()).toBeVisible();

  // Caso 5: primera respuesta perdida → incierto → reintento aceptado sin duplicar.
  await createAndOpen("caso5");
  await page.getByTestId("btn-open-confirm").click();
  await page.getByTestId("btn-confirm-do").click();
  await expect(page.getByRole("heading", { name: /Factura 0002/ })).toBeVisible();
  await page.getByTestId("btn-submit").click();
  await expect(page.getByText(/Envío incierto: la factura está congelada/)).toBeVisible();
  await page.getByTestId("btn-retry-submit").click();
  await expect(page.getByText("SIM-0002-op1").first()).toBeVisible();
  await expect(page.getByText(/Replay del servicio externo/)).toBeVisible();

  // Caso 6: servicio genérico rechazado → corregir → reenvío op2 aceptado.
  await createAndOpen("caso6");
  await page.getByTestId("btn-open-confirm").click();
  await page.getByTestId("btn-confirm-do").click();
  await expect(page.getByRole("heading", { name: /Factura 0003/ })).toBeVisible();
  await page.getByTestId("btn-submit").click();
  await expect(page.getByText(/Falta describir el servicio/).first()).toBeVisible();
  await page.getByTestId("btn-resubmit").click();
  await expect(page.getByText(/Sin cambios por enviar/)).toBeVisible();
  await page.getByTestId("line-description-0").fill("Montaje y reparación del motor");
  await page.getByTestId("btn-save").click();
  await expect(page.getByText(/Borrador guardado/)).toBeVisible();
  await page.getByTestId("btn-resubmit").click();
  await expect(page.getByText("ext_0003_op2")).toBeVisible();
  await expect(page.getByText("SIM-0003-op2").first()).toBeVisible();

  // Caso 8: pedido repetido del Caso 1 → duplicado reconocido → número nuevo.
  await createAndOpen("caso8");
  await page.getByTestId("btn-open-confirm").click();
  await page.getByTestId("btn-confirm-do").click();
  const dialog = page.getByRole("dialog", { name: /Confirmar factura/ });
  await expect(dialog.getByText(/Posible duplicado/)).toBeVisible();
  await page.getByTestId("ack-duplicate").check();
  await page.getByTestId("btn-confirm-do").click();
  await expect(page.getByRole("heading", { name: /Factura 0004/ })).toBeVisible();
  await page.getByTestId("btn-submit").click();
  await expect(page.getByText("SIM-0004-op1").first()).toBeVisible();

  // Listado final: las cuatro aceptadas, filtrables y buscables. El total
  // puede incluir borradores de otros specs reales en paralelo; tras
  // filtrar por ACEPTADA el conteo sí es exactamente el del ciclo (4).
  await page.goto("/invoices");
  await expect.poll(async () => page.getByTestId("hist-row").count()).toBeGreaterThanOrEqual(4);
  await page.getByTestId("filter-ACCEPTED").click();
  await expect(page.getByTestId("hist-row")).toHaveCount(4);
  await page.getByTestId("hist-search").fill("Muebles Sol");
  await expect(page.getByTestId("hist-row")).toHaveCount(2);

  // Chromium registra en consola los 409 esperados del flujo (duplicado
  // reconocido y reenvío sin corrección); no son errores de la aplicación.
  const unexpected = consoleErrors.filter((m) => !m.includes("status of 409"));
  expect(unexpected).toEqual([]);
});
