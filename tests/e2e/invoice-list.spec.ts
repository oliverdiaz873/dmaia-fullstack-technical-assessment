import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * Listado real de facturas con la red mockeada en el borde: la página
 * ejecuta su cliente HTTP real y se verifica la query enviada al servidor
 * (status/limit/offset), la búsqueda local y la paginación sin total.
 */

type AnyObj = Record<string, unknown>;

function fixtureInvoice(n: number, patch: AnyObj = {}): AnyObj {
  return {
    id: `inv-${n}`,
    orderId: `ord-${n}`,
    number: n <= 4 ? n : null,
    status: "DRAFT",
    customerNameSnapshot: `Cliente ${n}`,
    taxMode: "EXCLUDED",
    currency: "DOP",
    subtotalCents: 100000,
    itbisCents: 18000,
    totalCents: 118000,
    version: 1,
    confirmedAt: null,
    createdAt: "2027-01-01T10:00:00Z",
    ...patch,
  };
}

const ALL: AnyObj[] = [
  fixtureInvoice(1, { customerNameSnapshot: "Muebles Sol", status: "ACCEPTED", number: 1 }),
  fixtureInvoice(2, { customerNameSnapshot: "Ferretería Luna", status: "ACCEPTED", number: 2 }),
  fixtureInvoice(3, {
    customerNameSnapshot: "Colmado Brisa",
    status: "SUBMISSION_UNCERTAIN",
    number: 3,
  }),
  fixtureInvoice(4, { customerNameSnapshot: "Taller Mota", status: "REJECTED", number: 4 }),
  fixtureInvoice(5, { customerNameSnapshot: "Papelería Andina" }),
  fixtureInvoice(6, {
    customerNameSnapshot: "Almacén Vega",
    status: "CONFIRMED",
    number: 6,
    confirmedAt: "2027-01-01T09:00:00Z",
  }),
  ...Array.from({ length: 19 }, (_, i) => fixtureInvoice(7 + i)),
];

interface CapturedListCall {
  status: string | null;
  limit: string | null;
  offset: string | null;
}

async function mockList(page: Page): Promise<CapturedListCall[]> {
  const calls: CapturedListCall[] = [];
  await page.route(/\/api\/v1\/invoices(\?.*)?$/, async (route: Route) => {
    const url = new URL(route.request().url());
    const status = url.searchParams.get("status");
    const limit = Number(url.searchParams.get("limit") ?? "50");
    const offset = Number(url.searchParams.get("offset") ?? "0");
    calls.push({
      status,
      limit: url.searchParams.get("limit"),
      offset: url.searchParams.get("offset"),
    });
    const filtered = status ? ALL.filter((i) => i.status === status) : ALL;
    const items = filtered.slice(offset, offset + limit);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items, limit, offset }),
    });
  });
  return calls;
}

async function gotoList(page: Page) {
  await page.goto("/invoices");
  await expect(page.getByRole("heading", { name: "Facturas" })).toBeVisible();
}

test("carga la primera página (20) con estados y enlace al detalle", async ({ page }) => {
  const calls = await mockList(page);
  await gotoList(page);

  await expect(page.getByTestId("hist-row")).toHaveCount(20);
  await expect(page.getByText("Muebles Sol")).toBeVisible();
  await expect(page.getByText("0001").first()).toBeVisible();
  const firstLink = page.getByTestId("btn-open-invoice").first();
  await expect(firstLink).toHaveAttribute("href", "/invoices/inv-1");
  expect(calls[0]).toEqual({ status: null, limit: "20", offset: "0" });
});

test("filtro por estado consulta al servidor con ?status=", async ({ page }) => {
  const calls = await mockList(page);
  await gotoList(page);

  await page.getByTestId("filter-ACCEPTED").click();
  await expect(page.getByTestId("hist-row")).toHaveCount(2);
  expect(calls[calls.length - 1]?.status).toBe("ACCEPTED");
  await expect(page.getByTestId("hist-row").first()).toContainText("Muebles Sol");
});

test("la búsqueda es local sobre lo cargado y lo indica", async ({ page }) => {
  await mockList(page);
  await gotoList(page);

  await page.getByTestId("hist-search").fill("muebles");
  await expect(page.getByTestId("hist-row")).toHaveCount(1);
  await expect(page.getByText("Muebles Sol")).toBeVisible();
  await expect(page.getByText(/solo las facturas cargadas/i)).toBeVisible();
});

test("cargar más agrega la segunda página sin duplicar y se detiene al final", async ({ page }) => {
  const calls = await mockList(page);
  await gotoList(page);
  await expect(page.getByTestId("hist-row")).toHaveCount(20);

  await page.getByTestId("btn-load-more").click();
  await expect(page.getByTestId("hist-row")).toHaveCount(25);
  await expect(page.getByTestId("btn-load-more")).toHaveCount(0);
  expect(calls[calls.length - 1]).toEqual({ status: null, limit: "20", offset: "20" });
});

