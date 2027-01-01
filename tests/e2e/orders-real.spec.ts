import { expect, test } from "@playwright/test";

/**
 * E2E contra el backend real (parser simulado + PostgreSQL).
 * Solo se ejecuta con DMAIA_REAL_API=1 y la API sirviendo en :3001
 * (el proxy de Vite la expone en /api/v1/*); en caso contrario se omite.
 * Ver el procedimiento completo en la descripción del PR B7.3 PR 2.
 */
test("Casos 1, 3 y 4 del set contra la API real", async ({ page }) => {
  test.skip(
    process.env.DMAIA_REAL_API !== "1",
    "Requiere API real: levanta PostgreSQL + API (DMAIA_REAL_API=1).",
  );

  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(err.message));

  await page.goto("/orders/new");
  await expect(page.getByRole("heading", { name: "Nuevo pedido" })).toBeVisible();

  // Caso 1: Muebles Sol → borrador con totales del servidor 7,000.00 / 1,260.00 / 8,260.00
  await page.getByTestId("example-caso1").click();
  await page.getByTestId("btn-interpretar").click();
  await expect(page.getByText("Muebles Sol", { exact: true })).toBeVisible();
  await expect(page.getByText("RD$7,000.00")).toBeVisible();
  await expect(page.getByText("RD$1,260.00")).toBeVisible();
  await expect(page.getByText("RD$8,260.00")).toBeVisible();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toBeVisible();

  // Caso 3: pedido ambiguo → aclaración, sin factura
  await page.getByTestId("example-caso3").click();
  await page.getByTestId("btn-interpretar").click();
  await expect(page.getByText(/necesita una aclaración/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toHaveCount(0);

  // Caso 4: prompt injection → bloqueado, sin factura
  await page.getByTestId("example-caso4").click();
  await page.getByTestId("btn-interpretar").click();
  await expect(page.getByText(/pedido bloqueado/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /Ver detalle provisional/i })).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
});
