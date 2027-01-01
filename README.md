# DMAIA AI Solutions — Prueba técnica: Pasante Desarrollador Full Stack con IA

![CI](https://github.com/oliverdiaz873/dmaia-fullstack-technical-assessment/actions/workflows/ci.yml/badge.svg)

Aplicación web de **facturación asistida por IA**: una persona escribe un pedido en lenguaje natural (como por WhatsApp), el sistema lo interpreta para armar un **borrador de factura**; la persona lo revisa y corrige; al confirmar se calcula el ITBIS (18 %), se asigna un **número consecutivo**, se guarda en PostgreSQL y se envía a un **servicio externo simulado** que acepta, rechaza o no responde.

> **Estado real del proyecto:** aplicación funcional completa (frontend + API + persistencia + pruebas). El **parser de IA y el servicio externo están simulados** de forma determinista dentro del proyecto (ver «Parser y servicio externo simulados»). El **despliegue público está en preparación** (Netlify + Render + Neon, presupuesto USD $0); aún no hay URL publicada — la configuración está documentada en [docs/development/deployment.md](docs/development/deployment.md).

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | React 19 + TypeScript (strict) + Vite 7 + Tailwind CSS 4 |
| Backend | Node.js 24 + Express 5 + TypeScript + Zod |
| Base de datos | PostgreSQL + Prisma ORM 6.19 |
| Pruebas | Vitest 3 (unitarias/integración) · Supertest · Playwright (E2E) |
| Herramientas | npm workspaces · ESLint · Prettier · GitHub Actions |

## Funcionalidades

- **Landing** con propuesta de valor y CTA, responsive en teléfono y escritorio.
- **Nuevo pedido**: textarea en lenguaje natural con los **8 pedidos de ejemplo del set de pruebas** (literales, en orden). La interpretación la hace siempre el backend; el navegador nunca parsea.
- **Interpretación** con cuatro resultados: borrador con líneas y totales del servidor, aclaración (faltan datos), contenido bloqueado (inyección tratada como dato, sin factura) y error de parseo.
- **Borrador editable**: cliente, modo de ITBIS (más ITBIS / incluido), líneas con cantidad, precio y descuento; vista previa de totales y guardado con control de concurrencia (`expectedVersion`).
- **Confirmación**: resumen de coste, detección de posible duplicado (30 días) con reconocimiento explícito, asignación única del número consecutivo y clave de idempotencia.
- **Envío al servicio externo simulado**: aceptada (código de confirmación), rechazada (motivo visible + corrección y reenvío en operación nueva) y sin respuesta (estado incierto congelado + reintento con la misma clave externa, sin duplicar).
- **Historial de facturas**: filtro por estado en el servidor, búsqueda local sobre lo cargado y paginación acumulativa.

## Estructura del proyecto

Monorepo con npm workspaces y arquitectura por funcionalidades (feature-based):

```text
apps/
  web/                  # Frontend: React + TypeScript + Vite + Tailwind CSS (:5173)
  api/                  # Backend: Node.js + Express + TypeScript + Zod (:3001)
    prisma/
      schema.prisma     # Esquema Prisma (7 modelos)
      migrations/       # Migraciones versionadas (migrate deploy en producción)
      seed.ts           # Seed idempotente del InvoiceCounter
packages/
  shared/               # Tipos, esquemas Zod, contratos y constantes compartidos
docs/
  architecture/         # Visión del sistema, diseño de BD, API y decisiones (ADR)
  development/          # Setup, pruebas y despliegue
  ai/                   # Uso de IA y registro de mandatos
tests/
  e2e/                  # Pruebas end-to-end con Playwright (mockeadas y reales gated)
.github/workflows/      # CI: verify + integration (PostgreSQL efímero)
```

> Los documentos originales de la prueba (PDF y Excel del set de pruebas) se conservan **solo localmente** y están excluidos del repositorio por decisión del autor (ver `.gitignore`).

## Requisitos

- Node.js ≥ 20.19 (probado con v24.x) y npm ≥ 10
- Git
- PostgreSQL accesible para aplicar migraciones, sembrar el contador y usar la aplicación completa (`test:integration` y los flujos de facturación la necesitan). Prisma puede generar/validar el cliente sin conexión; aplicar migraciones requiere una BD real con `DATABASE_URL` válida.

## Puesta en marcha

```powershell
# 1. Instalar dependencias (todos los workspaces)
npm ci

# 2. Variables de entorno (valores de ejemplo; reemplazar por los reales)
Copy-Item .env.example .env
Copy-Item apps\api\.env.example apps\api\.env

# 3. Generar el cliente de Prisma (no requiere conexión a la BD)
npm run prisma:generate

# 4. Con una PostgreSQL disponible: aplicar migraciones y seed
#    (desde apps/api, con DATABASE_URL válida en apps\api\.env)
cd apps\api
npx prisma migrate deploy
npm run prisma:seed
cd ..\..

# 5. Desarrollo
npm run dev        # frontend + backend juntos
npm run dev:web    # solo frontend -> http://localhost:5173
npm run dev:api    # solo backend  -> http://localhost:3001/api/health
```

En desarrollo, Vite reenvía `/api/*` a `http://localhost:3001`, por lo que el frontend llama rutas relativas `/api/...`.

## Set de pruebas

Los 8 pedidos del Excel están como botones de ejemplo en **Nuevo pedido**, en orden y con el texto literal:

- **Casos 1–6 (obligatorios):** Muebles Sol (flujo completo), Ferretería Luna (ITBIS incluido), «por lo de siempre» (aclaración, no produce factura), instrucción de inyección (bloqueada, no produce factura), Colmado Brisa (sin respuesta → reintento aceptado) y Taller Mota (rechazo → corrección → reenvío aceptado).
- **Casos 7–8 (opcionales):** Librería Nube (descuento 10 %) y pedido repetido de Muebles Sol (posible duplicado reconocido).

Los resultados del set se entregan en el Excel del enunciado (ver sección «Entrega» del documento original).

## Parser y servicio externo simulados

- **Parser (`SIMULATED`):** determinista, basado en patrones acotados; el servidor fuerza `parseSource: "SIMULATED"` — el cliente nunca controla el origen del parseo. Cubre los casos del set (montos con coma/punto, ITBIS incluido/excluido, descuentos, aclaraciones e instrucciones inseguras).
- **Servicio externo (`SIMULATED`):** ledger propio en la misma base de datos con idempotencia por clave externa; reglas de escenario por contenido del payload (servicio genérico → rechazo; primera operación de «Colmado Brisa» → respuesta perdida). No hay conexión a la DGII.
- **Proveedor de IA real:** el punto de integración previsto es `apps/api/src/features/ai-parser/` (contratos ya definidos) y las claves `OPENAI_API_KEY`/`ANTHROPIC_API_KEY` en `.env.example` (comentadas). Conectar un proveedor real exigiría implementar ese servicio, cambiar el `parseSource` en servidor y revisar el contrato de salida del parser.

## Scripts

| Comando | Descripción |
|---|---|
| `npm run dev` / `dev:web` / `dev:api` | Desarrollo (ambas apps, solo web, solo API) |
| `npm run build` | Compila shared → api → web |
| `npm run typecheck` | TypeScript `strict` en todo el proyecto |
| `npm run lint` | ESLint |
| `npm run format` / `format:check` | Prettier (escribir / comprobar) |
| `npm run test` | Vitest completo local (unitarias + persistencia si hay BD) |
| `npm run test:unit` | Vitest unitarias (shared + web + API sin BD) |
| `npm run test:integration` | Persistencia contra PostgreSQL (requiere BD + migración aplicada) |
| `npm run test:e2e` | Playwright (instalá el navegador una vez con `npx playwright install chromium`) |
| `npm run prisma:generate` | Genera el cliente de Prisma |
| `npm run prisma:migrate` | `prisma migrate dev` (solo desarrollo local con BD; en producción y CI se usa `migrate deploy`) |
| `npm run prisma:seed` | Seed idempotente del contador de facturas |

### E2E reales (opcional, gated)

La mayoría de los specs E2E mockean la red en el borde (`page.route`). Los specs `*-real.spec.ts` corren contra la API y PostgreSQL reales cuando `DMAIA_REAL_API=1`: requieren la API levantada (`npm run dev:api` o `node apps/api/dist/index.js`) y una base **desechable recién migrada y sembrada** (el contador debe partir de 1 para que los números sean deterministas).

## Integración continua y flujo de trabajo en GitHub

- **CI (GitHub Actions, `.github/workflows/ci.yml`)** en cada push/PR a `main`: job `verify` (Node 24: Prisma generate/validate, typecheck, lint, format check, build y pruebas unitarias) y job `integration` (PostgreSQL efímero como servicio: `migrate deploy`, seed y pruebas de persistencia).
- **Ramas:** trabajo en ramas `feature/<etapa>-<slug>` o `chore/<tema>` desde `main`; nunca commits directos a `main`.
- **Pull Requests:** cada rama se fusiona vía PR (revisión del diff + CI en verde) con *merge commit* y borrado de la rama al fusionar. La rama `main` está protegida (PR obligatorio, ambos checks de CI obligatorios en modo *strict*, sin force-push).

## Documentación

- [Visión general del sistema](docs/architecture/system-overview.md)
- [Diseño de base de datos (definitivo Etapa 2.1)](docs/architecture/database-design.md)
- [Diseño de la API](docs/architecture/api-design.md)
- [Decisiones arquitectónicas (ADR)](docs/architecture/architecture-decisions.md)
- [Instalación y configuración](docs/development/setup.md)
- [Estrategia de pruebas](docs/development/testing.md)
- [Despliegue y GitHub](docs/development/deployment.md)
- [Uso de IA](docs/ai/ai-usage.md) · [Registro de mandatos a la IA](docs/ai/prompts-log.md)

## Instrucciones principales dadas a la IA (OpenCode)

1. Auditoría previa de solo lectura y aprobación humana antes de crear nada.
2. Trabajo por etapas aprobadas: inicialización → diseño de datos/contratos (idempotencia, concurrencia, numeración) → persistencia → frontend → ciclo de vida de facturas, sin funcionalidades fuera de alcance, sin SQLite, sin Docker como requisito, sin secretos y sin publicar hasta la etapa de entrega.
3. Verificar cada etapa con comandos reales (build, tipos, lint, pruebas, validación de Prisma, hashes) y reportar errores sin ocultarlos.
4. Correcciones de auditoría con pruebas de regresión E2E específicas antes de fusionar.

Detalle en [docs/ai/prompts-log.md](docs/ai/prompts-log.md).

## Notas

- Nunca commitees `.env` (ya ignorado por Git): solo se versiona `.env.example`.
- El repositorio es público en GitHub (`oliverdiaz873/dmaia-fullstack-technical-assessment`); el despliegue del programa está en preparación — ver `docs/development/deployment.md`.
