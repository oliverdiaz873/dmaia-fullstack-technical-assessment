import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  [375, 812],
  [390, 844],
  [768, 1024],
  [1366, 768],
  [1920, 1080],
] as const;

test("la página inicial muestra la propuesta de valor y el CTA", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: /De un mensaje de WhatsApp/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /Crear una factura/i }).first()).toBeVisible();
});

test("el CTA lleva a la pantalla de nuevo pedido", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("link", { name: /Crear una factura/i })
    .first()
    .click();

  await expect(page.getByRole("heading", { name: "Nuevo pedido" })).toBeVisible();
});

test("sin desbordamiento horizontal en la landing en los cinco tamaños B7.1", async ({ page }) => {
  for (const [width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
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

test("la navegación móvil inferior es visible en 375px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");

  const bottomNav = page.getByRole("navigation", { name: "Principal (móvil)" });
  await expect(bottomNav.getByRole("link", { name: "Facturas" })).toBeVisible();
  await expect(bottomNav.getByRole("link", { name: "Nuevo" })).toBeVisible();
});
