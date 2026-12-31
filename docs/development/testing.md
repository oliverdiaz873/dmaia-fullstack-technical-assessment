# Estrategia de pruebas

> **Estado: Etapas 1–3 — herramientas configuradas y verificadas localmente** (sin base de datos): smoke tests del paquete compartido y del frontend, prueba HTTP de `GET /api/health` con supertest (clasificada como unitaria), E2E de Playwright de la página inicial, y pruebas de persistencia como suite de integración separada (requieren PostgreSQL; ver más abajo).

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

## Estructura de pruebas por feature (prevista)

- Cada feature (`orders`, `ai-parser`, `invoices`, `external-integration` en backend; `landing`, `orders`, `invoices`, `integrations` en frontend) agrupará sus pruebas junto a su código (`tests/` o archivos `*.test.ts`) según corresponda.
- Prioridad para etapas posteriores: cálculos de ITBIS (incluido/excluido, descuentos, redondeo), idempotencia de reintentos, casos ambiguos/inyección del set de pruebas y flujos completos E2E de los casos obligatorios.
