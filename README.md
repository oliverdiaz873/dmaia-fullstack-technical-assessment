# DMAIA AI Solutions — Prueba técnica: Pasante Desarrollador Full Stack con IA

![CI](https://github.com/oliverdiaz873/dmaia-fullstack-technical-assessment/actions/workflows/ci.yml/badge.svg)

Aplicación web de **facturación asistida por IA**: una persona escribe un pedido en lenguaje natural (como por WhatsApp), la aplicación interpreta el cliente, los productos y los montos para armar un borrador de factura; la persona lo revisa y corrige; al confirmar se calcula el ITBIS (18 %), se asigna un número consecutivo, se guarda en la base de datos y se envía a un **servicio externo simulado** que acepta, rechaza o no responde.

> **Estado real del proyecto:** Etapas 1–3 en curso. La arquitectura (monorepo), el **diseño de datos y contratos API definitivo**, el **esquema Prisma**, su **migración inicial** (generada offline, aún **no aplicada** en una PostgreSQL local por falta de credenciales en este entorno), el **seed del contador** y las **pruebas de persistencia** están preparados. Todavía **no** hay funcionalidades de negocio (pedidos, parser de IA, facturas, integración externa) — eso continúa en las siguientes etapas. El repositorio público de GitHub y el primer push están preparados pero **aún no ejecutados**.

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | React 19 + TypeScript (strict) + Vite 7 + Tailwind CSS 4 |
| Backend | Node.js 24 + Express 5 + TypeScript + Zod |
| Base de datos | PostgreSQL + Prisma ORM 6.19 |
| Pruebas | Vitest 3 (unitarias/integración) · Supertest · Playwright (E2E) |
| Herramientas | npm workspaces · ESLint · Prettier · GitHub Actions |

## Estructura del proyecto

Monorepo con npm workspaces y arquitectura por funcionalidades (feature-based):

```text
apps/
  web/                  # Frontend: React + TypeScript + Vite + Tailwind CSS (:5173)
  api/                  # Backend: Node.js + Express + TypeScript + Zod (:3001)
    prisma/
      schema.prisma     # Esquema Prisma (Etapa 3)
      seed.ts           # Seed idempotente del InvoiceCounter
      migrations/       # Migración inicial (sin aplicar en local todavía)
packages/
  shared/               # Tipos, esquemas Zod, contratos y constantes compartidos
docs/
  architecture/         # Visión del sistema, diseño de BD, API y decisiones (ADR)
  development/          # Setup, pruebas y despliegue
  ai/                   # Uso de IA y registro de mandatos
tests/
  e2e/                  # Pruebas end-to-end con Playwright
.github/workflows/      # CI: verify + integration (PostgreSQL efímero)
```

> Los documentos originales de la prueba (PDF y Excel del set de pruebas) se conservan **solo localmente** y fueron excluidos del historial público de GitHub por decisión del autor (ver `.gitignore`).

## Requisitos

- Node.js ≥ 20.19 (probado con v24.x) y npm ≥ 10
- Git
- PostgreSQL: necesario para aplicar la migración y correr las pruebas de persistencia. En esta etapa la migración existe como archivo, pero **no se ha aplicado** a ninguna base local (pendiente de credenciales).

## Puesta en marcha

```powershell
# 1. Instalar dependencias (todos los workspaces)
npm ci

# 2. Variables de entorno (ejemplo; reemplazar valores)
Copy-Item .env.example .env
Copy-Item apps\api\.env.example apps\api\.env

# 3. Generar el cliente de Prisma (no requiere conexión a la BD)
npm run prisma:generate

# 4. Cuando tengas una PostgreSQL disponible: aplicar migración + seed
#    (con DATABASE_URL válida en apps/api/.env)
#    npx prisma migrate deploy   (desde apps/api)  o  npm run prisma:migrate
npm run prisma:seed

# 5. Desarrollo
npm run dev        # frontend + backend juntos
npm run dev:web    # solo frontend -> http://localhost:5173
npm run dev:api    # solo backend  -> http://localhost:3001/api/health
```

En desarrollo, Vite reenvía `/api/*` a `http://localhost:3001`.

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
| `npm run prisma:migrate` | `prisma migrate dev` (requiere BD válida; no usar en CI) |
| `npm run prisma:seed` | Seed idempotente del contador de facturas |

## Integración continua y flujo de trabajo en GitHub

- **CI (GitHub Actions, `.github/workflows/ci.yml`)** en cada push/PR a `main`: job `verify` (Node 24: Prisma generate/validate, typecheck, lint, format check, build y pruebas unitarias) y job `integration` (PostgreSQL efímero como servicio: `migrate deploy`, seed y pruebas de persistencia).
- **Ramas:** trabajo siempre en ramas `feature/<etapa>-<slug>` (p. ej. `feature/etapa-3-persistencia`) desde `main`; nunca commits directos a `main` una vez creado el repositorio.
- **Pull Requests:** cada rama se fusiona vía PR (revisión del diff + CI en verde) con *merge commit* —práctica real verificada en los PR #1–#3, no squash— y borrado de la rama al fusionar. La rama `main` está protegida (PR obligatorio, ambos checks de CI obligatorios en modo *strict*, sin force-push).

## Documentación

- [Visión general del sistema](docs/architecture/system-overview.md)
- [Diseño de base de datos (definitivo Etapa 2.1)](docs/architecture/database-design.md)
- [Diseño de la API](docs/architecture/api-design.md)
- [Decisiones arquitectónicas (ADR)](docs/architecture/architecture-decisions.md)
- [Instalación y configuración](docs/development/setup.md)
- [Estrategia de pruebas](docs/development/testing.md)
- [Estrategia de despliegue y GitHub](docs/development/deployment.md)
- [Uso de IA](docs/ai/ai-usage.md) · [Registro de mandatos a la IA](docs/ai/prompts-log.md)

## Instrucciones principales dadas a la IA (OpenCode)

1. Auditoría previa de solo lectura y aprobación humana antes de crear nada.
2. Trabajo por etapas aprobadas: inicialización → diseño de datos/contratos (idempotencia, concurrencia, numeración) → persistencia, sin implementar funcionalidades de negocio fuera de alcance, sin SQLite, sin Docker como requisito, sin secretos y sin publicar hasta la etapa de entrega.
3. Verificar cada etapa con comandos reales (build, tipos, lint, pruebas, validación de Prisma, hashes) y reportar errores sin ocultarlos.

Detalle en [docs/ai/prompts-log.md](docs/ai/prompts-log.md).

## Notas

- Nunca commitees `.env` (ya ignorado por Git): solo se versiona `.env.example`.
- El repositorio remoto público y el primer push están **preparados pero aún no ejecutados**; ver `docs/development/deployment.md`.
