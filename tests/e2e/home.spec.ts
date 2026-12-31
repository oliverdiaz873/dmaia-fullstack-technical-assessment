import { expect, test } from "@playwright/test";

test("la página inicial muestra el título de la aplicación", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: /Facturación asistida por IA/i })).toBeVisible();
});
