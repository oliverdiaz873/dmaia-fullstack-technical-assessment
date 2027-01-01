import { expect, test } from "@playwright/test";

/**
 * Detalle/edición contra el backend real (gated por DMAIA_REAL_API=1,
 * igual que orders-real.spec.ts). Flujo: crear el Caso 1 desde la UI,
 * abrir su detalle, editar la cantidad y guardar; los totales mostrados
 * tras recargar son los persistidos por el servidor.
 */
test("editar un borrador real persiste cantidad y totales del servidor", async ({ page }) => {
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
  await page.getByTestId("example-caso1").click();
  await page.getByTestId("btn-interpretar").click();
  await page.getByRole("link", { name: /Revisar borrador/i }).click();

  await expect(page.getByRole("heading", { name: /Borrador sin número/ })).toBeVisible();
  await expect(page.getByTestId("sum-total")).toHaveText("RD$8,260.00");

  await page.getByTestId("line-quantity-0").fill("3");
  await expect(page.getByTestId("sum-total")).toHaveText("RD$10,030.00"); // vista previa
  await page.getByTestId("btn-save").click();
  await expect(page.getByText(/Borrador guardado/)).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("line-quantity-0")).toHaveValue("3");
  await expect(page.getByTestId("sum-total")).toHaveText("RD$10,030.00");

  expect(consoleErrors).toEqual([]);
});
