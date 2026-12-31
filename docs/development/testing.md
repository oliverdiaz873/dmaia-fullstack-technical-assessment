# Estrategia de pruebas

> **Estado: Etapa 1 — herramientas configuradas y verificadas con pruebas mínimas reales** (no ficticias): un smoke test del paquete compartido, un smoke test del frontend que resuelve `@dmaia/shared`, una prueba de integración HTTP de `GET /api/health` con supertest, y un E2E de Playwright que abre la página inicial.

## Herramientas

| Herramienta | Uso | Configuración |
|---|---|---|
| Vitest | Pruebas unitarias y de integración | `apps/web/vitest.config.ts`, `apps/api/vitest.config.ts`, `packages/shared/vitest.config.ts` (entorno `node` en esta etapa) |
| Supertest | Integración HTTP contra la app Express sin levantar puerto | dependencia de `apps/api` |
| Playwright | Pruebas end-to-end (E2E) en navegador real | `playwright.config.ts` (raíz) + `tests/e2e/` |

## Comandos

```powershell
npm run test              # Vitest: shared + api + web (compila @dmaia/shared antes)
npm run test:unit         # alias de npm run test (unitarias/smoke actuales)
npm run test:integration  # Vitest solo en la API (HTTP con supertest)
npm run test:e2e          # Playwright (levanta el dev server web automáticamente)
```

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

## Estructura de pruebas por feature (prevista)

- Cada feature (`orders`, `ai-parser`, `invoices`, `external-integration` en backend; `landing`, `orders`, `invoices`, `integrations` en frontend) agrupará sus pruebas junto a su código (`tests/` o archivos `*.test.ts`) según corresponda.
- Prioridad para etapas posteriores: cálculos de ITBIS (incluido/excluido, descuentos, redondeo), idempotencia de reintentos, casos ambiguos/inyección del set de pruebas y flujos completos E2E de los casos obligatorios.
