# Estrategia de pruebas

> **Estado: aplicación funcional completa (B7.3).** Suite unitaria sin BD (shared + web + API), suite de integración de persistencia contra PostgreSQL, y E2E de Playwright: la mayoría con la red mockeada en el borde (`page.route`) y tres specs `*-real.spec.ts` gated por `DMAIA_REAL_API=1` que corren contra la API y la BD reales (requieren API levantada y una base desechable recién migrada/sembrada).

## Herramientas

| Herramienta | Uso | Configuración |
|---|---|---|
| Vitest | Pruebas unitarias y de integración | `apps/web/vitest.config.ts`, `apps/api/vitest.config.ts`, `packages/shared/vitest.config.ts` (entorno `node` en esta etapa) |
| Supertest | Prueba HTTP de `GET /api/health` contra la app Express sin levantar puerto (suite unitaria de la API) | dependencia de `apps/api` |
| Playwright | Pruebas end-to-end (E2E) en navegador real | `playwright.config.ts` (raíz) + `tests/e2e/` |

## Comandos

```powershell
npm run test              # Vitest completo en local: shared + api + web (compila @dmaia/shared antes; incluye persistencia si hay BD)
npm run test:unit         # Vitest unitarias sin BD: shared + web + API (src/app.test.ts, HTTP con supertest)
npm run test:integration  # Vitest solo persistencia en la API (src/persistence.test.ts; requiere PostgreSQL + migración aplicada)
npm run test:e2e          # Playwright (levanta el dev server web automáticamente)
```

> `test:unit` no necesita base de datos. `test:integration` requiere una `DATABASE_URL` válida y la migración aplicada (`prisma migrate deploy` + seed); sin BD falla al conectar en `beforeAll` (esperado fuera de un entorno con PostgreSQL, p. ej. el job `integration` de CI). En la API: `test:unit` = `src/app.test.ts`, `test:integration` = `src/persistence.test.ts`, `test` = ambas.

## Playwright: instalación del navegador (una vez)

Los navegadores se guardan **dentro del proyecto** en `.cache/playwright/` (ignorado por Git):

```powershell
npx playwright install chromium
```

`playwright.config.ts` fija `PLAYWRIGHT_BROWSERS_PATH` a esa carpeta si no está definida, arranca `npm run dev:web` como `webServer` y usa el proyecto `chromium` (Desktop Chrome).

Verificación rápida de la configuración sin abrir navegador:

```powershell
npx playwright test --list
```

## Estructura de pruebas por feature

- Cada feature (`orders`, `ai-parser`, `invoices`, `external-integration` en backend; `landing`, `orders`, `invoices`, `integrations` en frontend) agrupa sus pruebas junto a su código (`tests/` o archivos `*.test.ts`).
- Cubierto: cálculos de ITBIS (incluido/excluido, descuentos, redondeo), idempotencia de reintentos HTTP y externa, casos ambiguos/inyección del set de pruebas y flujos E2E de los casos obligatorios (mockeados y reales gated).