test("cargar más retrasado + cambio de filtro: la respuesta antigua no contamina el nuevo listado", async ({
  page,
}) => {
  const calls: Array<{ status: string | null; offset: string | null }> = [];
  await page.route(/\/api\/v1\/invoices(\?.*)?$/, async (route: Route) => {
    const url = new URL(route.request().url());
    const status = url.searchParams.get("status");
    const limit = Number(url.searchParams.get("limit") ?? "50");
    const offset = Number(url.searchParams.get("offset") ?? "0");
    calls.push({ status, offset: url.searchParams.get("offset") });
    const filtered = status ? ALL.filter((i) => i.status === status) : ALL;
    const items = filtered.slice(offset, offset + limit);
    // La segunda página del filtro ALL se retrasa para poder cambiar de filtro en vuelo.
    if (!status && offset === 20) await new Promise((r) => setTimeout(r, 900));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items, limit, offset }),
    });
  });
  await gotoList(page);
  await expect(page.getByTestId("hist-row")).toHaveCount(20);

  // «Cargar más» queda en vuelo; cambiar de filtro inicia una nueva consulta.
  await page.getByTestId("btn-load-more").click();
  await page.getByTestId("filter-ACCEPTED").click();
  await expect(page.getByTestId("hist-row")).toHaveCount(2);
  await expect(page.getByTestId("hist-row").first()).toContainText("Muebles Sol");

  // Cuando la respuesta antigua llega, no se agrega al listado del nuevo filtro.
  await page.waitForTimeout(1200);
  await expect(page.getByTestId("hist-row")).toHaveCount(2);
  await expect(page.getByText("Cliente 21", { exact: true })).toHaveCount(0);

  // El indicador de carga no queda bloqueado: al volver a ALL, «Cargar más»
  // vuelve a estar disponible y funcional.
  await page.getByTestId("filter-ALL").click();
  await expect(page.getByTestId("hist-row")).toHaveCount(20);
  const loadMore = page.getByTestId("btn-load-more");
  await expect(loadMore).toBeVisible();
  await expect(loadMore).toBeEnabled();
  await expect(loadMore).not.toHaveAttribute("aria-busy", "true");
  await loadMore.click();
  await expect(page.getByTestId("hist-row")).toHaveCount(25);

  // StrictMode dispara la carga inicial dos veces en dev: buscar la llamada
  // «load more» por offset en lugar de fiarse del orden exacto.
  expect(calls).toContainEqual({ status: null, offset: "20" });
  expect(calls.some((c) => c.status === "ACCEPTED")).toBe(true);
});

test("cargar más justo tras cambiar de filtro: la guardia no bloquea la nueva petición", async ({
  page,
}) => {
  const calls: Array<{ status: string | null; offset: string | null }> = [];
  await page.route(/\/api\/v1\/invoices(\?.*)?$/, async (route: Route) => {
    const url = new URL(route.request().url());
    const status = url.searchParams.get("status");
    const limit = Number(url.searchParams.get("limit") ?? "50");
    const offset = Number(url.searchParams.get("offset") ?? "0");
    calls.push({ status, offset: url.searchParams.get("offset") });
    const filtered = status ? ALL.filter((i) => i.status === status) : ALL;
    const items = filtered.slice(offset, offset + limit);
    // La segunda página del filtro ALL se retrasa para solapar el cambio.
    if (!status && offset === 20) await new Promise((r) => setTimeout(r, 900));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items, limit, offset }),
    });
  });
  await gotoList(page);
  await expect(page.getByTestId("hist-row")).toHaveCount(20);

  // «Cargar más» de ALL queda en vuelo; se cambia a DRAFT (20 filas: página
  // llena, así que «Cargar más» sigue disponible) y se pulsa sin esperar.
  await page.getByTestId("btn-load-more").click();
  await page.getByTestId("filter-DRAFT").click();
  await expect(page.getByTestId("hist-row")).toHaveCount(20);
  await page.getByTestId("btn-load-more").click();

  // La nueva petición se envía aunque la anterior todavía no haya terminado:
  // la guardia usa una clave por secuencia de carga, no una global.
  await expect
    .poll(() => calls.filter((c) => c.status === "DRAFT" && c.offset === "20").length, {
      timeout: 5000,
    })
    .toBe(1);

  // Cuando la respuesta antigua de ALL llega, no se agrega al listado DRAFT
  // (sus filas también son DRAFT: si se aplicara, el conteo subiría a 25).
  await page.waitForTimeout(1200);
  await expect(page.getByTestId("hist-row")).toHaveCount(20);
});

test("sin resultados ofrece limpiar filtros y restaura el listado", async ({ page }) => {
  const calls = await mockList(page);
  await gotoList(page);

  await page.getByTestId("hist-search").fill("zzz-no-existe");
  await expect(page.getByText(/Ninguna factura coincide/)).toBeVisible();

  await page.getByTestId("btn-clear-list").click();
  await expect(page.getByTestId("hist-row")).toHaveCount(20);
  expect(calls[calls.length - 1]?.status).toBeNull();
});

test("sin desbordamiento horizontal en el listado en los cinco tamaños", async ({ page }) => {
  await mockList(page);
  for (const [width, height] of [
    [375, 812],
    [390, 844],
    [768, 1024],
    [1366, 768],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    await gotoList(page);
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
